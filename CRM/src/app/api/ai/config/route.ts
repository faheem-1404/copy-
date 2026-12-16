import { NextResponse } from 'next/server'
import {
  getCurrentAccount,
  requireRole,
  toErrorResponse,
} from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { encrypt, decrypt, requireEncryptionKey, EncryptionConfigurationError } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { embedTexts } from '@/lib/ai/embeddings'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { normalizeOpenAiCompatibleBaseUrl } from '@/lib/ai/providers/openai-compatible'
import { canReuseStoredAiKey } from '@/lib/ai/stored-key'
import { AI_SCHEMA_DRIFT, readAiConfig } from '@/lib/ai/config-schema'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { AI_PROVIDER_DEFAULT_MODEL } from '@/lib/ai/defaults'
import { isOperatingMode } from '@/lib/ai/operating-mode'
import { safeConnectionError } from '@/lib/ai/connection-errors'
import { storageError } from '@/lib/supabase/storage-error'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

function readFailure(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error && error.code === AI_SCHEMA_DRIFT) {
    return NextResponse.json({ code: 'ai_schema_drift', error: 'AI configuration schema needs administrator review.' }, { status: 503 })
  }
  return storageError('ai/config', error, {
    feature: 'AI configuration',
    migration: '029, 030, 033 and 046',
    objects: ['ai_configs', 'embeddings_api_key', 'handoff_agent_id', 'base_url'],
  })
}

function bad(message: string) {
  return NextResponse.json({ error: message }, { status: 400 })
}

/**
 * GET /api/ai/config
 *
 * Any member may read the config so the inbox/settings can reflect
 * whether AI is set up. The encrypted key is NEVER returned — only a
 * `has_key` flag; the settings form shows a masked placeholder.
 */
