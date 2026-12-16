-- ============================================================
-- 063_external_orders.sql
--
-- Creates external_orders mirror table for Firebase orders with
-- canonical uniqueness (account_id, source_provider, source_project_id,
-- source_document_id), sync-only enum, contact-account validation
-- trigger, and account-scoped RLS.
--
-- Hardened in Phase 3E.2D.6:
--   - Removed 'delivered' from order_sync_status_enum (fulfillment
--     status is stored separately in fulfillment_status)
--   - Unique dollar-quoting delimiters ($migration$, $function$)
--   - Actual BEFORE INSERT OR UPDATE trigger attached to table
-- ============================================================

DO $migration$
DECLARE
  v_has_delivered BOOLEAN := FALSE;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_type t
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typname = 'order_sync_status_enum'
  ) THEN
    CREATE TYPE public.order_sync_status_enum AS ENUM ('pending', 'synced', 'failed');
  ELSE
    SELECT EXISTS (
      SELECT 1
      FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'public'
        AND t.typname = 'order_sync_status_enum'
        AND e.enumlabel = 'delivered'
    ) INTO v_has_delivered;

    IF v_has_delivered THEN
      CREATE TYPE public.order_sync_status_enum_v2 AS ENUM ('pending', 'synced', 'failed');

      IF to_regclass('public.external_orders') IS NOT NULL THEN
        ALTER TABLE public.external_orders
          ALTER COLUMN sync_status DROP DEFAULT;

        ALTER TABLE public.external_orders
          ALTER COLUMN sync_status TYPE public.order_sync_status_enum_v2
          USING (
            CASE sync_status::text
              WHEN 'delivered' THEN 'synced'
              ELSE sync_status::text
            END
          )::public.order_sync_status_enum_v2;

        ALTER TABLE public.external_orders
          ALTER COLUMN sync_status SET DEFAULT 'pending'::public.order_sync_status_enum_v2;
      END IF;

      DROP TYPE public.order_sync_status_enum;
      ALTER TYPE public.order_sync_status_enum_v2 RENAME TO order_sync_status_enum;
    END IF;
  END IF;
END
$migration$;

CREATE TABLE IF NOT EXISTS public.external_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  source_provider public.external_provider_enum NOT NULL DEFAULT 'firebase',
  source_project_id TEXT NOT NULL,
  source_document_id TEXT NOT NULL,
  -- Display/search only; never used for canonical uniqueness
  source_reference TEXT,
  firebase_customer_uid TEXT,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  sync_status public.order_sync_status_enum NOT NULL DEFAULT 'pending',
  -- Fulfillment/delivery state from Firebase, kept separate from sync_status
  fulfillment_status TEXT,
  -- Ingestion timestamp (separate from source timestamps)
  synced_at TIMESTAMPTZ,
  -- Firebase source timestamps (nullable; never fabricated)
  source_created_at TIMESTAMPTZ,
  source_updated_at TIMESTAMPTZ,
  sync_error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_external_orders_source UNIQUE (
    account_id,
    source_provider,
    source_project_id,
    source_document_id
  )
);

CREATE INDEX IF NOT EXISTS idx_external_orders_account_contact
  ON public.external_orders (account_id, contact_id)
  WHERE contact_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_external_orders_account_reference
  ON public.external_orders (account_id, source_reference)
  WHERE source_reference IS NOT NULL;

-- ============================================================
-- Cross-account contact validation trigger (nullable contact_id)
-- ============================================================
CREATE OR REPLACE FUNCTION public.verify_external_order_contact_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_contact_account_id UUID;
BEGIN
  IF NEW.contact_id IS NULL THEN
    RETURN NEW;
  END IF;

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
      'Cross-account order contact association forbidden: contact % belongs to account %, not %',
      NEW.contact_id, v_contact_account_id, NEW.account_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.verify_external_order_contact_account() OWNER TO postgres;

DROP TRIGGER IF EXISTS trg_verify_external_order_contact_account
  ON public.external_orders;

CREATE TRIGGER trg_verify_external_order_contact_account
  BEFORE INSERT OR UPDATE ON public.external_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.verify_external_order_contact_account();

DROP TRIGGER IF EXISTS set_updated_at ON public.external_orders;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.external_orders
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

-- ============================================================
-- Row-Level Security
-- ============================================================
ALTER TABLE public.external_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_orders_select ON public.external_orders;
CREATE POLICY external_orders_select
  ON public.external_orders
  FOR SELECT
  USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS external_orders_insert ON public.external_orders;
CREATE POLICY external_orders_insert
  ON public.external_orders
  FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS external_orders_update ON public.external_orders;
CREATE POLICY external_orders_update
  ON public.external_orders
  FOR UPDATE
  USING (public.is_account_member(account_id, 'agent'))
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS external_orders_delete ON public.external_orders;
CREATE POLICY external_orders_delete
  ON public.external_orders
  FOR DELETE
  USING (public.is_account_member(account_id, 'admin'));
