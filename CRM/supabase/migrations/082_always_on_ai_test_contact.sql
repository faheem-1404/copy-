-- The inbound webhook runs this function with the service-role JWT. Allow
-- that trusted server-side path to clear a stale automatic pause, while
-- retaining the owner-only restriction for browser/client requests.
CREATE OR REPLACE FUNCTION public.guard_ai_handoff_resume()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $guard$
BEGIN
  IF OLD.ai_autoreply_disabled AND NOT NEW.ai_autoreply_disabled
    AND NOT (
      EXISTS (
        SELECT 1 FROM public.profiles AS p
        WHERE p.user_id = auth.uid() AND p.account_id = OLD.account_id
          AND p.account_role = 'owner'
      )
      OR coalesce(auth.jwt() ->> 'role', '') = 'service_role'
    ) THEN
    RAISE EXCEPTION 'Only an authenticated account owner or trusted service role may resume AI'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$guard$;

-- Keep the explicitly approved ELECTRODY owner test number out of the
-- automatic customer-message handoff threshold. Human-assigned conversations
-- remain owned by the assigned agent.
CREATE OR REPLACE FUNCTION public.electrody_handle_customer_message_handoff(
  p_conversation_id uuid,
  p_account_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_thread public.conversations%ROWTYPE;
  v_threshold integer;
  v_customer_count integer;
  v_agent uuid;
  v_contact_phone text;
BEGIN
  SELECT * INTO v_thread FROM public.conversations
  WHERE id = p_conversation_id AND account_id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('handoff_triggered', false, 'error', 'conversation_not_found');
  END IF;

  SELECT max_customer_messages_before_handoff INTO v_threshold
  FROM public.accounts WHERE id = p_account_id;
  SELECT count(*) INTO v_customer_count FROM public.messages
  WHERE conversation_id = p_conversation_id AND sender_type = 'customer';

  SELECT regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
    INTO v_contact_phone
  FROM public.contacts
  WHERE id = v_thread.contact_id AND account_id = p_account_id;

  -- This exact number is explicitly configured by the account owner as the
  -- permanent AI test contact. Clear legacy automatic pauses and bypass only
  -- the per-contact customer-message handoff limit. A human assignment still
  -- wins and the account-wide provider throttle remains active in the app.
  IF v_contact_phone = '919150526725' AND v_thread.assigned_agent_id IS NULL THEN
    UPDATE public.conversations SET
      ai_autoreply_disabled = false,
      ai_handoff_summary = NULL,
      updated_at = now()
    WHERE id = p_conversation_id AND account_id = p_account_id;

    RETURN jsonb_build_object(
      'handoff_triggered', false,
      'handed_off', false,
      'always_on_test_contact', true,
      'customer_message_count', v_customer_count,
      'threshold', v_threshold
    );
  END IF;

  IF v_thread.ai_autoreply_disabled THEN
    RETURN jsonb_build_object('handoff_triggered', false, 'handed_off', true,
      'customer_message_count', v_customer_count, 'threshold', v_threshold);
  END IF;
  IF v_customer_count <= v_threshold THEN
    RETURN jsonb_build_object('handoff_triggered', false, 'handed_off', false,
      'customer_message_count', v_customer_count, 'threshold', v_threshold);
  END IF;

  SELECT c.handoff_agent_id INTO v_agent FROM public.ai_configs AS c
  JOIN public.profiles AS p ON p.user_id = c.handoff_agent_id
    AND p.account_id = p_account_id AND p.account_role IN ('owner', 'admin', 'agent')
  WHERE c.account_id = p_account_id;

  UPDATE public.conversations SET
    ai_autoreply_disabled = true,
    ai_handoff_summary = format('Automatic handoff after %s customer messages (limit %s).',
      v_customer_count, v_threshold),
    assigned_agent_id = COALESCE(assigned_agent_id, v_agent),
    updated_at = now()
  WHERE id = p_conversation_id AND account_id = p_account_id
    AND ai_autoreply_disabled = false;

  RETURN jsonb_build_object('handoff_triggered', true, 'handed_off', true,
    'customer_message_count', v_customer_count, 'threshold', v_threshold,
    'assigned_agent_id', COALESCE(v_thread.assigned_agent_id, v_agent));
END;
$$;

REVOKE ALL ON FUNCTION public.electrody_handle_customer_message_handoff(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.electrody_handle_customer_message_handoff(uuid, uuid)
  TO service_role;
