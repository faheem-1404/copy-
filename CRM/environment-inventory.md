# ELECTRODY 2.0 — Environment Inventory

## Project Inventory

| Project | Project ID | Provider | Environment | Isolation | Secret manager | Rotation | Validation |
|---|---|---|---|---|---|---|---|
| CRM | rzulpmqjbkwzsbnxlwet | Supabase | UNKNOWN / NOT CONFIRMED AS STAGING | Not verified | Supabase project/deployment secrets | NOT CONFIRMED | NOT VERIFIED |
| Core / Firebase | zyphravision---1 | Firebase/GCP | UNKNOWN / NOT CONFIRMED AS STAGING | Not verified | Google Cloud Secret Manager | NOT CONFIRMED | NOT VERIFIED |

**Note:** Neither project has been positively established as staging. Do not connect, migrate, import, or write until the environment has been positively established.

## Variable Inventory — CRM

| Variable | App | Public/server-only | Feature | Configured | Validated | Environment | Secret manager | Missing/action |
|---|---|---|---|---|---|---|---|---|
| NEXT_PUBLIC_SUPABASE_URL | CRM | Public | Supabase connection | No (placeholder) | No | UNKNOWN | Supabase project | Set required values |
| NEXT_PUBLIC_SUPABASE_ANON_KEY | CRM | Public | Supabase connection | No (placeholder) | No | UNKNOWN | Supabase project | Set required values |
| SUPABASE_SERVICE_ROLE_KEY | CRM | Server-only | Server-side Supabase access | No (placeholder) | No | UNKNOWN | Supabase project | Set required values |
| META_APP_SECRET | CRM | Server-only | WhatsApp webhook verification | No (placeholder) | No | UNKNOWN | Supabase project/deployment secrets | Set required values |
| ELECTRODY_API_BASE | CRM | Server-only | Core API base URL | No | No | UNKNOWN | — | Set Core API base URL |
| ELECTRODY_CATALOG_API_SECRET | CRM | Server-only | Core catalog API auth | No | No | UNKNOWN | — | Set catalog API secret |
| FIREBASE_PROJECT_ID | Core | Server-only | Firebase project identification | Yes | Yes | zyphravision---1 | Google Cloud Secret Manager | Verify |
| FIREBASE_SERVICE_ACCOUNT_JSON | Core | Server-only | Firebase Admin SDK | No (exposed in past) | No | UNKNOWN | — | Rotate/replace |
| FIREBASE_WEB_API_KEY | Core | Public | Firebase web auth | Yes | Yes | zyphravision---1 | — | Verify |
| GEMINI_API_KEY | CRM | Server-only | Gemini AI orchestration | Varies by account | Varies | UNKNOWN | — | Per-account config |
| CRM_CATALOG_API_SECRET | CRM | Server-only | CRM-to-Core catalog API | No | No | UNKNOWN | — | Set for order creation |
| WACRM_BASE_URL | CRM | Server-only | WACRM API base | No | No | UNKNOWN | — | Set if needed |
| WACRM_API_KEY | CRM | Server-only | WACRM API auth | No | No | UNKNOWN | — | Set if needed |
| WACRM_ACCOUNT_ID | CRM | Server-only | WACRM account identification | No | No | UNKNOWN | — | Set if needed |
| WACRM_SYNC_WEBHOOK_SECRET | CRM | Server-only | Sync webhook auth | No | No | UNKNOWN | — | Set if needed |
| ELEVENLABS_TOOL_SECRET | CRM | Server-only | ElevenLabs tool auth | No | No | UNKNOWN | — | Set if voice enabled |

## Variable Inventory — Core