export async function GET() {
  try {
    const { accountId } = await getCurrentAccount()
    const supabase = supabaseAdmin()

    const { data, error, supportsOperatingModes } = await readAiConfig(supabase, accountId)
    if (error) return readFailure(error)

    if (!data) return NextResponse.json({ configured: false, operating_mode: 'templates_only', supports_operating_modes: supportsOperatingModes })
    return NextResponse.json({
      configured: true,
      has_key: Boolean(data.api_key),
      has_embeddings_key: Boolean(data.embeddings_api_key),
      supports_operating_modes: supportsOperatingModes,
      operating_mode: data.operating_mode ?? 'hybrid',
      provider: data.provider,
      model: data.model,
      base_url: data.base_url,
      system_prompt: data.system_prompt,
      is_active: data.is_active,
      auto_reply_enabled: data.auto_reply_enabled,
      auto_reply_max_per_conversation: data.auto_reply_max_per_conversation,
      handoff_agent_id: data.handoff_agent_id,
      last_tested_at: data.last_tested_at,
      last_connected_at: data.last_connected_at,
      last_connection_error: data.last_connection_error,
    })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/**
 * POST /api/ai/config  (admin+)
 *
 * Upsert the account's AI config. Validates the key with the provider
 * before persisting (mirrors the WhatsApp config verifying with Meta
 * first), then stores the key AES-256-GCM-encrypted. When `api_key` is
 * omitted the existing stored key is reused (the form sends it only
 * when the user re-enters it).
 */
export async function POST(request: Request) {
  try {
    const { supabase: memberDb, accountId, userId } = await requireRole('admin')
    const supabase = supabaseAdmin()

    const limit = checkRateLimit(`ai-config:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) return bad(t('common.invalidRequestBody'))

    const { data: existing, error: existingError, supportsOperatingModes } = await readAiConfig(supabase, accountId)
    if (existingError) return readFailure(existingError)

    const mode = body.operating_mode ?? existing?.operating_mode ?? 'hybrid'
    if (!isOperatingMode(mode)) return bad('Choose a valid AI operating mode.')
    const usesModel = mode !== 'templates_only'

    // Pausing generation preserves the saved provider and its credentials.
    const provider = (usesModel ? (body.provider ?? existing?.provider) : existing?.provider ?? 'gemini') as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'openai_compatible' && provider !== 'gemini') {
      return bad(t('ai.providerInvalid'))
    }
    if (mode === 'gemini_ai' && provider !== 'gemini') return bad('Gemini AI mode requires Google Gemini.')
    const model = usesModel
      ? (typeof body.model === 'string' ? body.model.trim() : existing?.model ?? '')
      : existing?.model ?? AI_PROVIDER_DEFAULT_MODEL.gemini
    if (!supportsOperatingModes && (mode !== 'hybrid' || provider === 'gemini')) {
      return NextResponse.json({ code: 'ai_schema_upgrade_required', error: 'Gemini and AI operating modes require database migration 075.' }, { status: 503 })
    }
    if (!model) return bad(t('ai.modelRequired'))

    const baseUrlProvided = 'base_url' in body
    const requestedBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : ''

    const systemPrompt = 'system_prompt' in body
      ? (typeof body.system_prompt === 'string' ? body.system_prompt.trim() || null : null)
      : existing?.system_prompt ?? null
    const isActive = usesModel && (body.is_active ?? existing?.is_active) === true
    const autoReplyEnabled = isActive && (body.auto_reply_enabled ?? existing?.auto_reply_enabled) === true

    let maxPer = Number(body.auto_reply_max_per_conversation ?? existing?.auto_reply_max_per_conversation)
    if (!Number.isFinite(maxPer)) maxPer = 3
    maxPer = Math.min(20, Math.max(1, Math.floor(maxPer)))

    // Handoff routing target for auto-reply. A non-empty string must be a
    // member of this account (else the conversation would be assigned to a
    // stranger); an empty string / null means "leave unassigned" (the
    // shared queue). Absent → left unchanged on update below.
    const rawHandoff =
      typeof body.handoff_agent_id === 'string' ? body.handoff_agent_id.trim() : ''
    const handoffProvided = 'handoff_agent_id' in body
    let handoffAgentId: string | null = null
    if (handoffProvided && body.handoff_agent_id !== null && typeof body.handoff_agent_id !== 'string') {
      return bad(t('ai.handoffNotMember'))
    }
    if (rawHandoff) {
      const { data: member } = await memberDb
        .from('profiles')
        .select('user_id')
        .eq('account_id', accountId)
        .eq('user_id', rawHandoff)
        .maybeSingle()
      if (!member) return bad(t('ai.handoffNotMember'))
      handoffAgentId = rawHandoff
    }

    if ('api_key' in body && typeof body.api_key !== 'string') return bad(t('ai.apiKeyRequired'))
    if ('embeddings_api_key' in body && body.embeddings_api_key !== null && typeof body.embeddings_api_key !== 'string') {
      return bad(t('common.invalidRequestBody'))
    }
    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''

    // Embeddings key (optional, for semantic KB search): a non-empty
    // string sets/replaces it; an explicit null clears it; absent leaves
    // it unchanged. The form only sends it when the admin edits it.
    const rawEmbeddingsKey =
      typeof body.embeddings_api_key === 'string'
        ? body.embeddings_api_key.trim()
        : ''
    const clearEmbeddingsKey = body.embeddings_api_key === null

    if (!usesModel && (rawKey || rawEmbeddingsKey)) return bad('Choose an AI mode before adding a provider key.')

    if (usesModel && (rawKey || rawEmbeddingsKey || existing?.api_key)) requireEncryptionKey()

    let apiKeyPlain = ''
    let baseUrl: string | null = usesModel ? null : existing?.base_url ?? null
    if (provider === 'openai_compatible' && usesModel) {
      const candidate = baseUrlProvided
        ? requestedBaseUrl
        : existing?.provider === 'openai_compatible'
          ? (existing.base_url ?? '').trim()
          : ''
      if (!candidate) return bad(t('ai.baseUrlRequired'))
      try {
        normalizeOpenAiCompatibleBaseUrl(candidate)
      } catch (err) {
        return bad(err instanceof AiError ? err.message : t('ai.baseUrlInvalid'))
      }
      baseUrl = candidate
    }
    if (usesModel && rawKey) {
      apiKeyPlain = rawKey
    } else if (usesModel && existing?.api_key && canReuseStoredAiKey(existing, provider, baseUrl)) {
      try {
        apiKeyPlain = decrypt(existing.api_key)
      } catch {
        return NextResponse.json({ code: 'key_decrypt_failed', error: t('ai.storedKeyReenter') }, { status: 400 })
      }
    } else if (usesModel) {
      return bad(t('ai.apiKeyRequired'))
    }

    // Only spend a provider round-trip when the credentials that affect
    // reachability actually changed. A save that just flips a toggle or
    // edits the system prompt on an existing, already-validated config
    // skips the call — no wasted token/latency on the account's key.
    const credentialsChanged =
      !existing ||
      rawKey !== '' ||
      provider !== existing.provider ||
      model !== existing.model ||
      baseUrl !== (existing.base_url ?? null)

    const validated = usesModel && (credentialsChanged || existing?.operating_mode === 'templates_only')
    if (validated) {
      try {
        await validateAiCredentials({
          provider,
          model,
          apiKey: apiKeyPlain,
          baseUrl,
          systemPrompt,
          isActive,
          autoReplyEnabled,
          autoReplyMaxPerConversation: maxPer,
          handoffAgentId: null,
          embeddingsApiKey: null,
          targetMarginPct: 0.25,
          minMarginPct: 0.20,
          maxMarkupPct: 0.50,
        })
      } catch (err) {
        return NextResponse.json(safeConnectionError(err), { status: 400 })
      }
    }

    // Validate a new embeddings key before storing (a cheap 1-input
    // embed), same "verify before save" discipline as the chat key.
    if (rawEmbeddingsKey) {
      try {
        const vectors = await embedTexts(rawEmbeddingsKey, ['ping'])
        if (!vectors.length) throw new AiError('Unrecognized embeddings key', { code: 'invalid_key' })
      } catch (err) {
        const failure = safeConnectionError(err)
        return NextResponse.json({ ...failure, error: t('ai.embeddingsKeyError', { message: failure.error }) }, { status: 400 })
      }
    }

    const encryptedKey = rawKey ? encrypt(rawKey) : null
    const shared: Record<string, unknown> = {
      provider,
      model,
      base_url: baseUrl,
      system_prompt: systemPrompt,
      is_active: isActive,
      auto_reply_enabled: autoReplyEnabled,
      auto_reply_max_per_conversation: maxPer,
    }
    if (handoffProvided) shared.handoff_agent_id = handoffAgentId
    if (supportsOperatingModes) {
      shared.operating_mode = mode
      if (validated) {
        const testedAt = new Date().toISOString()
        shared.last_tested_at = testedAt
        shared.last_connected_at = testedAt
        shared.last_connection_error = null
      }
    }
    if (rawEmbeddingsKey) {
      shared.embeddings_api_key = encrypt(rawEmbeddingsKey)
    } else if (clearEmbeddingsKey) {
      shared.embeddings_api_key = null
    }

    if (existing) {
      const patch = encryptedKey ? { ...shared, api_key: encryptedKey } : shared
      const { data: updated, error: upErr } = await supabase
        .from('ai_configs')
        .update(patch)
        .match({ account_id: accountId, id: existing.id, updated_at: existing.updated_at })
        .select('id')
        .maybeSingle()
      if (upErr) {
        console.error('[ai/config POST] update failed')
        return NextResponse.json(
          { error: t('ai.saveConfigFailed') },
          { status: 500 },
        )
      }
      if (!updated) return NextResponse.json({ error: 'AI settings changed. Reload and try again.' }, { status: 409 })
    } else {
      const { error: insErr } = await supabase.from('ai_configs').insert({
        account_id: accountId,
        created_by: userId,
        api_key: encryptedKey,
        ...shared,
      })
      if (insErr?.code === '23505') {
        return NextResponse.json({ error: 'AI settings changed. Reload and try again.' }, { status: 409 })
      }
      if (insErr) {
        console.error('[ai/config POST] insert failed')
        return NextResponse.json(
          { error: t('ai.saveConfigFailed') },
          { status: 500 },
        )
      }
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    if (err instanceof EncryptionConfigurationError) {
      return NextResponse.json({ code: 'encryption_not_configured', error: err.message }, { status: 503 })
    }
    return toErrorResponse(err)
  }
}

/**
 * DELETE /api/ai/config  (admin+)
 *
 * Removes the account's AI config (turns everything off and forgets the
 * key). Also used to recover from a corrupted encrypted key.
 */
export async function DELETE() {
  try {
    const { accountId } = await requireRole('admin')
    const supabase = supabaseAdmin()
    const { error } = await supabase
      .from('ai_configs')
      .delete()
      .eq('account_id', accountId)
    if (error) {
      console.error('[ai/config DELETE] delete failed')
      return NextResponse.json(
        { error: t('ai.deleteConfigFailed') },
        { status: 500 },
      )
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return toErrorResponse(err)
  }
}
