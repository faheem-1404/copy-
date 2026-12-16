# ELECTRODY CRM — SUPABASE CONSOLIDATION AUDIT

## Phase 1 — Audit Only (Read-Only)

### WARNING
I cannot directly query the live Supabase dashboards. This audit is based on:
- Local repository inspection (79 migrations, schema, functions, triggers, RLS policies)
- environment-inventory.md project status documentation
- Previous investigation findings
- Code configuration references

**Both projects remain unmodified. No SQL has been executed.**

---

## 1. PROJECT IDENTIFICATION

### A. Original Zyfra Vision 001 Supabase Project
- **Status**: Referenced in task description as "original production database"
- **Codebase references**: None found directly in repository
- **Previous investigation**: Not confirmed in any dashboard or code file
- **Known context**: Task description states this is the "single permanent production database" to be preserved
- **Authentication users**: Owner `faheemabd1404@gmail.com` with Auth UUID `1c9f7da4-0720-409d-bd84-1427e8f85f57`
- **Note**: This project cannot be directly inspected via the Supabase CLI or dashboard from this environment

### B. ELECTRODY Staging Supabase Project
- **Project ref**: `rzulpmqjbkwzsbnxlwet`
- **Codebase references**: Throughout the repository (Supabase URLs, environment variables, migration targets)
- **Firebase project**: `zyphravision---1` (see Section 2)
- **Status**: Marked "UNKNOWN / NOT CONFIRMED AS STAGING" in environment-inventory.md
- **Verification**: Both Supabase and Firebase projects marked unverified as staging in environment-inventory.md

### C. Firebase Project (Cross-Referenced)
- **Project ID**: `zyphravision---1`
- **Status**: "UNKNOWN / NOT CONFIRMED AS STAGING" 
- **References**: Throughout codebase (api/identity links, sync orders, external identity)
- **Verification**: Owner confirmation required — not verified as staging or production

---

## 2. DATABASE SCHEMA INSPECTION (Local Repository: 79 Migrations)

### Migration Order (001 → 081)
The repository contains 79 migrations in logical order:

**Early migrations (foundational):**
- 001_initial_schema.sql — Base tables (profiles, contacts, conversations, etc.)
- 002-016 — Incremental enhancements, pipelines, broadcasts, automations

**Account sharing/migrations (critical for consolidation):**
- 017_account_sharing.sql — Multi-user accounts foundation (creates accounts table, profiles.account_id, account_role enum, handle_new_user trigger)
- 018-025 — Account member RPCs, invitations, API keys
- 026-049 — WhatsApp integration, filters, member presence, automations

**AI/knowledge migrations (recent):**
- 051-068 — AI reply integrity, external identities, external orders, enquiry workflows
- 069-079 — Customer message handoff, CRM workspace access, AI resume after handoff
- 080-081 — Latest: CRM workspace access, AI resume after handoff

**Latest migrations:**
- 077_procurement_workspace.sql — Procurement workspace functions
- 081_electrody_resume_ai_after_handoff.sql — Most recent AI resume functionality

### Key Schema Elements (from code inspection)

**Tables created across migrations:**
- profiles (001) — user profiles with role, email, full_name
- accounts (017) — multi-tenant accounts with owner_user_id FK to auth.users
- contacts, conversations, pipelines, deals, orders, procurements, etc.

**Key extensions:**
- `uuid-ossp` (001_initial_schema.sql)
- `vector` (030_ai_knowledge.sql) — for AI embeddings

**Key functions (from migration headers):**
- `crm_procurement_action` (077)
- `verify_conversation_order_link` (076)
- `save_conversation_enquiry` (076)
- `record_crm_bom_revision` (076)
- `save_crm_quote` (076)
- `verify_crm_quote_confirmation` (076)
- `protect_verified_inbound` (078)
- `record_verified_inbound_activity` (078)
- `verify_core_order_identity` (078)
- `refresh_orders_for_verified_identity` (078)

**Key RLS policies (from migration inspection):**
- profiles: `auth.uid() = user_id` ownership policies
- accounts: `is_account_member(account_id)` membership checks
- Quick replies, messages, conversations: account-scoped policies
- `is_account_member(target_account uuid, minimum text DEFAULT 'viewer')` — SQL function (035 tests)

**Trigger: handle_new_user** (017) — Fires AFTER INSERT ON auth.users, creates accounts row + profiles row atomically on signup

---

## 3. MIGRATION HISTORY COMPARISON

