-- ============================================================
-- 067_enquiry_workflows.sql
--
-- Extends conversations with operational enquiry classification
-- and order-issue flagging, and adds external_order_requests for
-- safe staff-reviewed modification/cancellation requests.
-- ============================================================

ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS enquiry_type TEXT
    CHECK (
      enquiry_type IS NULL OR enquiry_type IN (
        'new_order',
        'order_status',
        'payment',
        'delivery',
        'product_component',
        'order_modification',
        'cancellation',
        'general',
        'complaint',
        'other'
      )
    ),
  ADD COLUMN IF NOT EXISTS enquiry_issue_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS linked_external_order_id UUID
    REFERENCES public.external_orders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_account_enquiry_type
  ON public.conversations (account_id, enquiry_type)
  WHERE enquiry_type IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_conversations_account_issue_flagged
  ON public.conversations (account_id, enquiry_issue_flagged)
  WHERE enquiry_issue_flagged = TRUE;

CREATE TABLE IF NOT EXISTS public.external_order_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id UUID REFERENCES public.conversations(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.contacts(id) ON DELETE SET NULL,
  external_order_id UUID NOT NULL REFERENCES public.external_orders(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL CHECK (request_type IN ('modification', 'cancellation')),
  request_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (request_status IN ('pending_review', 'approved_for_firebase', 'rejected', 'confirmed_by_firebase')),
  requested_details TEXT NOT NULL,
  requested_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_external_order_requests_account_status
  ON public.external_order_requests (account_id, request_status, created_at DESC);

CREATE OR REPLACE FUNCTION public.verify_order_request_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_order_account_id UUID;
BEGIN
  SELECT eo.account_id
  INTO v_order_account_id
  FROM public.external_orders eo
  WHERE eo.id = NEW.external_order_id;

  IF v_order_account_id IS NULL THEN
    RAISE EXCEPTION 'External order % does not exist', NEW.external_order_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_order_account_id IS DISTINCT FROM NEW.account_id THEN
    RAISE EXCEPTION 'Cross-account order request forbidden'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.verify_order_request_account() OWNER TO postgres;

DROP TRIGGER IF EXISTS trg_verify_order_request_account ON public.external_order_requests;
CREATE TRIGGER trg_verify_order_request_account
  BEFORE INSERT OR UPDATE ON public.external_order_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.verify_order_request_account();

DROP TRIGGER IF EXISTS set_updated_at ON public.external_order_requests;
CREATE TRIGGER set_updated_at
  BEFORE UPDATE ON public.external_order_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.external_order_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS external_order_requests_select ON public.external_order_requests;
CREATE POLICY external_order_requests_select
  ON public.external_order_requests FOR SELECT
  USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS external_order_requests_insert ON public.external_order_requests;
CREATE POLICY external_order_requests_insert
  ON public.external_order_requests FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent'));

DROP POLICY IF EXISTS external_order_requests_update ON public.external_order_requests;
CREATE POLICY external_order_requests_update
  ON public.external_order_requests FOR UPDATE
  USING (public.is_account_member(account_id, 'admin'))
  WITH CHECK (public.is_account_member(account_id, 'admin'));
