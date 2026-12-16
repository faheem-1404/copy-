import { AiError, type ProviderResult } from '../types'
import type { ProviderStepResult, ProviderToolMessage, ToolCallInvocation } from '../tools/types'
import { MAX_OUTPUT_TOKENS } from '../defaults'
import {
  mergeConsecutive,
  normalizeUsage,
  providerHttpError,
  toNetworkError,
  type ProviderArgs,
  type ProviderToolArgs,
} from './shared'
import { getT } from '@/lib/i18n/translate'

const t = getT('LibErrors')

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions'

interface OpenAiResponse {
  choices?: {
    message?: {
      content?: string | null
      tool_calls?: Array<{
        id?: string
        type?: string
        function?: { name?: string; arguments?: string | Record<string, unknown> }
      }>
    }
  }[]
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    total_tokens?: number
  }
}

export function formatOpenAiToolMessages(
  systemPrompt: string,
  messages: ProviderToolMessage[],
): unknown[] {
  const out: unknown[] = [{ role: 'system', content: systemPrompt }]
  for (const m of messages) {
    if (m.role === 'user' || m.role === 'assistant') {
      out.push({ role: m.role, content: m.content })
    } else if (m.role === 'assistant_tool_calls') {
      out.push({
        role: 'assistant',
        content: m.content ?? null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: tc.argumentsJson },
        })),
      })
    } else if (m.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId,
        content: m.content,
      })
    }
  }
  return out
}

export function parseOpenAiStepResponse(
  providerName: string,
  data: OpenAiResponse | null,
): ProviderStepResult {
  const msg = data?.choices?.[0]?.message
  const rawToolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : []
  const toolCalls: ToolCallInvocation[] = rawToolCalls
    .filter((tc) => tc?.function?.name)
    .map((tc, idx) => ({
      id: String(tc.id || `call_${idx + 1}`),
      name: String(tc.function!.name),
      argumentsJson:
        typeof tc.function!.arguments === 'string'
          ? tc.function!.arguments
          : JSON.stringify(tc.function!.arguments ?? {}),
    }))

  const text = typeof msg?.content === 'string' && msg.content.trim() ? msg.content : null
  if (!text && toolCalls.length === 0) {
    throw new AiError(t('ai.emptyResponse', { provider: providerName }), {
      code: 'empty_response',
    })
  }

  return {
    text,
    toolCalls,
    usage: normalizeUsage({
      prompt: data?.usage?.prompt_tokens,
      completion: data?.usage?.completion_tokens,
      total: data?.usage?.total_tokens,
    }),
  }
}

/**
 * Call OpenAI's Chat Completions endpoint with the caller's own key.
 * Returns the raw assistant text + token usage (handoff parsing happens
 * in `generateReply`).
 */
export async function generateOpenAi(args: ProviderArgs): Promise<ProviderResult> {
  const { apiKey, model, systemPrompt, messages, timeoutMs } = args

  let res: Response
  try {
    res = await fetch(OPENAI_URL, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...mergeConsecutive(messages),
        ],
        max_completion_tokens: MAX_OUTPUT_TOKENS,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError('OpenAI', res)
  }

  const data = (await res.json().catch(() => null)) as OpenAiResponse | null
  const text = data?.choices?.[0]?.message?.content
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new AiError(t('ai.emptyResponse', { provider: 'OpenAI' }), {
      code: 'empty_response',
    })
  }
  const usage = normalizeUsage({
    prompt: data?.usage?.prompt_tokens,
    completion: data?.usage?.completion_tokens,
    total: data?.usage?.total_tokens,
  })
  return { text, usage }
}

export async function stepOpenAiWithTools(
  args: ProviderToolArgs,
): Promise<ProviderStepResult> {
  const { apiKey, model, systemPrompt, messages, tools, timeoutMs } = args

  let res: Response
  try {
    res = await fetch(OPENAI_URL, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: formatOpenAiToolMessages(systemPrompt, messages),
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        ...(tools.length > 0
          ? {
              tools: tools.map((tool) => ({
                type: 'function',
                function: {
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.parameters,
                },
              })),
              tool_choice: 'auto',
            }
          : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (err) {
    throw toNetworkError(err)
  }

  if (!res.ok) {
    throw await providerHttpError('OpenAI', res)
  }

  const data = (await res.json().catch(() => null)) as OpenAiResponse | null
  return parseOpenAiStepResponse('OpenAI', data)
}
