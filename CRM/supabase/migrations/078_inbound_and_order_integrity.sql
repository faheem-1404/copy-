-- A signed inbound message is evidence. Browser sessions cannot create that
-- evidence, transfer it to another thread, or change its author, time or text.
CREATE FUNCTION public.protect_verified_inbound()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user NOT IN ('service_role', 'postgres', 'supabase_admin') THEN
    IF TG_OP = 'DELETE' THEN
      IF OLD.inbound_verified_at IS NOT NULL AND pg_trigger_depth() = 1 THEN
        RAISE EXCEPTION 'Verified inbound evidence cannot be deleted' USING ERRCODE = '42501';
      END IF;
      RETURN OLD;
    END IF;
    IF TG_OP = 'INSERT' AND NEW.inbound_verified_at IS NOT NULL THEN
      RAISE EXCEPTION 'Only the webhook can create verified inbound evidence' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.inbound_verified_at IS DISTINCT FROM OLD.inbound_verified_at OR
      (OLD.inbound_verified_at IS NOT NULL AND
       (NEW.conversation_id, NEW.sender_type, NEW.message_id, NEW.created_at, NEW.content_text)
       IS DISTINCT FROM (OLD.conversation_id, OLD.sender_type, OLD.message_id, OLD.created_at, OLD.content_text))) THEN
      RAISE EXCEPTION 'Verified inbound evidence is immutable' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER protect_verified_inbound BEFORE INSERT OR UPDATE OR DELETE ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.protect_verified_inbound();

CREATE FUNCTION public.record_verified_inbound_activity()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  UPDATE public.conversations
  SET unread_count = COALESCE(unread_count, 0) + 1,
      last_message_text = CASE WHEN last_message_at IS NULL OR last_message_at <= NEW.created_at
        THEN COALESCE(NULLIF(NEW.content_text, ''), '[' || NEW.content_type || ']') ELSE last_message_text END,
      last_message_at = GREATEST(last_message_at, NEW.created_at),
      status = CASE WHEN status = 'closed' AND (closed_at IS NULL OR closed_at <= NEW.created_at)
        THEN 'open' ELSE status END,
      updated_at = now()
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER record_verified_inbound_activity AFTER INSERT ON public.messages
  FOR EACH ROW WHEN (NEW.sender_type = 'customer' AND NEW.inbound_verified_at IS NOT NULL)
  EXECUTE FUNCTION public.record_verified_inbound_activity();

-- Detach unverified associations as newer authoritative snapshots arrive.
CREATE FUNCTION public.verify_core_order_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.contact_id IS NOT NULL AND NEW.source_provider = 'firebase' AND NOT EXISTS (
    SELECT 1 FROM public.external_identity_links AS l
    WHERE l.account_id = NEW.account_id AND l.contact_id = NEW.contact_id
      AND l.provider = 'firebase' AND l.external_project_id = NEW.source_project_id
      AND l.external_uid = NEW.firebase_customer_uid AND l.verification_status = 'verified'
  ) THEN
    NEW.contact_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER verify_core_order_identity BEFORE INSERT OR UPDATE OF contact_id, firebase_customer_uid, source_project_id, account_id
  ON public.external_orders FOR EACH ROW EXECUTE FUNCTION public.verify_core_order_identity();

CREATE OR REPLACE FUNCTION public.verify_order_request_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_order public.external_orders%ROWTYPE;
BEGIN
  SELECT * INTO STRICT v_order FROM public.external_orders WHERE id = NEW.external_order_id;
  IF v_order.account_id IS DISTINCT FROM NEW.account_id OR
     (NEW.contact_id IS NOT NULL AND NEW.contact_id IS DISTINCT FROM v_order.contact_id) OR
     (NEW.conversation_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.conversations
       WHERE id = NEW.conversation_id AND account_id = NEW.account_id AND contact_id = v_order.contact_id
     )) THEN
    RAISE EXCEPTION 'Order request does not match the customer or conversation' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

-- Match an order already received before its customer identity was verified.
-- Changes to the identity never change the Core update timestamp or facts.
CREATE FUNCTION public.refresh_orders_for_verified_identity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.provider = 'firebase' AND OLD.verification_status = 'verified' THEN
    UPDATE public.external_orders SET contact_id = NULL
    WHERE account_id = OLD.account_id AND source_provider = 'firebase' AND source_project_id = OLD.external_project_id
      AND firebase_customer_uid = OLD.external_uid AND contact_id = OLD.contact_id;
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.provider = 'firebase' AND NEW.verification_status = 'verified' THEN
    UPDATE public.external_orders SET contact_id = NEW.contact_id
    WHERE account_id = NEW.account_id AND source_provider = 'firebase' AND source_project_id = NEW.external_project_id
      AND firebase_customer_uid = NEW.external_uid AND contact_id IS DISTINCT FROM NEW.contact_id;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_orders_for_verified_identity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER refresh_orders_for_verified_identity AFTER INSERT OR UPDATE OF contact_id, verification_status OR DELETE
  ON public.external_identity_links FOR EACH ROW EXECUTE FUNCTION public.refresh_orders_for_verified_identity();

CREATE FUNCTION public.clear_mismatched_conversation_order_link()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.conversations SET linked_external_order_id = NULL
  WHERE account_id = NEW.account_id AND linked_external_order_id = NEW.id
    AND (contact_id IS DISTINCT FROM NEW.contact_id OR NEW.sync_status <> 'synced');
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_mismatched_conversation_order_link() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER clear_mismatched_conversation_order_link AFTER UPDATE OF contact_id, sync_status
  ON public.external_orders FOR EACH ROW
  WHEN (OLD.contact_id IS DISTINCT FROM NEW.contact_id OR OLD.sync_status IS DISTINCT FROM NEW.sync_status)
  EXECUTE FUNCTION public.clear_mismatched_conversation_order_link();
