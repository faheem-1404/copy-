-- ============================================================
-- 061_ai_knowledge_docs.sql — AI knowledge base documents (no-op)
-- ============================================================
-- Previously this migration attempted to seed ELECTRODY's default
-- knowledge base documents (Delivery Fees by Chennai PIN, Payment &
-- UPI Instructions, Hardware Alternatives) using the nil placeholder
-- account UUID 00000000-0000-0000-0000-000000000000.
--
-- On a fresh database, `accounts` is empty until real users sign up
-- via Supabase Auth (`handle_new_user()` in 017_account_sharing.sql),
-- so inserting with a hardcoded/nil account_id violates the foreign
-- key constraint on `ai_knowledge_documents.account_id` and bypasses
-- chunking/embedding in `ingestDocument()`.
--
-- Those three documents are now seeded per real account after account
-- creation via `seedDefaultKnowledgeForAccount()` in
-- `src/lib/ai/default-knowledge.ts` (and `POST /api/ai/knowledge/seed`).
-- ============================================================

DO $$
BEGIN
  -- Intentional no-op: default knowledge documents are seeded per account
  -- post-signup so multi-tenant isolation and chunk ingestion are preserved.
  NULL;
END
$$;
