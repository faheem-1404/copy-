-- Validate customer and order associations independently of API callers.
CREATE FUNCTION public.verify_conversation_order_link()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.linked_external_order_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.external_orders AS o
    WHERE o.id = NEW.linked_external_order_id AND o.account_id = NEW.account_id
      AND o.contact_id = NEW.contact_id AND o.sync_status = 'synced'
  ) THEN
    RAISE EXCEPTION 'Order is not synchronized for this customer' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER verify_conversation_order_link
  BEFORE INSERT OR UPDATE OF linked_external_order_id, account_id, contact_id ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.verify_conversation_order_link();

CREATE FUNCTION public.save_conversation_enquiry(p_account uuid, p_conversation uuid, p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_thread public.conversations%ROWTYPE;
  v_note text := btrim(p_patch->>'follow_up_note');
  v_assignee uuid := (p_patch->>'assigned_agent_id')::uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_account_member(p_account, 'agent') THEN
    RAISE EXCEPTION 'Agent membership required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR length(v_note) > 4000 THEN
    RAISE EXCEPTION 'Invalid enquiry fields' USING ERRCODE = '23514';
  END IF;
  IF v_assignee IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE account_id = p_account AND user_id = v_assignee
      AND account_role IN ('owner', 'admin', 'agent')
  ) THEN
    RAISE EXCEPTION 'Agent is not assignable' USING ERRCODE = '23514';
  END IF;
  UPDATE public.conversations
  SET enquiry_type = CASE WHEN p_patch ? 'enquiry_type' THEN p_patch->>'enquiry_type' ELSE enquiry_type END,
      enquiry_issue_flagged = CASE WHEN p_patch ? 'enquiry_issue_flagged' THEN (p_patch->>'enquiry_issue_flagged')::boolean ELSE enquiry_issue_flagged END,
      linked_external_order_id = CASE WHEN p_patch ? 'linked_external_order_id' THEN (p_patch->>'linked_external_order_id')::uuid ELSE linked_external_order_id END,
      status = CASE WHEN p_patch ? 'status' THEN p_patch->>'status' ELSE status END,
      assigned_agent_id = CASE WHEN p_patch ? 'assigned_agent_id' THEN v_assignee ELSE assigned_agent_id END
  WHERE id = p_conversation AND account_id = p_account
  RETURNING * INTO v_thread;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_note <> '' THEN
    INSERT INTO public.contact_notes (account_id, user_id, contact_id, note_text)
    VALUES (p_account, auth.uid(), v_thread.contact_id, v_note);
  END IF;
  RETURN to_jsonb(v_thread);
