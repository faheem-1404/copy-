import type { AiUsage } from '../types'

export interface ToolJsonSchema {
  type: 'object'
  properties: Record<
    string,
    {
      type: 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object'
      description?: string
      enum?: string[]
      items?: Record<string, unknown>
    }
  >
  required?: string[]
  additionalProperties?: boolean
}

export interface ToolDefinition {
  name: string
  description: string
  parameters: ToolJsonSchema
}

export interface ToolCallInvocation {
  id: string
  name: string
  argumentsJson: string
}

export interface ToolExecutionResult {
  ok: boolean
  data?: Record<string, unknown>
  error?: string
}

export type ToolExecutor = (
  name: string,
  args: Record<string, unknown>,
) => Promise<ToolExecutionResult>

export type ProviderToolMessage =
  | { role: 'user' | 'assistant'; content: string }
  | {
      role: 'assistant_tool_calls'
      content: string | null
      toolCalls: ToolCallInvocation[]
      geminiParts?: Array<Record<string, unknown>>
    }
  | {
      role: 'tool'
      toolCallId: string
      name: string
      content: string
    }

export interface ProviderStepResult {
  text: string | null
  toolCalls: ToolCallInvocation[]
  usage: AiUsage | null
  geminiParts?: Array<Record<string, unknown>>
}
