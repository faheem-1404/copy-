-- Recoverable staging plus one-transaction catalogue promotion.
-- The workbook is staged in bounded requests; production tables change only
-- inside finalize_electrody_catalog_import(), which is a single DB transaction.

CREATE TABLE IF NOT EXISTS public.crm_catalog_import_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES auth.users(id),
  file_name TEXT NOT NULL,
  workbook_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'staging'
    CHECK (status IN ('staging', 'completed', 'failed')),
  report JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_crm_catalog_import_runs_account_created
  ON public.crm_catalog_import_runs(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.crm_catalog_import_staging (
  run_id UUID NOT NULL REFERENCES public.crm_catalog_import_runs(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  dataset TEXT NOT NULL CHECK (dataset IN ('products', 'aliases', 'sku_mappings', 'variants', 'website_mappings')),
  record_key TEXT NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, dataset, record_key),
  FOREIGN KEY (run_id) REFERENCES public.crm_catalog_import_runs(id) ON DELETE CASCADE
);

ALTER TABLE public.crm_catalog_import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.crm_catalog_import_staging ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_catalog_import_runs_admin_access ON public.crm_catalog_import_runs;
CREATE POLICY crm_catalog_import_runs_admin_access
  ON public.crm_catalog_import_runs
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_runs.account_id
      AND p.account_role IN ('owner', 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_runs.account_id
      AND p.account_role IN ('owner', 'admin')
  ));

DROP POLICY IF EXISTS crm_catalog_import_staging_admin_access ON public.crm_catalog_import_staging;
CREATE POLICY crm_catalog_import_staging_admin_access
  ON public.crm_catalog_import_staging
  FOR ALL TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_staging.account_id
      AND p.account_role IN ('owner', 'admin')
  ))
  WITH CHECK (EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = crm_catalog_import_staging.account_id
      AND p.account_role IN ('owner', 'admin')
  ));

GRANT SELECT, INSERT, UPDATE ON public.crm_catalog_import_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_catalog_import_staging TO authenticated;