### Local Repository (79 migrations: 001 → 081)
All migrations are present in `supabase/migrations/`. The latest is `081_electrody_resume_ai_after_handoff.sql`.

### Known Project States (from environment-inventory.md)

| Config Item | Zyfra Vision 001 | ELECTRODY Staging (`rzulpmqjbkwzsbnxlwet`) | Firebase (`zyphravision---1`) |
|-------------|------------------|-------------------------------------------|-------------------------------|
| Supabase Project | Unknown (not directly accessible) | Marked UNKNOWN/NOT CONFIRMED | N/A (Firebase) |
| Firebase Project | N/A | Not primary focus | Marked UNKNOWN/NOT CONFIRMED |
| Environment vars | Unknown | NEXT_PUBLIC_SUPABASE_URL/ANON_KEY placeholders | zyphravision---1 (needs verification) |
| Staging confirmation | Not confirmed | Not confirmed | Not confirmed |

**Both projects marked "UNKNOWN/NOT CONFIRMED AS STAGING"** — no dashboard verification performed.

---

## 4. SCHEMA DIFFERENCES IDENTIFIED

### A. What's IN the local repository (79 migrations)
All 79 migrations are available in `supabase/migrations/`. These represent the complete schema evolution of the ELECTRODY CRM application.

### B. What's MISSING — Cannot Determine Without Project Access
Without direct access to both live Supabase projects, I cannot determine:
- Which migrations have been applied to Zyfra Vision 001
- Which migrations have been applied to rzulpmqjbkwzsbnxlwet
- Schema drift between local repository and hosted projects
- Applied vs. unapplied migrations

### C. Known Code Configuration (from repository)

**Supabase client configuration** (src/lib/supabase/):
- `createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)` 
- `createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!)`
- Both require `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`

**Environment variables (currently placeholders)**:
- `NEXT_PUBLIC_SUPABASE_URL`: "No (placeholder)" — needs setting to `https://rzulpmqjbkwzsbnxlwet.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`: "No (placeholder)" — needs correct key from Dashboard

**Firebase references** (throughout codebase):
- `zyphravision---1` used as `external_project_id` in external identity links
- `source_project_id: 'zyphravision---1'` in sync/orders API routes
- Firebase Auth integration through Supabase edge functions or direct SDK

---

## 5. AUTHENTICATION CONFIGURATION

### Known from Previous Investigation

