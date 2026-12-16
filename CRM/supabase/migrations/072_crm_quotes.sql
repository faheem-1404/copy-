-- Durable version history for customer quotations. Prices are snapshots from
-- Core's live catalog endpoint; this table does not create or mutate orders.
CREATE TABLE IF NOT EXISTS public.crm_quotes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  quote_version INTEGER NOT NULL CHECK (quote_version > 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'superseded', 'expired', 'confirmed')),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency = 'INR'),
  quote_data JSONB NOT NULL CHECK (jsonb_typeof(quote_data) = 'object'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ,
  UNIQUE (account_id, conversation_id, quote_version)
);

CREATE INDEX IF NOT EXISTS idx_crm_quotes_account_conversation_created
  ON public.crm_quotes (account_id, conversation_id, created_at DESC);

ALTER TABLE public.crm_quotes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS crm_quotes_select ON public.crm_quotes;
CREATE POLICY crm_quotes_select ON public.crm_quotes FOR SELECT
  USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS crm_quotes_insert ON public.crm_quotes;
CREATE POLICY crm_quotes_insert ON public.crm_quotes FOR INSERT
  WITH CHECK (public.is_account_member(account_id, 'agent'));

CREATE OR REPLACE FUNCTION public.verify_crm_quote_account()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $function$
DECLARE
  v_conversation_account_id UUID;
BEGIN
  SELECT account_id INTO v_conversation_account_id
  FROM public.conversations WHERE id = NEW.conversation_id;
  IF v_conversation_account_id IS NULL OR v_conversation_account_id IS DISTINCT FROM NEW.account_id THEN
    RAISE EXCEPTION 'CRM quote conversation account mismatch'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$function$;

ALTER FUNCTION public.verify_crm_quote_account() OWNER TO postgres;
DROP TRIGGER IF EXISTS trg_verify_crm_quote_account ON public.crm_quotes;
CREATE TRIGGER trg_verify_crm_quote_account
  BEFORE INSERT OR UPDATE ON public.crm_quotes
  FOR EACH ROW EXECUTE FUNCTION public.verify_crm_quote_account();