CREATE OR REPLACE FUNCTION public.finalize_electrody_catalog_import(p_run_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_run public.crm_catalog_import_runs%ROWTYPE;
  v_account_role TEXT;
  v_expected JSONB;
  v_actual JSONB;
  v_products BIGINT;
  v_aliases BIGINT;
  v_skus BIGINT;
  v_variants BIGINT;
  v_mappings BIGINT;
  v_approved BIGINT;
  v_pending BIGINT;
  v_report JSONB;
BEGIN
  SELECT p.account_role INTO v_account_role
  FROM public.profiles p
  WHERE p.user_id = auth.uid()
    AND p.account_id = (
      SELECT r.account_id FROM public.crm_catalog_import_runs r WHERE r.id = p_run_id
    );

  IF v_account_role IS NULL OR v_account_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Catalogue import requires account owner or admin'
      USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_run
  FROM public.crm_catalog_import_runs
  WHERE id = p_run_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Catalogue import run not found';
  END IF;
  IF v_run.status <> 'staging' THEN
    RAISE EXCEPTION 'Catalogue import run is not in staging state';
  END IF;

  v_expected := v_run.report->'expectedCounts';
  SELECT
    count(*) FILTER (WHERE dataset = 'products'),
    count(*) FILTER (WHERE dataset = 'aliases'),
    count(*) FILTER (WHERE dataset = 'sku_mappings'),
    count(*) FILTER (WHERE dataset = 'variants'),
    count(*) FILTER (WHERE dataset = 'website_mappings')
  INTO v_products, v_aliases, v_skus, v_variants, v_mappings
  FROM public.crm_catalog_import_staging
  WHERE run_id = p_run_id AND account_id = v_run.account_id;

  IF v_products <> (v_expected->>'products')::BIGINT
    OR v_aliases <> (v_expected->>'aliases')::BIGINT
    OR v_skus <> (v_expected->>'sku_mappings')::BIGINT
    OR v_variants <> (v_expected->>'variants')::BIGINT
    OR v_mappings <> (v_expected->>'website_mappings')::BIGINT THEN
    RAISE EXCEPTION 'Staged row counts do not match the validated workbook manifest';
  END IF;

  SELECT
    count(*) FILTER (WHERE COALESCE((payload->>'is_approved')::BOOLEAN, FALSE)),
    count(*) FILTER (WHERE NOT COALESCE((payload->>'is_approved')::BOOLEAN, FALSE))
  INTO v_approved, v_pending
  FROM public.crm_catalog_import_staging
  WHERE run_id = p_run_id AND dataset = 'website_mappings';

  IF v_approved <> (v_run.report->>'expectedApprovedMappings')::BIGINT
    OR v_pending <> (v_run.report->>'expectedPendingMappings')::BIGINT THEN
    RAISE EXCEPTION 'Approved/pending website mapping counts differ from the validated workbook';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.crm_catalog_import_staging s
    WHERE s.run_id = p_run_id AND s.dataset = 'website_mappings'
      AND COALESCE((s.payload->>'is_approved')::BOOLEAN, FALSE)
      AND NULLIF(s.payload->>'approved_master_product_id', '') IS NULL
  ) THEN
    RAISE EXCEPTION 'An approved website mapping is missing its approved Master Product ID';
  END IF;

  INSERT INTO public.crm_master_products (
    account_id, master_product_id, standardised_name, source_reference,
    source_record, workbook_version, imported_at
  )
  SELECT v_run.account_id, p.master_product_id, p.standardised_name,
    p.source_reference, p.source_record, v_run.workbook_version, now()
  FROM (
    SELECT
      payload->>'master_product_id' AS master_product_id,
      payload->>'standardised_name' AS standardised_name,
      payload->>'source_reference' AS source_reference,
      payload->'source_record' AS source_record
    FROM public.crm_catalog_import_staging
    WHERE run_id = p_run_id AND dataset = 'products'
  ) p
  ON CONFLICT (account_id, master_product_id) DO UPDATE SET
    standardised_name = EXCLUDED.standardised_name,
    source_reference = EXCLUDED.source_reference,
    source_record = EXCLUDED.source_record,
    workbook_version = EXCLUDED.workbook_version,
    imported_at = EXCLUDED.imported_at;

  INSERT INTO public.crm_product_aliases (
    account_id, master_product_id, alias, alias_type, approval_status,
    source_reference, source_row_number, source_record, workbook_version
  )
  SELECT v_run.account_id, p.master_product_id, p.alias, p.alias_type,
    p.approval_status, p.source_reference, p.source_row_number,
    p.source_record, v_run.workbook_version
  FROM (
    SELECT
      payload->>'master_product_id' AS master_product_id,
      payload->>'alias' AS alias,
      payload->>'alias_type' AS alias_type,
      payload->>'approval_status' AS approval_status,
      COALESCE(payload->>'source_reference', '') AS source_reference,
      (payload->>'source_row_number')::INTEGER AS source_row_number,
      payload->'source_record' AS source_record
    FROM public.crm_catalog_import_staging
    WHERE run_id = p_run_id AND dataset = 'aliases'
  ) p
  ON CONFLICT (account_id, master_product_id, alias, source_reference, source_row_number)
  DO UPDATE SET alias_type = EXCLUDED.alias_type,
    approval_status = EXCLUDED.approval_status,
    source_record = EXCLUDED.source_record,
    workbook_version = EXCLUDED.workbook_version;

  INSERT INTO public.crm_product_sku_mappings (
    account_id, master_product_id, original_sku, sku_source, mapping_status,
    source_reference, source_row_number, source_record, workbook_version
  )
  SELECT v_run.account_id, p.master_product_id, p.original_sku, p.sku_source,
    p.mapping_status, p.source_reference, p.source_row_number,
    p.source_record, v_run.workbook_version
  FROM (
    SELECT
      payload->>'master_product_id' AS master_product_id,
      payload->>'original_sku' AS original_sku,
      payload->>'sku_source' AS sku_source,
      payload->>'mapping_status' AS mapping_status,
      COALESCE(payload->>'source_reference', '') AS source_reference,
      (payload->>'source_row_number')::INTEGER AS source_row_number,
      payload->'source_record' AS source_record
    FROM public.crm_catalog_import_staging
    WHERE run_id = p_run_id AND dataset = 'sku_mappings'
  ) p
  ON CONFLICT (account_id, master_product_id, original_sku, source_reference, source_row_number)
  DO UPDATE SET sku_source = EXCLUDED.sku_source,
    mapping_status = EXCLUDED.mapping_status,
    source_record = EXCLUDED.source_record,
    workbook_version = EXCLUDED.workbook_version;

  INSERT INTO public.crm_product_variants (
    account_id, master_product_id, variant, review_status,
    source_reference, source_row_number, source_record, workbook_version
  )
  SELECT v_run.account_id, p.master_product_id, p.variant, p.review_status,
    p.source_reference, p.source_row_number, p.source_record, v_run.workbook_version
  FROM (
    SELECT
      payload->>'master_product_id' AS master_product_id,
      payload->>'variant' AS variant,
      payload->>'review_status' AS review_status,
      payload->>'source_reference' AS source_reference,
      (payload->>'source_row_number')::INTEGER AS source_row_number,
      payload->'source_record' AS source_record
    FROM public.crm_catalog_import_staging
    WHERE run_id = p_run_id AND dataset = 'variants'
  ) p
  ON CONFLICT (account_id, master_product_id, source_row_number)
  DO UPDATE SET variant = EXCLUDED.variant,
    review_status = EXCLUDED.review_status,
    source_reference = EXCLUDED.source_reference,
    source_record = EXCLUDED.source_record,
    workbook_version = EXCLUDED.workbook_version;

  INSERT INTO public.crm_website_product_mappings (
    account_id, website_product_id, candidate_master_product_id,
    approved_master_product_id, mapping_classification, manual_approval_status,
    is_approved, is_enabled, source_reference, source_record,
    workbook_version, imported_at
  )
  SELECT v_run.account_id, p.website_product_id, p.candidate_master_product_id,
    CASE WHEN p.is_approved THEN p.approved_master_product_id ELSE NULL END,
    p.mapping_classification, p.manual_approval_status, p.is_approved,
    p.is_enabled, p.source_reference, p.source_record,
    v_run.workbook_version, now()
  FROM (
    SELECT
      payload->>'website_product_id' AS website_product_id,
      NULLIF(payload->>'candidate_master_product_id', '') AS candidate_master_product_id,
      NULLIF(payload->>'approved_master_product_id', '') AS approved_master_product_id,
      payload->>'mapping_classification' AS mapping_classification,
      payload->>'manual_approval_status' AS manual_approval_status,
      COALESCE((payload->>'is_approved')::BOOLEAN, FALSE) AS is_approved,
      COALESCE((payload->>'is_enabled')::BOOLEAN, FALSE) AS is_enabled,
      payload->>'source_reference' AS source_reference,
      payload->'source_record' AS source_record
    FROM public.crm_catalog_import_staging
    WHERE run_id = p_run_id AND dataset = 'website_mappings'
  ) p
  ON CONFLICT (account_id, website_product_id) DO UPDATE SET
    candidate_master_product_id = EXCLUDED.candidate_master_product_id,
    approved_master_product_id = EXCLUDED.approved_master_product_id,
    mapping_classification = EXCLUDED.mapping_classification,
    manual_approval_status = EXCLUDED.manual_approval_status,
    is_approved = EXCLUDED.is_approved,
    is_enabled = EXCLUDED.is_enabled,
    source_reference = EXCLUDED.source_reference,
    source_record = EXCLUDED.source_record,
    workbook_version = EXCLUDED.workbook_version,
    imported_at = EXCLUDED.imported_at;

  SELECT jsonb_build_object(
    'master_products', (SELECT count(*) FROM public.crm_master_products WHERE account_id = v_run.account_id),
    'aliases', (SELECT count(*) FROM public.crm_product_aliases WHERE account_id = v_run.account_id),
    'sku_mappings', (SELECT count(*) FROM public.crm_product_sku_mappings WHERE account_id = v_run.account_id),
    'variants', (SELECT count(*) FROM public.crm_product_variants WHERE account_id = v_run.account_id),
    'website_mappings', (SELECT count(*) FROM public.crm_website_product_mappings WHERE account_id = v_run.account_id)
  ) INTO v_actual;

  v_report := v_run.report || jsonb_build_object(
    'actualProductionCounts', v_actual,
    'approvedMappings', v_approved,
    'pendingMappings', v_pending,
    'status', 'completed'
  );

  UPDATE public.crm_catalog_import_runs
  SET status = 'completed', report = v_report, completed_at = now(), error_message = NULL
  WHERE id = p_run_id AND account_id = v_run.account_id;

  RETURN jsonb_build_object(
    'importRunId', p_run_id,
    'status', 'completed',
    'actualProductionCounts', v_actual,
    'approvedMappings', v_approved,
    'pendingMappings', v_pending,
    'sourceRows', v_expected
  );
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_electrody_catalog_import(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_electrody_catalog_import(UUID) TO authenticated;

-- Restore AI only for unattended automatic handoffs with no assigned agent
-- and no inbound/outbound message activity for at least 12 hours.
-- Any conversation with assigned_agent_id set is deliberately excluded.
CREATE OR REPLACE FUNCTION public.electrody_resume_stale_ai_handoffs(
  p_now TIMESTAMPTZ DEFAULT now(),
  p_inactive_for INTERVAL DEFAULT interval '12 hours',
  p_limit INTEGER DEFAULT 200
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_ids UUID[];
  v_count INTEGER;
BEGIN
  IF p_inactive_for <= interval '0 seconds' OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'Invalid stale handoff sweep parameters';
  END IF;

  WITH stale AS (
    SELECT c.id
    FROM public.conversations c
    WHERE c.ai_autoreply_disabled = TRUE
      AND c.ai_handoff_summary IS NOT NULL
      AND c.assigned_agent_id IS NULL
      AND GREATEST(
        COALESCE(c.last_inbound_at, c.created_at),
        COALESCE(c.last_message_at, c.created_at)
      ) <= p_now - p_inactive_for
    ORDER BY c.last_message_at NULLS FIRST, c.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  ),
  resumed AS (
    UPDATE public.conversations c
    SET ai_autoreply_disabled = FALSE,
        ai_handoff_summary = NULL,
        ai_reply_count = 0,
        updated_at = p_now
    FROM stale s
    WHERE c.id = s.id
      AND c.assigned_agent_id IS NULL
      AND c.ai_autoreply_disabled = TRUE
    RETURNING c.id
  )
  SELECT COALESCE(array_agg(id), ARRAY[]::UUID[]), count(*)
  INTO v_ids, v_count
  FROM resumed;

  RETURN jsonb_build_object('resumed_count', v_count, 'conversation_ids', to_jsonb(v_ids));
END;
$$;

REVOKE ALL ON FUNCTION public.electrody_resume_stale_ai_handoffs(TIMESTAMPTZ, INTERVAL, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.electrody_resume_stale_ai_handoffs(TIMESTAMPTZ, INTERVAL, INTEGER)
  TO service_role;

-- Use Supabase's database scheduler rather than Vercel Cron. This also works
-- on Vercel Hobby projects, which only allow daily cron jobs.
CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
DECLARE
  v_job_id BIGINT;
BEGIN
  FOR v_job_id IN
    SELECT jobid FROM cron.job WHERE jobname = 'electrody-stale-ai-handoff-reset'
  LOOP
    PERFORM cron.unschedule(v_job_id);
  END LOOP;

  PERFORM cron.schedule(
    'electrody-stale-ai-handoff-reset',
    '*/5 * * * *',
    'SELECT public.electrody_resume_stale_ai_handoffs(now(), interval ''12 hours'', 200);'
  );
END;
$$;
