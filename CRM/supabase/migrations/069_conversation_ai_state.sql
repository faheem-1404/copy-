-- ============================================================
-- 069_conversation_ai_state.sql
--
-- Lightweight per-conversation structured AI state for multi-turn
-- product discovery, draft BOMs, and order-enquiry tracking.
-- Scoped by account_id and guarded by optimistic version locking.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.conversation_ai_state (
  conversation_id UUID PRIMARY KEY REFERENCES public.conversations(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  state JSONB NOT NULL DEFAULT '{}'::jsonb,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversation_ai_state_account_updated
  ON public.conversation_ai_state (account_id, updated_at DESC);

ALTER TABLE public.conversation_ai_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conversation_ai_state_select ON public.conversation_ai_state;
CREATE POLICY conversation_ai_state_select
  ON public.conversation_ai_state FOR SELECT
  USING (public.is_account_member(account_id));

DROP POLICY IF EXISTS conversation_ai_state_insert ON public.conversation_ai_state;
CREATE POLICY conversation_ai_state_insert
  ON public.conversation_ai_state FOR INSERT
  WITH CHECK (public.is_account_member(account_id));

DROP POLICY IF EXISTS conversation_ai_state_update ON public.conversation_ai_state;
CREATE POLICY conversation_ai_state_update
  ON public.conversation_ai_state FOR UPDATE
  USING (public.is_account_member(account_id))
  WITH CHECK (public.is_account_member(account_id));

DROP POLICY IF EXISTS conversation_ai_state_delete ON public.conversation_ai_state;
CREATE POLICY conversation_ai_state_delete
  ON public.conversation_ai_state FOR DELETE
  USING (public.is_account_member(account_id));
