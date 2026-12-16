import {
  AiError,
  type AiConfig,
  type AiUsage,
  type ChatMessage,
  type GenerateResult,
} from './types'
import type {
  ProviderStepResult,
  ProviderToolMessage,
  ToolDefinition,
  ToolExecutor,
} from './tools/types'
import { HANDOFF_SENTINEL, aiRequestTimeoutMs } from './defaults'
import { generateOpenAi, stepOpenAiWithTools } from './providers/openai'
import {
  generateOpenAiCompatible,
  stepOpenAiCompatibleWithTools,
} from './providers/openai-compatible'
import { generateAnthropic, stepAnthropicWithTools } from './providers/anthropic'
import { generateGemini, stepGeminiWithTools } from './providers/gemini-provider'
import { withProviderRetry, type ProviderToolArgs } from './providers/shared'

export const MAX_TOOL_ROUNDS = 4

export interface GenerateArgs {
  config: AiConfig
  /** Fully-built system prompt (see `buildSystemPrompt`). */
  systemPrompt: string
  /** Recent conversation turns, oldest first. */
  messages: ChatMessage[]
}

/**
 * Generate the next reply from the account's configured provider.
 * Dispatches to the right adapter, then parses the handoff sentinel out
 * of the raw text. Throws `AiError` on any provider/network failure.
 */
export async function generateReply(args: GenerateArgs): Promise<GenerateResult> {
  const { config, systemPrompt, messages } = args
  const timeoutMs = aiRequestTimeoutMs()
  const providerArgs = {
    apiKey: config.apiKey,
    model: config.model,
    systemPrompt,
    messages,
    timeoutMs,
    baseUrl: config.baseUrl,
  }

  let result: { text: string; usage: AiUsage | null }
  switch (config.provider) {
    case 'openai':
      result = await generateOpenAi(providerArgs)
      break
    case 'openai_compatible':
      result = await generateOpenAiCompatible(providerArgs)
      break
    case 'anthropic':
      result = await generateAnthropic(providerArgs)
      break
    case 'gemini':
      result = await generateGemini(providerArgs)
      break
    default:
      throw new AiError(`Unsupported AI provider: ${config.provider}`, {
        code: 'unsupported_provider',
        status: 400,
      })
  }

  return parseGeneration(result.text, result.usage)
}

/**
 * Split the raw model output into `{ text, handoff, usage }`. The
 * sentinel can appear alone or trailing a partial reply; either way we
 * treat the turn as a handoff and strip the marker from any remaining
 * text. `usage` is passed straight through (null when the provider
 * didn't report it).
 */
export function parseGeneration(
  raw: string,
  usage: AiUsage | null = null,
): GenerateResult {
  const handoff = raw.includes(HANDOFF_SENTINEL)
  const text = raw.split(HANDOFF_SENTINEL).join('').trim()
  return { text, handoff, usage }
}

export interface GenerateWithToolsArgs extends GenerateArgs {
  tools: ToolDefinition[]
  executeTool: ToolExecutor
  maxRounds?: number
  timeoutMs?: number
  retryOptions?: { maxRetries?: number; baseDelayMs?: number }
}

export interface ExecutedToolTrace {
  name: string
  args: Record<string, unknown>
  ok: boolean
  result?: Record<string, unknown>
  error?: string
}

export interface GenerateWithToolsResult extends GenerateResult {
  toolTraces: ExecutedToolTrace[]
  rounds: number
}

function addUsage(acc: AiUsage | null, next: AiUsage | null): AiUsage | null {
  if (!next) return acc
  if (!acc) return { ...next }
  return {
    promptTokens: acc.promptTokens + next.promptTokens,
    completionTokens: acc.completionTokens + next.completionTokens,
    totalTokens: acc.totalTokens + next.totalTokens,
  }
}

export function validateToolArguments(
  schema: ToolDefinition['parameters'],
  rawJson: string,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  let parsed: unknown
  try {
    parsed = rawJson.trim() ? JSON.parse(rawJson) : {}
  } catch {
    return { ok: false, error: 'Malformed JSON arguments' }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Tool arguments must be a JSON object' }
  }

  const obj = parsed as Record<string, unknown>
  for (const req of schema.required ?? []) {
    if (obj[req] === undefined || obj[req] === null || obj[req] === '') {
      return { ok: false, error: `Missing required argument: ${req}` }
    }
  }

  for (const [key, value] of Object.entries(obj)) {
    const prop = schema.properties[key]
    if (!prop) {
      if (schema.additionalProperties === false) {
        return { ok: false, error: `Unexpected argument: ${key}` }
      }
      continue
    }
    if (value === undefined || value === null) continue
    if (prop.type === 'string' && typeof value !== 'string') {
      return { ok: false, error: `Argument "${key}" must be a string` }
    }
    if (prop.type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
      return { ok: false, error: `Argument "${key}" must be a finite number` }
    }
    if (prop.type === 'integer' && (typeof value !== 'number' || !Number.isInteger(value))) {
      return { ok: false, error: `Argument "${key}" must be an integer` }
    }
    if (prop.type === 'boolean' && typeof value !== 'boolean') {
      return { ok: false, error: `Argument "${key}" must be a boolean` }
    }
    if (prop.type === 'array' && !Array.isArray(value)) {
      return { ok: false, error: `Argument "${key}" must be an array` }
    }
    if (prop.type === 'object' && (typeof value !== 'object' || Array.isArray(value))) {
      return { ok: false, error: `Argument "${key}" must be an object` }
    }
    if (prop.enum && (typeof value !== 'string' || !prop.enum.includes(value))) {
      return { ok: false, error: `Argument "${key}" must be one of: ${prop.enum.join(', ')}` }
    }
  }

  return { ok: true, args: obj }
}

