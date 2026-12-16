import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { decrypt, EncryptionConfigurationError } from '@/lib/whatsapp/encryption'
import { validateAiCredentials } from '@/lib/ai/validate'
import { AiError, type AiProvider } from '@/lib/ai/types'
import { normalizeOpenAiCompatibleBaseUrl } from '@/lib/ai/providers/openai-compatible'
import { canReuseStoredAiKey } from '@/lib/ai/stored-key'
import { AI_SCHEMA_DRIFT, readAiConfig } from '@/lib/ai/config-schema'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { safeConnectionError } from '@/lib/ai/connection-errors'
import { isOperatingMode } from '@/lib/ai/operating-mode'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

/**
 * POST /api/ai/test  (admin+)
 *
 * "Test key" button: validate a candidate provider/model/key against
 * the provider WITHOUT saving. When `api_key` is omitted the stored
 * key is used, so an admin can re-test an existing config (e.g. after
 * changing the model). Returns `{ ok: true }` on success, 400 with the
 * a safe diagnostic on failure. Saved credentials are only read by the server.
 */
export async function POST(request: Request) {
  try {
    const { accountId, userId } = await requireRole('admin')

    const limit = checkRateLimit(`ai-test:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: t('common.invalidRequestBody') }, { status: 400 })
    }

    const mode = body.operating_mode ?? 'hybrid'
    if (!isOperatingMode(mode) || mode === 'templates_only') {
      return NextResponse.json({ error: 'Choose a mode that uses a provider before testing.' }, { status: 400 })
    }
    const provider = body.provider as AiProvider
    if (provider !== 'openai' && provider !== 'anthropic' && provider !== 'openai_compatible' && provider !== 'gemini') {
      return NextResponse.json(
        { error: t('ai.providerInvalid') },
        { status: 400 },
      )
    }
    if (mode === 'gemini_ai' && provider !== 'gemini') {
      return NextResponse.json({ error: 'Gemini AI mode requires Google Gemini.' }, { status: 400 })
    }
    const model = typeof body.model === 'string' ? body.model.trim() : ''
    if (!model) {
      return NextResponse.json({ error: t('ai.modelRequired') }, { status: 400 })
    }
    const baseUrlProvided = 'base_url' in body
    const requestedBaseUrl = typeof body.base_url === 'string' ? body.base_url.trim() : ''
    let existing: Awaited<ReturnType<typeof readAiConfig>>['data'] = null
    let supportsOperatingModes = false

    const rawKey = typeof body.api_key === 'string' ? body.api_key.trim() : ''
    let apiKeyPlain = rawKey
    if (!apiKeyPlain || provider === 'openai_compatible') {
      const { data, error, supportsOperatingModes: supported } = await readAiConfig(supabaseAdmin(), accountId)
      supportsOperatingModes = supported
      if (error) return NextResponse.json(error.code === AI_SCHEMA_DRIFT
        ? { code: 'ai_schema_drift', error: 'AI configuration schema needs administrator review.' }
        : { error: t('ai.loadConfigFailed') }, { status: 503 })
      existing = data
    }
    let baseUrl: string | null = null
    if (provider === 'openai_compatible') {
      const candidate = baseUrlProvided
        ? requestedBaseUrl
        : existing?.provider === 'openai_compatible'
          ? (existing.base_url ?? '').trim()
          : ''
      if (!candidate) return NextResponse.json({ error: t('ai.baseUrlRequired'), code: 'invalid_base_url' }, { status: 400 })
      try {
        normalizeOpenAiCompatibleBaseUrl(candidate)
      } catch (err) {
        return NextResponse.json({ error: err instanceof AiError ? err.message : t('ai.baseUrlInvalid'), code: 'invalid_base_url' }, { status: 400 })
      }
      baseUrl = candidate
    }

    const testsSavedConfig = !rawKey && existing !== null && existing.model === model && existing.operating_mode !== 'templates_only'
    const testedAt = new Date().toISOString()
    let failure: ReturnType<typeof safeConnectionError> | null = null

    if (!apiKeyPlain) {
      if (!existing?.api_key || !canReuseStoredAiKey(existing, provider, baseUrl)) {
        return NextResponse.json(
          { error: t('ai.enterApiKey') },
          { status: 400 },
        )
      }
      try {
        apiKeyPlain = decrypt(existing.api_key)
      } catch (err) {
        if (err instanceof EncryptionConfigurationError) {
          return NextResponse.json({ code: 'encryption_not_configured', error: err.message }, { status: 503 })
        }
        failure = { code: 'key_decrypt_failed', error: t('ai.storedKeyReenter') }
      }
    }

    try {
      if (!failure) await validateAiCredentials({
        provider,
        model,
        apiKey: apiKeyPlain,
        baseUrl,
        systemPrompt: null,
        isActive: true,
        autoReplyEnabled: false,
        autoReplyMaxPerConversation: 3,
        handoffAgentId: null,
        embeddingsApiKey: null,
        targetMarginPct: 0.25,
        minMarginPct: 0.20,
        maxMarkupPct: 0.50,
      })
    } catch (err) {
      failure = safeConnectionError(err)
    }

    if (supportsOperatingModes && testsSavedConfig && existing) {
      const { error } = await supabaseAdmin()
        .from('ai_configs')
        .update({
          last_tested_at: testedAt,
          last_connection_error: failure?.error ?? null,
          ...(failure ? {} : { last_connected_at: testedAt }),
        })
        .match({ account_id: accountId, id: existing.id, updated_at: existing.updated_at })
      if (error) console.error('[ai/test] could not record connection status')
    }

    if (failure) return NextResponse.json({ ...failure, tested_at: testedAt }, { status: 400 })
    return NextResponse.json({ ok: true, tested_at: testedAt })
  } catch (err) {
    return toErrorResponse(err)
  }
}
