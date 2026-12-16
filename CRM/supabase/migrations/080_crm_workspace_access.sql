-- Make workspace privileges explicit on databases without Supabase default grants.
-- Depends on 063, 067, 069, 072 and 076. Existing RLS still scopes every client read.
-- No data, policies, indexes, or routines are rewritten.
REVOKE ALL ON public.external_orders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.external_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.external_orders TO service_role;

GRANT SELECT, INSERT, UPDATE ON public.external_order_requests TO authenticated;
GRANT SELECT ON public.conversation_ai_state, public.crm_quotes TO authenticated;
