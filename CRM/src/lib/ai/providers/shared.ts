import { AiError, type AiUsage, type ChatMessage } from '../types'
import type { ProviderToolMessage, ToolDefinition } from '../tools/types'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

// ============================================================
// Bits shared by the OpenAI + Anthropic adapters.
// ============================================================

export interface ProviderArgs {
  apiKey: string
  model: string
  systemPrompt: string
  messages: ChatMessage[]
  timeoutMs: number
  /** Custom OpenAI-compatible base URL; omitted for native providers. */
  baseUrl?: string | null
}

export interface ProviderToolArgs {
  apiKey: string
  model: string
  systemPrompt: string
  messages: ProviderToolMessage[]
  tools: ToolDefinition[]
  timeoutMs: number
  baseUrl?: string | null
}

/**
 * Coerce a provider's usage block into our normalized `AiUsage`, tolerant
 * of missing/partial fields (providers differ and older API versions may
 * omit counts). Returns null when there's nothing usable, so logging can
 * distinguish "no usage reported" from "zero tokens". `total` falls back
 * to prompt + completion when the provider doesn't send it (Anthropic).
 */
export function normalizeUsage(raw: {
  prompt?: unknown
  completion?: unknown
  total?: unknown
}): AiUsage | null {
  const num = (v: unknown): number =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0
  const promptTokens = num(raw.prompt)
  const completionTokens = num(raw.completion)
  const total = num(raw.total)
  const totalTokens = total > 0 ? total : promptTokens + completionTokens
  if (promptTokens === 0 && completionTokens === 0 && totalTokens === 0) {
    return null
  }
  return { promptTokens, completionTokens, totalTokens }
}

/** Map a fetch rejection (timeout / DNS / offline) to a typed AiError. */
export function toNetworkError(err: unknown): AiError {
  if (err instanceof DOMException && err.name === 'TimeoutError') {
    return new AiError(t('ai.timeout'), {
      code: 'timeout',
      status: 504,
    })
  }
  return new AiError(t('ai.unreachable'), {
    code: 'network_error',
    status: 502,
    retryable: true,
  })
}

// Provider error bodies can echo credentials and request content.
export async function providerHttpError(
  provider: string,
  res: Response,
): Promise<AiError> {
  await res.body?.cancel().catch(() => undefined)
  const { status } = res
  const code =
    status === 401 || status === 403
      ? 'invalid_key'
      : status === 429
        ? 'rate_limited'
        : 'provider_error'
  const base =
    code === 'invalid_key'
      ? t('ai.invalidKey', { provider })
      : code === 'rate_limited'
        ? t('ai.rateLimited', { provider })
        : t('ai.apiError', { provider, status: String(status) })

  return new AiError(base, {
    code,
    // Surface an auth failure as 401 so the settings "Test key" button
    // can show "invalid key"; everything else is an upstream 502.
    status: code === 'invalid_key' ? 401 : 502,
    retryable: status === 429 || status >= 500,
  })
}

/**
 * Bounded exponential backoff retry for transient provider failures
 * (HTTP 429, HTTP 5xx, and transient network errors). Never retries
 * 4xx auth/validation errors or request timeouts.
 */
export async function withProviderRetry<T>(
  fn: () => Promise<T>,
  opts: { maxRetries?: number; baseDelayMs?: number } = {},
): Promise<T> {
  const maxRetries = opts.maxRetries ?? 2
  const baseDelayMs = opts.baseDelayMs ?? 150
  let attempt = 0
  while (true) {
    try {
      return await fn()
    } catch (err) {
      const canRetry = err instanceof AiError && err.retryable && attempt < maxRetries
      if (!canRetry) throw err
      const delayMs = baseDelayMs * Math.pow(2, attempt)
      attempt++
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}

/**
 * Collapse consecutive same-role turns into one (joined with blank
 * lines). Anthropic requires strictly alternating roles; merging is
 * also harmless for OpenAI and keeps the transcript compact.
 */
export function mergeConsecutive(messages: ChatMessage[]): ChatMessage[] {
  const out: ChatMessage[] = []
  for (const m of messages) {
    const last = out[out.length - 1]
    if (last && last.role === m.role) {
      last.content = `${last.content}\n\n${m.content}`
    } else {
      out.push({ role: m.role, content: m.content })
    }
  }
  return out
}
