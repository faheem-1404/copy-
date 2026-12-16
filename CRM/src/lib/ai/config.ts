import type { SupabaseClient } from '@supabase/supabase-js'
import { decrypt } from '@/lib/whatsapp/encryption'
import { supabaseAdmin } from './admin-client'
import { readAiConfig } from './config-schema'
import type { AiConfig } from './types'

/**
 * Load and decrypt the account's AI config for *use* (draft or
 * auto-reply). Returns `null` when there's no row or the master switch
 * (`is_active`) is off — both mean "AI is not available", which callers
 * treat identically. Throws only if the stored key can't be decrypted
 * (mismatched `ENCRYPTION_KEY`), so that distinct failure surfaces
 * rather than looking like "not configured".
 *
 * Call with the service-role client after resolving the account.
 */
export async function loadAiConfig(
  db: SupabaseClient,
  accountId: string,
  opts: { requireActive?: boolean } = {},
): Promise<AiConfig | null> {
  const { requireActive = true } = opts
  const { data: row, error } = await readAiConfig(db, accountId)
  if (error) throw new Error('Could not load AI configuration.')
  if (!row) return null

  // The Playground passes requireActive:false so an admin can test the
  // agent before flipping the master switch on.
  if (row.operating_mode === 'templates_only' || (requireActive && !row.is_active)) return null
  // Templates-only accounts can have no chat key.
  if (!row.api_key) return null

  // The embeddings key is optional and independent of the chat key —
  // a corrupt/undecryptable one should downgrade to lexical KB, not
  // take down draft/auto-reply, so decrypt failures are swallowed here.
  let embeddingsApiKey: string | null = null
  if (row.embeddings_api_key) {
    try {
      embeddingsApiKey = decrypt(row.embeddings_api_key)
    } catch {
      // Not silent — a rotated/mismatched ENCRYPTION_KEY here means
      // semantic search quietly stops working, so leave a breadcrumb.
      console.error(
        `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY; semantic search is disabled until it is re-entered.`,
      )
      embeddingsApiKey = null
    }
  }

  return {
    provider: row.provider,
    operatingMode: row.operating_mode ?? 'hybrid',
    model: row.model,
    baseUrl: row.base_url,
    apiKey: decrypt(row.api_key),
    systemPrompt: row.system_prompt,
    isActive: row.is_active,
    autoReplyEnabled: row.auto_reply_enabled,
    autoReplyMaxPerConversation: row.auto_reply_max_per_conversation,
    handoffAgentId: row.handoff_agent_id ?? null,
    embeddingsApiKey,
    targetMarginPct:
      typeof row.target_margin_pct === 'number' && Number.isFinite(row.target_margin_pct)
        ? row.target_margin_pct
        : 0.25,
    minMarginPct:
      typeof row.min_margin_pct === 'number' && Number.isFinite(row.min_margin_pct)
        ? row.min_margin_pct
        : 0.20,
    maxMarkupPct:
      typeof row.max_markup_pct === 'number' && Number.isFinite(row.max_markup_pct)
        ? row.max_markup_pct
        : 0.50,
  }
}

/**
 * Load + decrypt just the embeddings key, independent of `is_active`.
 * Used by the knowledge-base ingest routes so the KB gets embedded (and
 * semantic search works) whenever an embeddings key is present, even if
 * the assistant's master switch is currently off.
 *
 * Returns `{ key, corrupt }`: `key` is null when there's no key OR it
 * can't be decrypted; `corrupt` distinguishes those cases so callers can
 * warn ("a key is set but unusable") rather than silently indexing
 * lexical-only and reporting success.
 */
export async function loadEmbeddingsKey(
  accountId: string,
): Promise<{ key: string | null; corrupt: boolean }> {
  const { data, error } = await readAiConfig(supabaseAdmin(), accountId)
  if (error || !data?.embeddings_api_key || data.operating_mode === 'templates_only') return { key: null, corrupt: false }
  try {
    return { key: decrypt(data.embeddings_api_key), corrupt: false }
  } catch {
    console.error(
      `[ai config] embeddings key for account ${accountId} could not be decrypted — check ENCRYPTION_KEY.`,
    )
    return { key: null, corrupt: true }
  }
}
