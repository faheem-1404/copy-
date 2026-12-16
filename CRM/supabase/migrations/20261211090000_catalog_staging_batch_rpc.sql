-- Give bounded catalogue staging batches a controlled timeout instead of the
-- authenticated PostgREST role's short default statement timeout.
-- Each call is still bounded by the API batch size and account-admin checks.
CREATE OR REPLACE FUNCTION public.stage_electrody_catalog_import_batch(
  p_run_id UUID,
  p_dataset TEXT,
  p_rows JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
SET statement_timeout = '45s'
AS $$
DECLARE
  v_account_id UUID;
  v_role TEXT;
  v_count INTEGER;
  v_expected INTEGER;
BEGIN
  IF p_dataset NOT IN ('products', 'aliases', 'sku_mappings', 'variants', 'website_mappings')
    OR jsonb_typeof(p_rows) <> 'array' THEN
    RAISE EXCEPTION 'Invalid catalogue staging dataset or rows';
  END IF;

  v_expected := jsonb_array_length(p_rows);
  IF v_expected < 1 OR v_expected > 500 THEN
    RAISE EXCEPTION 'Catalogue staging batch must contain between 1 and 500 rows';
  END IF;

  SELECT r.account_id, r.status
    INTO v_account_id, v_role
  FROM public.crm_catalog_import_runs r
  WHERE r.id = p_run_id
  FOR SHARE;

  IF v_account_id IS NULL OR v_role <> 'staging' THEN
    RAISE EXCEPTION 'Catalogue import run is missing or not in staging state';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.user_id = auth.uid()
      AND p.account_id = v_account_id
      AND p.account_role IN ('owner', 'admin')
  ) THEN
    RAISE EXCEPTION 'Catalogue import requires account owner or admin'
      USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_rows) AS x(record_key TEXT, dataset TEXT)
    WHERE x.record_key IS NULL OR x.record_key = '' OR x.dataset <> p_dataset
  ) THEN
    RAISE EXCEPTION 'Catalogue staging batch contains an invalid record key or dataset';
  END IF;

  INSERT INTO public.crm_catalog_import_staging
    (run_id, account_id, dataset, record_key, payload)
  SELECT p_run_id, v_account_id, p_dataset, x.record_key, x.payload
  FROM jsonb_to_recordset(p_rows) AS x(record_key TEXT, dataset TEXT, payload JSONB)
  ON CONFLICT (run_id, dataset, record_key) DO UPDATE
    SET payload = EXCLUDED.payload
    WHERE public.crm_catalog_import_staging.account_id = EXCLUDED.account_id;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.stage_electrody_catalog_import_batch(UUID, TEXT, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.stage_electrody_catalog_import_batch(UUID, TEXT, JSONB) TO authenticated;
