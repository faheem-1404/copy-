-- Distinguish a default agent assignment made by the AI handoff
-- from a human explicitly taking ownership of a conversation.
ALTER TABLE public.conversations
  ADD COLUMN IF NOT EXISTS ai_handoff_auto_assigned BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION public.electrody_resume_stale_ai_handoffs(
  p_now TIMESTAMPTZ DEFAULT now(),
  p_inactive_for INTERVAL DEFAULT interval '12 hours',
  p_limit INTEGER DEFAULT 200
)
RETURNS JSONB
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_ids UUID[];
  v_count INTEGER;
BEGIN
  IF p_inactive_for <= interval '0 seconds' OR p_limit < 1 OR p_limit > 1000 THEN
    RAISE EXCEPTION 'Invalid stale handoff sweep parameters';
  END IF;

  WITH stale AS (
    SELECT c.id
    FROM public.conversations c
    WHERE c.ai_autoreply_disabled = TRUE
      AND c.ai_handoff_summary IS NOT NULL
      AND (c.assigned_agent_id IS NULL OR c.ai_handoff_auto_assigned = TRUE)
      AND GREATEST(
        COALESCE(c.last_inbound_at, c.created_at),
        COALESCE(c.last_message_at, c.created_at)
      ) <= p_now - p_inactive_for
    ORDER BY c.last_message_at NULLS FIRST, c.created_at
    FOR UPDATE SKIP LOCKED
    LIMIT p_limit
  ),
  resumed AS (
    UPDATE public.conversations c
    SET ai_autoreply_disabled = FALSE,
        ai_handoff_summary = NULL,
        assigned_agent_id = CASE
          WHEN c.ai_handoff_auto_assigned THEN NULL
          ELSE c.assigned_agent_id
        END,
        ai_handoff_auto_assigned = FALSE,
        ai_reply_count = 0,
        updated_at = p_now
    FROM stale s
    WHERE c.id = s.id
      AND (c.assigned_agent_id IS NULL OR c.ai_handoff_auto_assigned = TRUE)
      AND c.ai_autoreply_disabled = TRUE
    RETURNING c.id
  )
  SELECT COALESCE(array_agg(id), ARRAY[]::UUID[]), count(*)
  INTO v_ids, v_count
  FROM resumed;

  RETURN jsonb_build_object('resumed_count', v_count, 'conversation_ids', to_jsonb(v_ids));
END;
$$;

REVOKE ALL ON FUNCTION public.electrody_resume_stale_ai_handoffs(TIMESTAMPTZ, INTERVAL, INTEGER)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.electrody_resume_stale_ai_handoffs(TIMESTAMPTZ, INTERVAL, INTEGER)
  TO service_role;
