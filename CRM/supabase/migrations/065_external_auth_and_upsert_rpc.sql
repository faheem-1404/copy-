-- ============================================================
-- 065_external_auth_and_upsert_rpc.sql
--
-- 1. Adds account_firebase_projects authorization registry.
-- 2. Adds is_firebase_project_authorized(account_id, project_id).
-- 3. Creates atomic, race-free upsert_external_order RPC with:
--    - Explicit account and Firebase project authorization
--    - Atomic INSERT ... ON CONFLICT ... DO UPDATE with (xmax = 0)
--      classification and stale_ignored fallback
--    - Deterministic NULL timestamp policy (p_source_updated_at
--      required; p_source_created_at nullable and never fabricated)
--    - Restricted execution privileges (service_role only)
-- ============================================================

CREATE TABLE IF NOT EXISTS public.account_firebase_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  firebase_project_id TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_account_firebase_projects UNIQUE (account_id, firebase_project_id)
);

CREATE INDEX IF NOT EXISTS idx_account_firebase_projects_lookup
  ON public.account_firebase_projects (account_id, firebase_project_id)
  WHERE is_active = TRUE;

DROP TRIGGER IF EXISTS set_updated_at ON public.account_firebase_projects;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.account_firebase_projects
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.account_firebase_projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS account_firebase_projects_select ON public.account_firebase_projects;
CREATE POLICY account_firebase_projects_select
  ON public.account_firebase_projects
  FOR SELECT
  USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS account_firebase_projects_insert ON public.account_firebase_projects;
CREATE POLICY account_firebase_projects_insert
  ON public.account_firebase_projects
  FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS account_firebase_projects_update ON public.account_firebase_projects;
