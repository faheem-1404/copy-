-- ============================================================
-- 064_sync_audit.sql
--
-- Append-only audit log for Firebase <-> Supabase sync operations.
--
-- Hardened in Phase 3E.2D.6:
--   - Removed unrestricted authenticated INSERT policy
--   - Restricted INSERT to service_role only
--   - Account FK uses ON DELETE RESTRICT to preserve audit history
--   - Immutability trigger blocks UPDATE/DELETE for non-superuser roles
-- ============================================================

CREATE TABLE IF NOT EXISTS public.sync_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE RESTRICT,
  source_provider TEXT NOT NULL,
  source_project_id TEXT NOT NULL,
  source_document_id TEXT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('order', 'contact', 'identity_link', 'unknown')),
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete', 'retry', 'verify', 'unlink', 'sync')),
  status TEXT NOT NULL CHECK (status IN ('success', 'failed', 'partial', 'stale_ignored')),
  attempt_number INTEGER NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
  error_code TEXT,
  safe_error_message TEXT NOT NULL DEFAULT '',
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  correlation_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- If sync_audit pre-existed with ON DELETE CASCADE on account_id,
-- alter the FK to ON DELETE RESTRICT safely.
DO $migration$
DECLARE
  v_conname TEXT;
  v_confdeltype "char";
BEGIN
  SELECT c.conname, c.confdeltype
  INTO v_conname, v_confdeltype
  FROM pg_constraint c
  JOIN pg_class rel ON rel.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = rel.relnamespace
  WHERE n.nspname = 'public'
    AND rel.relname = 'sync_audit'
    AND c.contype = 'f'
    AND c.confrelid = 'public.accounts'::regclass
  LIMIT 1;

  IF v_conname IS NOT NULL AND v_confdeltype <> 'r' THEN
    EXECUTE format('ALTER TABLE public.sync_audit DROP CONSTRAINT %I', v_conname);
    ALTER TABLE public.sync_audit
      ADD CONSTRAINT sync_audit_account_id_fkey
      FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE RESTRICT;
  END IF;
END
$migration$;

CREATE INDEX IF NOT EXISTS idx_sync_audit_account_created
  ON public.sync_audit (account_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sync_audit_correlation
  ON public.sync_audit (correlation_id)
  WHERE correlation_id IS NOT NULL;

-- ============================================================
-- Append-only immutability trigger
-- ============================================================
CREATE OR REPLACE FUNCTION public.prevent_sync_audit_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $function$
BEGIN
  RAISE EXCEPTION
    'sync_audit is append-only; % operations are prohibited', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$function$;

ALTER FUNCTION public.prevent_sync_audit_mutation() OWNER TO postgres;

DROP TRIGGER IF EXISTS trg_prevent_sync_audit_mutation ON public.sync_audit;
CREATE TRIGGER trg_prevent_sync_audit_mutation
  BEFORE UPDATE OR DELETE ON public.sync_audit
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_sync_audit_mutation();

-- ============================================================
-- Row-Level Security & Privileges
-- ============================================================
ALTER TABLE public.sync_audit ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sync_audit_insert ON public.sync_audit;
DROP POLICY IF EXISTS sync_audit_authenticated_insert ON public.sync_audit;
DROP POLICY IF EXISTS sync_audit_select ON public.sync_audit;

CREATE POLICY sync_audit_select
  ON public.sync_audit
  FOR SELECT
  USING (public.is_account_member(account_id, 'admin'));

REVOKE ALL ON TABLE public.sync_audit FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.sync_audit TO authenticated;
GRANT SELECT, INSERT ON TABLE public.sync_audit TO service_role;
