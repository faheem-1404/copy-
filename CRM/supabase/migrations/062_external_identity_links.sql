-- ============================================================
-- 062_external_identity_links.sql
--
-- Creates external_identity_links with account-scoped uniqueness,
-- cross-account contact validation triggers, and RLS policies.
--
-- Hardened in Phase 3E.2D.6:
--   - Unique dollar-quoting delimiters ($migration$, $function$)
--   - Schema-qualified type & function existence checks
--   - Actual BEFORE INSERT OR UPDATE trigger attached to table
-- ============================================================

DO $migration$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typname = 'external_provider_enum'
  ) THEN
    CREATE TYPE public.external_provider_enum AS ENUM ('firebase', 'whatsapp');
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typname = 'external_verification_status_enum'
  ) THEN
    CREATE TYPE public.external_verification_status_enum AS ENUM (
      'unverified',
      'verified',
      'pending'
    );
  END IF;
END
$migration$;

CREATE TABLE IF NOT EXISTS public.external_identity_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  contact_id UUID NOT NULL REFERENCES public.contacts(id) ON DELETE CASCADE,
  provider public.external_provider_enum NOT NULL,
  external_project_id TEXT NOT NULL,
  external_uid TEXT NOT NULL,
  verification_status public.external_verification_status_enum NOT NULL DEFAULT 'unverified',
  linking_method TEXT,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_external_identity_links_key UNIQUE (
    account_id,
    provider,
    external_project_id,
    external_uid
  )
);

CREATE INDEX IF NOT EXISTS idx_external_identity_links_account_contact
  ON public.external_identity_links (account_id, contact_id);

CREATE INDEX IF NOT EXISTS idx_external_identity_links_lookup
  ON public.external_identity_links (
    account_id,
    provider,
    external_project_id,
    external_uid
  );

-- ============================================================
-- Cross-account contact validation trigger
-- ============================================================
CREATE OR REPLACE FUNCTION public.verify_identity_link_contact_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_contact_account_id UUID;
BEGIN
  SELECT c.account_id
  INTO v_contact_account_id
  FROM public.contacts c
  WHERE c.id = NEW.contact_id;

  IF v_contact_account_id IS NULL THEN
    RAISE EXCEPTION
      'Contact % does not exist', NEW.contact_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_contact_account_id IS DISTINCT FROM NEW.account_id THEN
    RAISE EXCEPTION
      'Cross-account identity link forbidden: contact % belongs to account %, not %',
      NEW.contact_id, v_contact_account_id, NEW.account_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.verify_identity_link_contact_account() OWNER TO postgres;

DROP TRIGGER IF EXISTS trg_verify_identity_link_contact_account
  ON public.external_identity_links;

CREATE TRIGGER trg_verify_identity_link_contact_account
  BEFORE INSERT OR UPDATE ON public.external_identity_links
  FOR EACH ROW
  EXECUTE FUNCTION public.verify_identity_link_contact_account();

DROP TRIGGER IF EXISTS set_updated_at ON public.external_identity_links;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.external_identity_links
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================
-- Row-Level Security
-- ============================================================
ALTER TABLE public.external_identity_links ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_identity_links_select ON public.external_identity_links;
CREATE POLICY external_identity_links_select
  ON public.external_identity_links
  FOR SELECT
  USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS external_identity_links_insert ON public.external_identity_links;
CREATE POLICY external_identity_links_insert
  ON public.external_identity_links
  FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS external_identity_links_update ON public.external_identity_links;
CREATE POLICY external_identity_links_update
  ON public.external_identity_links
  FOR UPDATE
  USING (public.is_account_member(account_id, 'admin'))
  WITH CHECK (public.is_account_member(account_id, 'admin'));

DROP POLICY IF EXISTS external_identity_links_delete ON public.external_identity_links;
CREATE POLICY external_identity_links_delete
  ON public.external_identity_links
  FOR DELETE
  USING (public.is_account_member(account_id, 'admin'));