END;
$$;
REVOKE ALL ON FUNCTION public.save_conversation_enquiry(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_conversation_enquiry(uuid, uuid, jsonb) TO authenticated;

-- BOM state and verified quotations are written by authenticated server paths.
REVOKE INSERT, UPDATE, DELETE ON public.conversation_ai_state FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.crm_quotes FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.conversation_ai_state, public.crm_quotes TO service_role;

-- Keep meaningful BOM revisions, including a cleared BOM.
CREATE TABLE public.crm_bom_revisions (
  conversation_id uuid NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (conversation_id, version)
);
ALTER TABLE public.crm_bom_revisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY crm_bom_revisions_read ON public.crm_bom_revisions FOR SELECT
  TO authenticated USING (public.is_account_member(account_id));
REVOKE ALL ON public.crm_bom_revisions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.crm_bom_revisions TO authenticated;
GRANT SELECT, INSERT ON public.crm_bom_revisions TO service_role;

ALTER TABLE public.messages ADD COLUMN inbound_verified_at timestamptz;

ALTER TABLE public.crm_quotes
  ADD COLUMN request_id uuid,
  ADD COLUMN bom_version integer,
  ADD COLUMN confirmation_message_id uuid REFERENCES public.messages(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX crm_quotes_request_id ON public.crm_quotes (account_id, conversation_id, request_id) WHERE request_id IS NOT NULL;

INSERT INTO public.crm_bom_revisions (conversation_id, account_id, version, items, created_at)
SELECT conversation_id, account_id, version, state->'draftBomItems', updated_at
FROM public.conversation_ai_state
WHERE jsonb_typeof(state->'draftBomItems') = 'array'
  AND state->'draftBomItems' <> '[]'::jsonb;

CREATE FUNCTION public.record_crm_bom_revision()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_items jsonb := COALESCE(NEW.state->'draftBomItems', '[]'::jsonb);
BEGIN
  IF TG_OP = 'UPDATE' AND v_items = COALESCE(OLD.state->'draftBomItems', '[]'::jsonb) THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' AND v_items = '[]'::jsonb THEN RETURN NEW; END IF;
  INSERT INTO public.crm_bom_revisions (conversation_id, account_id, version, items)
  VALUES (NEW.conversation_id, NEW.account_id, NEW.version, v_items);
  UPDATE public.crm_quotes SET status = 'superseded'
  WHERE account_id = NEW.account_id AND conversation_id = NEW.conversation_id AND status = 'open';
  RETURN NEW;
END;
$$;
CREATE TRIGGER record_crm_bom_revision
  AFTER INSERT OR UPDATE OF state ON public.conversation_ai_state
  FOR EACH ROW EXECUTE FUNCTION public.record_crm_bom_revision();

CREATE FUNCTION public.save_crm_quote(
  p_account uuid, p_conversation uuid, p_bom_version integer, p_request uuid, p_quote jsonb, p_expires_at timestamptz
)
RETURNS TABLE (id uuid, quote_version integer, expires_at timestamptz, quote_data jsonb)
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_bom_version integer;
  v_quote_version integer;
  v_existing public.crm_quotes%ROWTYPE;
BEGIN
  -- Serialize version allocation and lock the BOM snapshot against concurrent edits.
  PERFORM 1 FROM public.conversations WHERE conversations.id = p_conversation
    AND account_id = p_account FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversation not found' USING ERRCODE = 'P0002'; END IF;
  IF p_request IS NOT NULL THEN
    SELECT * INTO v_existing FROM public.crm_quotes AS q
    WHERE q.account_id = p_account AND q.conversation_id = p_conversation AND q.request_id = p_request;
    IF FOUND THEN
      RETURN QUERY SELECT v_existing.id, v_existing.quote_version, v_existing.expires_at, v_existing.quote_data;
      RETURN;
    END IF;
  END IF;
  SELECT version INTO v_bom_version FROM public.conversation_ai_state
  WHERE account_id = p_account AND conversation_id = p_conversation FOR SHARE;
  IF v_bom_version IS DISTINCT FROM p_bom_version THEN
    RAISE EXCEPTION 'BOM changed during price verification' USING ERRCODE = '40001';
  END IF;
  SELECT COALESCE(MAX(q.quote_version), 0) + 1 INTO v_quote_version
  FROM public.crm_quotes AS q WHERE q.account_id = p_account AND q.conversation_id = p_conversation;
  UPDATE public.crm_quotes SET status = 'superseded'
  WHERE account_id = p_account AND conversation_id = p_conversation AND status = 'open';
  RETURN QUERY
  INSERT INTO public.crm_quotes AS q (account_id, conversation_id, quote_version, bom_version, request_id, quote_data, expires_at)
  VALUES (p_account, p_conversation, v_quote_version, p_bom_version, p_request, p_quote, p_expires_at)
  RETURNING q.id, q.quote_version, q.expires_at, q.quote_data;
END;
$$;
REVOKE ALL ON FUNCTION public.save_crm_quote(uuid, uuid, integer, uuid, jsonb, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_crm_quote(uuid, uuid, integer, uuid, jsonb, timestamptz) TO service_role;

CREATE FUNCTION public.verify_crm_quote_confirmation()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_message public.messages%ROWTYPE;
BEGIN
  IF NEW.status <> 'confirmed' OR OLD.status = 'confirmed' THEN RETURN NEW; END IF;
  SELECT * INTO v_message FROM public.messages
  WHERE conversation_id = NEW.conversation_id AND sender_type = 'customer' AND inbound_verified_at IS NOT NULL
  ORDER BY created_at DESC, inbound_verified_at DESC, id DESC LIMIT 1;
  IF OLD.status <> 'open' OR OLD.expires_at <= clock_timestamp() OR
    v_message.id IS NULL OR v_message.created_at < date_trunc('second', OLD.created_at) OR
    v_message.inbound_verified_at < OLD.created_at OR
    (NEW.confirmation_message_id IS NOT NULL AND NEW.confirmation_message_id <> v_message.id) OR
    COALESCE(regexp_replace(btrim(v_message.content_text), '[.!]+$', ''), '') !~*
      ('^(yes[[:space:],]+)?(i[[:space:]]+)?confirm[[:space:]]+((the[[:space:]]+)?quote([[:space:]]+version)?|version)[[:space:]]+v?#?0*' || NEW.quote_version::text || '$')
  THEN
    RAISE EXCEPTION 'Exact latest customer confirmation is required' USING ERRCODE = '23514';
  END IF;
  NEW.confirmation_message_id := v_message.id;
  NEW.confirmed_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER verify_crm_quote_confirmation BEFORE UPDATE OF status ON public.crm_quotes
  FOR EACH ROW EXECUTE FUNCTION public.verify_crm_quote_confirmation();
