-- Depends on 079 (handoff state) and follows 080_crm_workspace_access.sql.
-- Replace the old three-argument routine, which trusted a caller-supplied ID.
DROP FUNCTION IF EXISTS public.electrody_resume_ai_after_handoff(uuid, uuid, uuid);

-- Agents otherwise retain broad conversation UPDATE rights through RLS.
-- Guard the field itself so they cannot bypass the owner-only RPC.
CREATE OR REPLACE FUNCTION public.guard_ai_handoff_resume()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.ai_autoreply_disabled AND NOT NEW.ai_autoreply_disabled
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles AS p
      WHERE p.user_id = auth.uid() AND p.account_id = OLD.account_id
        AND p.account_role = 'owner'
    ) THEN
    RAISE EXCEPTION 'Only an authenticated account owner may resume AI'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_ai_handoff_resume ON public.conversations;
CREATE TRIGGER guard_ai_handoff_resume
  BEFORE UPDATE OF ai_autoreply_disabled ON public.conversations
  FOR EACH ROW EXECUTE FUNCTION public.guard_ai_handoff_resume();

CREATE OR REPLACE FUNCTION public.electrody_resume_ai_after_handoff(
  p_conversation_id uuid,
  p_account_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_thread public.conversations%ROWTYPE;
BEGIN
  IF v_caller IS NULL THEN
    RETURN jsonb_build_object('resumed', false, 'error', 'unauthenticated');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.user_id = v_caller AND p.account_id = p_account_id
      AND p.account_role = 'owner'
  ) THEN
    RETURN jsonb_build_object('resumed', false, 'error', 'owner_required');
  END IF;

  SELECT * INTO v_thread FROM public.conversations
  WHERE id = p_conversation_id AND account_id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('resumed', false, 'error', 'conversation_not_found');
  END IF;
  IF NOT v_thread.ai_autoreply_disabled THEN
    RETURN jsonb_build_object('resumed', false, 'error', 'not_handed_off');
  END IF;

  UPDATE public.conversations SET
    ai_autoreply_disabled = false,
    ai_handoff_summary = NULL,
    assigned_agent_id = NULL,
    ai_reply_count = 0,
    updated_at = now()
  WHERE id = p_conversation_id AND account_id = p_account_id;

  RETURN jsonb_build_object('resumed', true, 'conversation_id', p_conversation_id,
    'ai_autoreply_disabled', false);
END;
$$;

REVOKE ALL ON FUNCTION public.electrody_resume_ai_after_handoff(uuid, uuid)
  FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.electrody_resume_ai_after_handoff(uuid, uuid)
  TO authenticated;
