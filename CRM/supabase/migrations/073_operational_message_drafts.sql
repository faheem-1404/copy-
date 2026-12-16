-- Provider-neutral drafts and immutable template versions. No sender or queue
-- reads these tables. Keep data when reverting the application.
CREATE TABLE public.operational_template_versions (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  template_key text NOT NULL CHECK (template_key ~ '^[a-z][a-z0-9_.-]{2,95}$'),
  version integer NOT NULL CHECK (version > 0),
  definition jsonb NOT NULL CHECK (jsonb_typeof(definition) = 'object'),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, template_key, version)
);

CREATE VIEW public.operational_templates_current WITH (security_invoker = true) AS
  SELECT DISTINCT ON (account_id, template_key) account_id, template_key, version, definition
  FROM public.operational_template_versions
  ORDER BY account_id, template_key, version DESC;

CREATE TABLE public.operational_message_drafts (
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE CASCADE,
  template_key text NOT NULL,
  template_version integer NOT NULL CHECK (template_version >= 0),
  event_key text NOT NULL,
  audience text NOT NULL CHECK (audience IN ('customer', 'vendor', 'internal')),
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'internal_note')),
  language text NOT NULL CHECK (language IN ('en', 'tanglish')),
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4096),
  source_id uuid,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, request_id)
);

CREATE OR REPLACE FUNCTION public.verify_operational_draft_conversation()
RETURNS trigger LANGUAGE plpgsql SET search_path TO public AS $$
BEGIN
  IF NEW.conversation_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.conversations WHERE id = NEW.conversation_id AND account_id = NEW.account_id
  ) THEN
    RAISE EXCEPTION 'Draft conversation account mismatch' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER verify_operational_draft_conversation BEFORE INSERT OR UPDATE
ON public.operational_message_drafts FOR EACH ROW
EXECUTE FUNCTION public.verify_operational_draft_conversation();

CREATE INDEX operational_drafts_conversation
  ON public.operational_message_drafts (account_id, conversation_id, created_at DESC);

ALTER TABLE public.operational_template_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operational_message_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.operational_template_versions, public.operational_templates_current,
  public.operational_message_drafts FROM anon, authenticated;
GRANT SELECT ON public.operational_template_versions, public.operational_templates_current TO authenticated;
GRANT SELECT ON public.operational_message_drafts TO authenticated;
GRANT SELECT, INSERT ON public.operational_template_versions, public.operational_message_drafts TO service_role;
CREATE POLICY operational_template_read ON public.operational_template_versions FOR SELECT
  TO authenticated USING (public.is_account_member(account_id, 'agent'));
CREATE POLICY operational_draft_read ON public.operational_message_drafts FOR SELECT
  TO authenticated USING (public.is_account_member(account_id, 'agent'));