| Variable | App | Public/server-only | Feature | Configured | Validated | Environment | Secret manager | Missing/action |
|---|---|---|---|---|---|---|---|---|
| FIREBASE_PROJECT_ID | Core | Server-only | Firebase project ID | Yes | Yes | zyphravision---1 | Google Cloud Secret Manager | Verify |
| FIREBASE_SERVICE_ACCOUNT_JSON | Core | Server-only | Firebase Admin SDK | Compromised in chat | No | UNKNOWN | — | Rotate/replace immediately |
| FIREBASE_WEB_API_KEY | Core | Public | Firebase web auth | Yes | Yes | zyphravision---1 | — | Verify |
| GEMINI_API_KEY | Core | Server-only | Gemini AI requests | Varies by deployment | Varies | UNKNOWN | — | Per-deployment config |
| CRM_CATALOG_API_SECRET | Core | Server-only | CRM-to-Core API auth | No | No | UNKNOWN | — | Set for order creation |
| WACRM_BASE_URL | Core | Server-only | WACRM API base | No | No | UNKNOWN | — | Set if needed |
| WACRM_API_KEY | Core | Server-only | WACRM API auth | No | No | UNKNOWN | — | Set if needed |
| WACRM_ACCOUNT_ID | Core | Server-only | WACRM account identification | No | No | UNKNOWN | — | Set if needed |
| WACRM_SYNC_WEBHOOK_SECRET | Core | Server-only | Sync webhook secret | No | No | UNKNOWN | — | Set if needed |
| ELEVENLABS_TOOL_SECRET | Core | Server-only | ElevenLabs tool secret | No | No | UNKNOWN | — | Set if voice enabled |

## Staging Verification Matrix

**Status: NOT SET UP — dedicated staging projects not confirmed**

- CRM → Core catalog API: NOT VERIFIED (no staging projects established)
- Authenticated API failure cases: NOT TESTED
- Gemini request and tool execution: LOCAL UNIT TESTS ONLY
- WhatsApp webhook verification: NOT TESTED (no staging webhook credentials)
- Database persistence: LOCAL TESTS ONLY
- BOM creation and updates: LOCAL TESTS ONLY
- Quote generation and confirmation: LOCAL TESTS ONLY
- Order creation using safe test fixture: NOT IMPLEMENTED (no staging Core endpoint)
- Order synchronization: NOT TESTED (sync works Firebase→CRM external_orders only)
- Cancellation using safe test order: NOT IMPLEMENTED
- Procurement using simulated vendor responses: NOT IMPLEMENTED
- Notifications: NOT CONFIGURED
- Account isolation: CODE REVIEW REQUIRED

## Security Assessment

**Exposed credentials (require rotation/rotation steps):**
1. Firebase service-account JSON with private key — previously pasted into chat. TREAT AS COMPROMISED. Requires revocation and replacement with least-privilege staging service account.
2. Meta/App secret — previously exposed. Requires rotation and permissions review.
3. Password-like value — previously exposed. Change if real or reused.

**RLS Policies:** Inspect Supabase RLS policies for conversation_ai_state, crm_quotes, external_orders, external_identity_links. All use `is_account_member(account_id)` — account-level isolation is enforced.

**Secret exposure risk:** Do not print, log, or commit any detected secret values. Report only location and secret type.

## Infrastructure Report

**Project inventory:** Both projects (CRM Supabase, Core Firebase) are UNKNOWN / NOT CONFIRMED AS STAGING. Do not assume staging status.

**Required actions:**
1. Do not use the exposed Firebase JSON as an active credential.
2. Require the exposed Firebase key to be revoked/deleted and replaced with a least-privilege staging service account.
3. Require exposed Meta credentials to be revoked/rotated and permissions reviewed.
4. Require the password-like value to be changed if it is a real or reused password.
5. Review access/audit logs for suspicious use if authorized access exists.
6. Do not mark a variable configured merely because a local `.env` file contains a name or placeholder.
7. Configure replacements only through the approved provider/deployment secret manager.
8. Do not request replacement secret values in chat.

**Do not:** Deploy to production, create real customer orders, trigger real payments, send live WhatsApp messages, cancel real orders, or import/overwrite production catalog data.

---
*Inventory generated from code inspection. Verify provider-side resources before marking any field as "configured" or "validated."*