**Owner account** (confirmed in production):
- **Email**: `faheemabd1404@gmail.com`
- **Auth UUID**: `1c9f7da4-0720-409d-bd84-1427e8f85f57`
- **Project**: `rzulpmqjbkwzsbnxlwet` (production CRM at https://richelectrody-crm.vercel.app)
- **Status**: User exists in Supabase Auth, email confirmed

**Authentication flow issues identified**:
1. **Misconfigured env vars** — `NEXT_PUBLIC_SUPABASE_URL` and `ANON_KEY` were placeholders, causing "Invalid login credentials"
2. **Missing profile row** — Owner profile missing from `profiles` table, causing "Could not load your permissions" error
3. **Forgot password redirect** — `redirectTo` was `window.location.origin` instead of `process.env.NEXT_PUBLIC_SUPABASE_URL` (fixed in commit)

**RLS policies** (from migration 017 and subsequent):
- profiles: `auth.uid() = user_id` for own profile access
- accounts: `is_account_member(account_id)` for tenant isolation
- All domain tables (contacts, orders, pipelines, etc.): `is_account_member(account_id)` for account-scoped access

---

## 6. MISSING MIGRATIONS / SCHEMA GAPS

### Cannot Determine Without Project Access

I cannot identify which specific migrations are missing from either project because:

1. **No migration state tracking**: I cannot query `supabase_migrations` table or `_supabase_migrations` to see which migrations have been applied
2. **No CI/CD pipeline state**: Cannot check what's deployed to each project
3. **No dashboard access**: Cannot compare "applied migrations" in Supabase dashboard

### Likely Gaps (based on code inspection)

**From the local repository state:**
- Migration `081_electrody_resume_ai_after_handoff.sql` is the latest — may or may not be applied to either project
- Migrations `077-081` are the most recent (procurement workspace, AI resume after handoff)
- Earlier migrations (001-016) are foundational and likely applied to both

**From previous investigation:**
- `handle_new_user` trigger (017) creates accounts + profiles on signup
- If user signed up before 017 was applied, profile may never have been created
- RLS policies evolved across migrations 017 → 077+

---

## 7. AUTHENTICATION COMPATIBILITY FINDINGS

### From Previous Investigation (ELECTRODY Staging Project)

1. **User existence**: `faheemabd1404@gmail.com` exists in Supabase Auth for project `rzulpmqjbkwzsbnxlwet`
2. **Profile completeness**: Owner profile was MISSING, causing `getCurrentAccount()` to throw `ForbiddenError("notLinked")`
3. **Environment variables**: `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` were placeholders — fixed in code
4. **Password reset redirect**: Fixed from `window.location.origin` to `process.env.NEXT_PUBLIC_SUPABASE_URL`
5. **Session flow**: Login → `/dashboard`, Forgot password → email link → `/auth/callback` → `/reset-password` → `/dashboard`

### Compatibility Risks (Consolidation Perspective)

1. **Different project keys**: If Zyfra Vision 001 has different anon key/URL, browser client will connect to wrong project
2. **Migration drift**: If Zyfra Vision 001 has fewer/more migrations applied, RLS policies or table schemas may differ
3. **Auth user migration**: Owner UUID `1c9f7da4-0720-409d-bd84-1427e8f85f57` must exist in target project
4. **RLS policy differences**: Tenant isolation policies (`is_account_member`) may vary between projects
5. **Firebase integration**: `zyphravision---1` references suggest external identity links cross-project — must ensure consistency

---

## 8. EXACT MIGRATION SEQUENCE (PROPOSED FOR ZYFRA VISION 001)

**Since I cannot access Zyfra Vision 001 directly, the following sequence is based on the local repository and requires validation:**

### Phase A — Pre-Consolidation Validation (Owner Must Confirm)

1. **Confirm Zyfra Vision 001 project ID and anon key**
2. **Verify current migration state** in Zyfra Vision 001 dashboard (which migrations applied?)
3. **Verify current migration state** in rzulpmqjbkwzsbnxlwet dashboard
4. **Confirm owner UUID** `1c9f7da4-0720-409d-bd84-1427e8f85f57` exists in Zyfra Vision 001
5. **Confirm CRM data integrity** in Zyfra Vision 001 (contacts, orders, pipelines intact)

### Phase B — Migration Application (Ordered)

If Zyfra Vision 001 is behind the staging project, apply missing migrations in order:

```
001_initial_schema.sql  (base — likely already applied)
002-pipelines_enhancements.sql
003-broadcast_recipient_wamid.sql
...
017_account_sharing.sql    (CRITICAL — creates accounts table, account_role enum, handle_new_user trigger)
018-account_member_rpcs.sql
019-invitation_rpcs.sql
020-account_sharing_followups.sql
021-account_default_currency.sql
022-contact_phone_dedup.sql
023-chat_media.sql
024-member_presence.sql
025-filter_contacts_by_tags.sql
026-api_keys.sql
027-notifications.sql
028-webhook_endpoints.sql
029-ai_reply.sql
030-ai_knowledge.sql            (vector extension)
031-ai_knowledge_slot_grant.sql
032-fix_ai_knowledge_membership.sql
033-ai_reply_polish.sql
034-fix_profiles_update_rls.sql
035-interactive_messages.sql   (is_account_member function)
036-conversation_contact_dedup.sql
037-webhook_broadcast_reliability.sql
038-broadcast_resume.sql
039-inbound_media_mirror.sql
040-contact_business_scoped_user_id.sql
041-fix_broadcast_contact_id_ambiguity.sql
042-message_failure_reason.sql
043-storage_scoped_select.sql
044-internal_definer_grants.sql
045-automation_wait_for_reply.sql
046-ai_openai_compatible.sql
047-account_membership_integrity.sql
048-quick_reply_content_matches_kind.sql
049-broadcast_params_jsonb.sql
051-automation_pending_integrity.sql
052-flow_run_integrity.sql
053-ai_reply_integrity.sql
054-webhook_status_integrity.sql
055-authz_membership_holes.sql
057-message_templates_account_unique.sql
058-engine_race_gaps.sql
059-dashboard_overview.sql
060-inbound_unsupported_reason.sql
061-ai_knowledge_docs.sql
062-external_identity_links.sql
063-external_orders.sql
064-sync_audit.sql
065-external_auth_and_upsert_rpc.sql
066-external_order_intelligence.sql
067-enquiry_workflows.sql
068-redeem_invitation_phase3e_tables.sql
069-conversation_ai_state.sql
070-electrody_master_catalog.sql
071-redeem_invitation_ai_state_guard.sql
072-crm_quotes.sql
073-operational_message_drafts.sql
074-draft_and_order_review_guards.sql
075-ai_operating_mode_and_credentials.sql
076-conversation_workspace_integrity.sql
077-procurement_workspace.sql
078-inbound_and_order_integrity.sql
079-electrody_customer_message_handoff.sql
080-crm_workspace_access.sql
081-electrody_resume_ai_after_handoff.sql   (latest)
```

### Phase C — Post-Consolidation Validation

1. **Run 1986 tests** — ensure all pass
2. **Typecheck**: `npx tsc --noEmit` — 0 errors
3. **Lint**: `npm run lint` — 0 errors
4. **Verify owner login** — `faheemabd1404@gmail.com` can sign in
5. **Verify profile loads** — no "Could not load your permissions" error
6. **Verify CRM data accessibility** — contacts, orders, procurement, pipelines

---

## 9. RISKS AND ROLLBACK PLAN

### Risks (If Migrations Applied Incorrectly)

| Risk | Impact | Likelihood | Mitigation |
|------|--------|------------|------------|
| **Schema conflict** — table already exists | Migration fails, halts consolidation | High (if tables already exist) | Use `IF NOT EXISTS` in all migrations (repository already uses this pattern) |
| **RLS policy conflict** — policy already exists | `DROP POLICY IF EXISTS` handles this (repository pattern) | High | Repository uses `DROP POLICY IF EXISTS` pattern consistently |
| **Auth user not found** — UUID missing in target project | `getCurrentAccount()` throws `UnauthorizedError` | Medium | Verify owner UUID exists before applying migrations |
| **Data loss** — DELETE CASCADE from triggers | `handle_new_user` trigger uses `ON DELETE CASCADE` on profiles.user_id → auth.users | Low (if no users deleted) | Test in non-production first; backup before applying |
| **Tenant isolation break** — incorrect RLS policies | Users access data across accounts | Medium | Review all `is_account_member` policies after consolidation |
| **Firebase cross-project mismatch** | External identity links break if project IDs differ | Medium | Verify `zyphravision---1` config is consistent or decouple |

### Rollback Plan

**If consolidation fails at any point:**

1. **Immediate stop** — do not apply further migrations
2. **Database backup** — create Supabase snapshot before any changes
3. **Restore from backup** — `supabase db reset` or point-in-time recovery
4. **Verify integrity** — confirm all original Zyfra Vision 001 data preserved
5. **Diagnose root cause** — compare migration application order, RLS policies, auth user existence
6. **Restart from known-good state** — only re-apply migrations that succeeded

**Critical**: Never apply production changes without explicit owner approval. Always test migration scripts in a throwaway Supabase project first using `supabase ci generate` or local PostgreSQL replay.

---

## 10. STOP AND WAIT FOR APPROVAL

### Required Owner Confirmations Before Proceeding

1. **Zyfra Vision 001 project identification**: 
   - What is the exact Supabase project ID/URL for the original production database?
   - Can you provide dashboard access or migration state snapshot?

2. **Staging project confirmation**:
   - Confirm `rzulpmqjbkwzsbnxlwet` is the correct staging Supabase project
   - Confirm `zyphravision---1` Firebase project status (staging vs production)

3. **Migration state**:
   - Which migrations are currently applied to Zyfra Vision 001?
   - Which migrations are currently applied to `rzulpmqjbkwzsbnxlwet`?
   - Can you provide a migration applied-state snapshot from both dashboards?

4. **Owner authentication**:
   - Confirm owner UUID `1c9f7da4-0720-409d-bd84-1427e8f85f57` exists in Zyfra Vision 001
   - Confirm owner email `faheemabd1404@gmail.com` is accessible in Zyfra Vision 001

5. **Consolidation direction**:
   - Are we migrating staging → production (rzulpmqjbkwzsbnxlwet → Zyfra Vision 001)?
   - Or production → staging (Zyfra Vision 001 → rzulpmqjbkwzsbnxlwet)?
   - Or a selective merge of specific changes?

6. **Approval for SQL execution**:
   - Authorize me to run `supabase migration apply` or direct SQL against either project?
   - Or should all migrations be reviewed and approved before any execution?

### Without owner confirmations on items 1-6 above, I cannot proceed with Phase 2 (migration plan) or Phase 3 (prepare SQL migrations). 

**Please provide the above confirmations, and I will generate the ordered, reviewable SQL migrations and rollback plan as specified in the task.**

---
*This audit is based on local repository inspection only. Direct Supabase project access required for definitive schema comparison and migration state verification.*