CREATE POLICY account_firebase_projects_update
  ON public.account_firebase_projects
  FOR UPDATE
  USING (public.is_account_member(account_id, 'admin'))
  WITH CHECK (public.is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS account_firebase_projects_delete ON public.account_firebase_projects;
CREATE POLICY account_firebase_projects_delete
  ON public.account_firebase_projects
  FOR DELETE
  USING (public.is_account_member(account_id, 'admin'));

-- ============================================================
-- Firebase project authorization helper
-- ============================================================
CREATE OR REPLACE FUNCTION public.is_firebase_project_authorized(
  p_account_id UUID,
  p_firebase_project_id TEXT
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.account_firebase_projects afp
    WHERE afp.account_id = p_account_id
      AND afp.firebase_project_id = p_firebase_project_id
      AND afp.is_active = TRUE
  );
$function$;

ALTER FUNCTION public.is_firebase_project_authorized(UUID, TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.is_firebase_project_authorized(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_firebase_project_authorized(UUID, TEXT) TO authenticated, service_role;

-- ============================================================
-- Drop any prior overload of public.upsert_external_order by exact
-- schema + signature check before creating the hardened version.
-- ============================================================
DO $migration$
DECLARE
  v_proc RECORD;
BEGIN
  FOR v_proc IN
    SELECT p.oid, pg_get_function_identity_arguments(p.oid) AS args
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'upsert_external_order'
  LOOP
    EXECUTE format('DROP FUNCTION IF EXISTS public.upsert_external_order(%s)', v_proc.args);
  END LOOP;
END
$migration$;

CREATE OR REPLACE FUNCTION public.upsert_external_order(
  p_account_id UUID,
  p_source_provider public.external_provider_enum,
  p_source_project_id TEXT,
  p_source_document_id TEXT,
  p_source_reference TEXT DEFAULT NULL,
  p_firebase_customer_uid TEXT DEFAULT NULL,
  p_contact_id UUID DEFAULT NULL,
  p_sync_status public.order_sync_status_enum DEFAULT 'synced',
  p_fulfillment_status TEXT DEFAULT NULL,
  p_source_created_at TIMESTAMPTZ DEFAULT NULL,
  p_source_updated_at TIMESTAMPTZ DEFAULT NULL,
  p_sync_error_message TEXT DEFAULT NULL
)
RETURNS TABLE (
  result_action TEXT,
  order_id UUID,
  sync_status public.order_sync_status_enum,
  source_updated_at TIMESTAMPTZ,
  synced_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_order_id UUID;
  v_was_inserted BOOLEAN;
  v_sync_status public.order_sync_status_enum;
  v_source_updated_at TIMESTAMPTZ;
  v_synced_at TIMESTAMPTZ;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  -- 1. Required canonical identity & timestamp validation
  IF p_account_id IS NULL THEN
    RAISE EXCEPTION 'p_account_id is required'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  IF p_source_project_id IS NULL OR length(trim(p_source_project_id)) = 0 THEN
    RAISE EXCEPTION 'p_source_project_id is required'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  IF p_source_document_id IS NULL OR length(trim(p_source_document_id)) = 0 THEN
    RAISE EXCEPTION 'p_source_document_id is required'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  IF p_source_updated_at IS NULL THEN
    RAISE EXCEPTION
      'p_source_updated_at is required and cannot be NULL; source timestamps are never fabricated'
      USING ERRCODE = 'null_value_not_allowed';
  END IF;

  -- 2. Account & Firebase project authorization
  IF current_user <> 'service_role'
     AND auth.role() IS DISTINCT FROM 'service_role'
     AND NOT public.is_account_member(p_account_id, 'agent') THEN
    RAISE EXCEPTION
      'Unauthorized account access for account %', p_account_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NOT public.is_firebase_project_authorized(p_account_id, p_source_project_id) THEN
    RAISE EXCEPTION
      'Firebase project % is not authorized for account %',
      p_source_project_id, p_account_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- 3. Atomic upsert with race-free (xmax = 0) classification and
  --    deterministic stale-event protection
  INSERT INTO public.external_orders (
    account_id,
    source_provider,
    source_project_id,
    source_document_id,
    source_reference,
    firebase_customer_uid,
    contact_id,
    sync_status,
    fulfillment_status,
    synced_at,
    source_created_at,
    source_updated_at,
    sync_error_message
  )
  VALUES (
    p_account_id,
    p_source_provider,
    p_source_project_id,
    p_source_document_id,
    p_source_reference,
    p_firebase_customer_uid,
    p_contact_id,
    COALESCE(p_sync_status, 'synced'::public.order_sync_status_enum),
    p_fulfillment_status,
    v_now,
    p_source_created_at,
    p_source_updated_at,
    p_sync_error_message
  )
  ON CONFLICT ON CONSTRAINT uq_external_orders_source
  DO UPDATE SET
    source_reference = COALESCE(EXCLUDED.source_reference, public.external_orders.source_reference),
    firebase_customer_uid = COALESCE(EXCLUDED.firebase_customer_uid, public.external_orders.firebase_customer_uid),
    contact_id = COALESCE(EXCLUDED.contact_id, public.external_orders.contact_id),
    sync_status = EXCLUDED.sync_status,
    fulfillment_status = COALESCE(EXCLUDED.fulfillment_status, public.external_orders.fulfillment_status),
    synced_at = v_now,
    source_created_at = COALESCE(public.external_orders.source_created_at, EXCLUDED.source_created_at),
    source_updated_at = EXCLUDED.source_updated_at,
    sync_error_message = EXCLUDED.sync_error_message,
    updated_at = v_now
  WHERE
    public.external_orders.source_updated_at IS NULL
    OR EXCLUDED.source_updated_at > public.external_orders.source_updated_at
  RETURNING
    public.external_orders.id,
    (xmax = 0),
    public.external_orders.sync_status,
    public.external_orders.source_updated_at,
    public.external_orders.synced_at
  INTO
    v_order_id,
    v_was_inserted,
    v_sync_status,
    v_source_updated_at,
    v_synced_at;

  IF FOUND THEN
    RETURN QUERY SELECT
      CASE WHEN v_was_inserted THEN 'inserted' ELSE 'updated' END,
      v_order_id,
      v_sync_status,
      v_source_updated_at,
      v_synced_at;
    RETURN;
  END IF;

  -- 4. Conflict occurred but WHERE guard rejected stale/equal event
  SELECT
    eo.id,
    eo.sync_status,
    eo.source_updated_at,
    eo.synced_at
  INTO
    v_order_id,
    v_sync_status,
    v_source_updated_at,
    v_synced_at
  FROM public.external_orders eo
  WHERE eo.account_id = p_account_id
    AND eo.source_provider = p_source_provider
    AND eo.source_project_id = p_source_project_id
    AND eo.source_document_id = p_source_document_id;

  RETURN QUERY SELECT
    'stale_ignored'::TEXT,
    v_order_id,
    v_sync_status,
    v_source_updated_at,
    v_synced_at;
END;
$function$;

ALTER FUNCTION public.upsert_external_order(
  UUID,
  public.external_provider_enum,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  UUID,
  public.order_sync_status_enum,
  TEXT,
  TIMESTAMPTZ,
  TIMESTAMPTZ,
  TEXT
) OWNER TO postgres;

REVOKE ALL ON FUNCTION public.upsert_external_order(
  UUID,
  public.external_provider_enum,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  UUID,
  public.order_sync_status_enum,
  TEXT,
  TIMESTAMPTZ,
  TIMESTAMPTZ,
  TEXT
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.upsert_external_order(
  UUID,
  public.external_provider_enum,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  UUID,
  public.order_sync_status_enum,
  TEXT,
  TIMESTAMPTZ,
  TIMESTAMPTZ,
  TEXT
) TO service_role;
