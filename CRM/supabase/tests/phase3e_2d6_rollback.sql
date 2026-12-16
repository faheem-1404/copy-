-- ============================================================================
-- Phase 3E.2D.6 Rollback Procedures (PostgreSQL / Supabase)
--
-- WARNING:
--   - Do NOT run destructive rollback on production without taking a full
--     logical backup (`pg_dump`) of synchronized tables first.
--   - Tables containing synchronized/operational data:
--       1. public.external_identity_links
--       2. public.external_orders
--       3. public.sync_audit
--       4. public.account_firebase_projects
--   - Destructive rollback (Section B) WILL permanently delete all data in
--     those tables. It is NOT lossless.
--   - Do NOT drop shared/pre-existing functions such as
--     public.update_updated_at_column() or public.is_account_member().
-- ============================================================================

-- ============================================================================
-- SECTION A: Targeted Rollback (065 only — preserves 062..064 tables & data)
-- ============================================================================
BEGIN;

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
) FROM PUBLIC, anon, authenticated, service_role;

-- Note: DROP FUNCTION uses ONLY IN parameter types (never OUT parameters).
DROP FUNCTION IF EXISTS public.upsert_external_order(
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
);

DROP FUNCTION IF EXISTS public.is_firebase_project_authorized(UUID, TEXT);
DROP TABLE IF EXISTS public.account_firebase_projects;

-- Post-rollback catalog verification (Section A)
DO $verify$
BEGIN
  IF to_regclass('public.external_orders') IS NULL THEN
    RAISE EXCEPTION 'Targeted rollback unexpectedly removed public.external_orders';
  END IF;
  IF to_regclass('public.account_firebase_projects') IS NOT NULL THEN
    RAISE EXCEPTION 'account_firebase_projects still exists after targeted rollback';
  END IF;
END
$verify$;

COMMIT;

-- ============================================================================
-- SECTION B: Full Integration Rollback (065 -> 064 -> 063 -> 062)
-- DATA LOSS WARNING: Drops all Phase 3E tables and data. Export backups first!
--   pg_dump --table=public.external_identity_links \
--           --table=public.external_orders \
--           --table=public.sync_audit \
--           --table=public.account_firebase_projects "$DATABASE_URL" > phase3e_backup.sql
-- ============================================================================
/*
BEGIN;

-- 1. Drop 065 objects
DROP FUNCTION IF EXISTS public.upsert_external_order(
  UUID, public.external_provider_enum, TEXT, TEXT, TEXT, TEXT, UUID,
  public.order_sync_status_enum, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT
);
DROP FUNCTION IF EXISTS public.is_firebase_project_authorized(UUID, TEXT);
DROP TABLE IF EXISTS public.account_firebase_projects;

-- 2. Drop 064 objects
DROP TRIGGER IF EXISTS trg_prevent_sync_audit_mutation ON public.sync_audit;
DROP FUNCTION IF EXISTS public.prevent_sync_audit_mutation();
DROP TABLE IF EXISTS public.sync_audit;

-- 3. Drop 063 objects
DROP TRIGGER IF EXISTS trg_verify_external_order_contact_account ON public.external_orders;
DROP FUNCTION IF EXISTS public.verify_external_order_contact_account();
DROP TABLE IF EXISTS public.external_orders;
DROP TYPE IF EXISTS public.order_sync_status_enum;

-- 4. Drop 062 objects
DROP TRIGGER IF EXISTS trg_verify_identity_link_contact_account ON public.external_identity_links;
DROP FUNCTION IF EXISTS public.verify_identity_link_contact_account();
DROP TABLE IF EXISTS public.external_identity_links;
DROP TYPE IF EXISTS public.external_verification_status_enum;
DROP TYPE IF EXISTS public.external_provider_enum;

COMMIT;
*/
