import { AiError } from '../types'
import type { ProviderResult } from '../types'
import type { ProviderStepResult, ProviderToolMessage, ToolCallInvocation } from '../tools/types'
import type { ProviderArgs, ProviderToolArgs } from './shared'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import { mergeConsecutive, normalizeUsage, toNetworkError } from './shared'

const GEMINI_GENERATE_URL = 'https://generativelanguage.googleapis.com/v1beta/models'

interface GeminiPart extends Record<string, unknown> {
  text?: string
  thought?: boolean
  functionCall?: { id?: string; name?: string; args?: unknown }
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] } }>
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
}

export function formatGeminiContents(messages: ProviderToolMessage[]) {
  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = []
  const providerCallIds = new Set<string>()
  for (const message of messages) {
    if (message.role === 'user' || message.role === 'assistant') {
      const role = message.role === 'assistant' ? 'model' : 'user'
      const previous = contents.at(-1)
      if (previous?.role === role && previous.parts.length === 1 && typeof previous.parts[0].text === 'string') {
        previous.parts[0].text = `${previous.parts[0].text}\n${message.content}`
      } else {
        contents.push({ role, parts: [{ text: message.content }] })
      }
    } else if (message.role === 'assistant_tool_calls') {
      // Replay the original parts so Gemini receives opaque thought signatures
      // in the same positions, including on parallel function calls.
      const parts = message.geminiParts as GeminiPart[] | undefined
      if (parts) {
        for (const part of parts) {
          if (part.functionCall?.id) providerCallIds.add(part.functionCall.id)
        }
        contents.push({ role: 'model', parts })
      }
    } else if (message.role === 'tool') {
      let response: unknown
      try { response = JSON.parse(message.content) } catch { response = { result: message.content } }
      const previous = contents.at(-1)
      const part = { functionResponse: {
        name: message.name,
        response,
        ...(providerCallIds.has(message.toolCallId) ? { id: message.toolCallId } : {}),
      } }
      if (previous?.role === 'user') previous.parts.push(part)
      else contents.push({ role: 'user', parts: [part] })
    }
  }
  return contents
}

function parseGeminiResponse(data: GeminiResponse | null): ProviderStepResult {
  const parts = data?.candidates?.[0]?.content?.parts ?? []
  const text = parts.flatMap((part) => !part.thought && typeof part.text === 'string' ? [part.text] : []).join('').trim() || null
  const toolCalls: ToolCallInvocation[] = parts.flatMap((part, index) => {
    const call = part.functionCall
    if (!call?.name) return []
    return [{ id: call.id || `gemini_call_${index + 1}`, name: call.name, argumentsJson: JSON.stringify(call.args ?? {}) }]
  })
  if (!text && toolCalls.length === 0) throw new AiError('Gemini returned an empty response', { code: 'empty_response' })
  return {
    text,
    toolCalls,
    geminiParts: parts,
    usage: normalizeUsage({
      prompt: data?.usageMetadata?.promptTokenCount,
      completion: data?.usageMetadata?.candidatesTokenCount,
      total: data?.usageMetadata?.totalTokenCount,
    }),
  }
}

async function geminiHttpError(response: Response): Promise<AiError> {
  const body = await response.json().catch(() => null) as {
    error?: { details?: Array<{ reason?: string }> }
  } | null
  const details = body?.error?.details
  const invalidKey = Array.isArray(details) && details.some((detail) =>
    detail?.reason === 'API_KEY_INVALID' || detail?.reason === 'API_KEY_EXPIRED')
  const { status } = response
  const code = invalidKey || status === 401 ? 'invalid_key'
    : status === 403 ? 'permission_denied'
    : status === 404 ? 'unsupported_model'
    : status === 429 ? 'rate_limited'
    : status >= 500 ? 'provider_unavailable'
    : 'provider_error'
  return new AiError('Gemini generation failed.', {
    code,
    status: code === 'invalid_key' ? 401 : 502,
    retryable: status === 429 || status >= 500,
  })
}

export async function stepGeminiWithTools(args: ProviderToolArgs): Promise<ProviderStepResult> {
  const url = `${GEMINI_GENERATE_URL}/${encodeURIComponent(args.model.replace(/^models\//, ''))}:generateContent`
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': args.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: args.systemPrompt }] },
        contents: formatGeminiContents(args.messages),
        generationConfig: { maxOutputTokens: MAX_OUTPUT_TOKENS },
        ...(args.tools.length ? { tools: [{ functionDeclarations: args.tools.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) }] } : {}),
      }),
      signal: AbortSignal.timeout(args.timeoutMs),
    })
  } catch (error) {
    throw toNetworkError(error)
  }
  if (!response.ok) throw await geminiHttpError(response)
  return parseGeminiResponse(await response.json().catch(() => null) as GeminiResponse | null)
}

export async function generateGemini(args: ProviderArgs): Promise<ProviderResult> {
  const step = await stepGeminiWithTools({
    ...args,
    messages: mergeConsecutive(args.messages).map((message) => ({ role: message.role, content: message.content })),
    tools: [],
  })
  if (step.toolCalls.length) throw new AiError('Gemini requested tools in a text-only call', { code: 'unexpected_tool_call' })
  return { text: step.text ?? '', usage: step.usage }
}

/** Gemini embeddings endpoint */
const GEMINI_EMBEDDINGS_MODEL = 'models/gemini-embedding-001'

/**
 * Embed a list of strings using Gemini embeddings.
 * Falls back gracefully if the API key is invalid or the request fails.
 * Used when no OpenAI embeddings key is configured (no separate OpenAI key required!).
 */
export async function embedGeminiTexts(
  apiKey: string,
  inputs: string[],
): Promise<number[][]> {
  const timeoutMs = 60000 // embeddings can take longer
  const out: number[][] = []

  for (let start = 0; start < inputs.length; start += 96) {
    const batch = inputs.slice(start, start + 96)

    let res: Response
    try {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/${GEMINI_EMBEDDINGS_MODEL}:batchEmbedContents`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: GEMINI_EMBEDDINGS_MODEL,
            content: { parts: [{ text }] },
            outputDimensionality: 1536,
          })),
        }),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw toNetworkError(err)
    }

    if (!res.ok) throw await geminiHttpError(res)

    const data = (await res.json()) as { embeddings?: { values: number[] }[] }
    if (!data?.embeddings || data.embeddings.length !== batch.length) {
      throw new AiError('Gemini embeddings malformed response', {
        code: 'gemini_embeddings_malformed',
        status: 502,
      })
    }

    for (const r of data.embeddings) {
      if (!Array.isArray(r.values) || r.values.length !== 1536 || !r.values.every(Number.isFinite)) {
        throw new AiError('Gemini embeddings missing vector', {
          code: 'gemini_embeddings_missing_vector',
          status: 502,
        })
      }
      out.push(r.values)
    }
  }

  return out
}
