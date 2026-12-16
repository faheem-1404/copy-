-- Depends on 017 (account ownership), 029 (AI pause), 033 (handoff note/agent),
-- and 037 (inbound message deduplication). Called only by the service role.
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS max_customer_messages_before_handoff integer NOT NULL DEFAULT 10
    CHECK (max_customer_messages_before_handoff BETWEEN 1 AND 50);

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
BEGIN
  -- Serialize decisions for this conversation. Each waiting call recounts
  -- committed inbound messages after it acquires the row lock.
  SELECT * INTO v_thread FROM public.conversations
  WHERE id = p_conversation_id AND account_id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('handoff_triggered', false, 'error', 'conversation_not_found');
  END IF;

  SELECT max_customer_messages_before_handoff INTO v_threshold
  FROM public.accounts WHERE id = p_account_id;
  SELECT count(*) INTO v_customer_count FROM public.messages
  WHERE conversation_id = p_conversation_id AND sender_type = 'customer';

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