async function runProviderStep(
  config: AiConfig,
  stepArgs: ProviderToolArgs,
  retryOptions?: { maxRetries?: number; baseDelayMs?: number },
): Promise<ProviderStepResult> {
  return withProviderRetry(async () => {
    switch (config.provider) {
      case 'openai':
        return stepOpenAiWithTools(stepArgs)
      case 'openai_compatible':
        return stepOpenAiCompatibleWithTools(stepArgs)
      case 'anthropic':
        return stepAnthropicWithTools(stepArgs)
      case 'gemini':
        return stepGeminiWithTools(stepArgs)
      default:
        throw new AiError(`Unsupported AI provider: ${config.provider}`, {
          code: 'unsupported_provider',
          status: 400,
        })
    }
  }, retryOptions)
}

/**
 * Bounded tool-calling orchestrator (max 4 rounds). Validates tool names
 * against the allowlist and validates JSON arguments before execution.
 */
export async function generateReplyWithTools(
  args: GenerateWithToolsArgs,
): Promise<GenerateWithToolsResult> {
  const { config, systemPrompt, messages, tools, executeTool, retryOptions } = args
  const maxRounds = Math.min(MAX_TOOL_ROUNDS, Math.max(1, args.maxRounds ?? MAX_TOOL_ROUNDS))
  const timeoutMs = Math.min(aiRequestTimeoutMs(), args.timeoutMs ?? aiRequestTimeoutMs())

  const toolMap = new Map<string, ToolDefinition>(tools.map((t) => [t.name, t]))
  const transcript: ProviderToolMessage[] = messages.map((m) => ({
    role: m.role,
    content: m.content,
  }))

  let totalUsage: AiUsage | null = null
  const toolTraces: ExecutedToolTrace[] = []
  let rounds = 0

  for (let round = 0; round < maxRounds; round++) {
    rounds++
    const step = await runProviderStep(
      config,
      {
        apiKey: config.apiKey,
        model: config.model,
        systemPrompt,
        messages: transcript,
        tools,
        timeoutMs,
        baseUrl: config.baseUrl,
      },
      retryOptions,
    )
    totalUsage = addUsage(totalUsage, step.usage)

    if (step.toolCalls.length === 0) {
      const parsed = parseGeneration(step.text ?? '', totalUsage)
      return { ...parsed, toolTraces, rounds }
    }

    transcript.push({
      role: 'assistant_tool_calls',
      content: step.text,
      toolCalls: step.toolCalls,
      geminiParts: step.geminiParts,
    })

    for (const tc of step.toolCalls) {
      const def = toolMap.get(tc.name)
      if (!def) {
        const errResult = { ok: false, error: `Unknown tool "${tc.name}"` }
        toolTraces.push({ name: tc.name, args: {}, ok: false, error: errResult.error })
        transcript.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: JSON.stringify(errResult),
        })
        continue
      }

      const validated = validateToolArguments(def.parameters, tc.argumentsJson)
      if (!validated.ok) {
        const errResult = { ok: false, error: validated.error }
        toolTraces.push({ name: tc.name, args: {}, ok: false, error: validated.error })
        transcript.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: JSON.stringify(errResult),
        })
        continue
      }

      try {
        const execResult = await executeTool(tc.name, validated.args)
        toolTraces.push({
          name: tc.name,
          args: validated.args,
          ok: execResult.ok,
          result: execResult.data,
          error: execResult.error,
        })
        transcript.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: JSON.stringify(execResult),
        })
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Tool execution failed'
        const errResult = { ok: false, error: errMsg }
        toolTraces.push({ name: tc.name, args: validated.args, ok: false, error: errMsg })
        transcript.push({
          role: 'tool',
          toolCallId: tc.id,
          name: tc.name,
          content: JSON.stringify(errResult),
        })
      }
    }
  }

  // Max rounds reached: do one final text-only synthesis turn with tools disabled.
  const finalStep = await runProviderStep(
    config,
    {
      apiKey: config.apiKey,
      model: config.model,
      systemPrompt,
      messages: transcript,
      tools: [],
      timeoutMs,
      baseUrl: config.baseUrl,
    },
    retryOptions,
  )
  totalUsage = addUsage(totalUsage, finalStep.usage)
  const parsed = parseGeneration(finalStep.text ?? '', totalUsage)
  return { ...parsed, toolTraces, rounds }
}
