import type { SupabaseClient } from '@supabase/supabase-js'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const REQUEST_HANDOFF_TOOL_DEF: ToolDefinition = {
  name: 'request_handoff',
  description:
    'Escalate only when the customer explicitly requests a human or a sensitive operational exception requires intervention. Missing catalogue price, stock, or product information is not a handoff: reply in chat with an honest update and keep AI replies enabled.',
  parameters: {
    type: 'object',
    properties: {
      reason: {
        type: 'string',
        description: 'Why human assistance is needed (e.g. "customer requested human", "payment discrepancy", "missing catalog info")',
      },
      summary: {
        type: 'string',
        description: 'Brief summary of what the customer needs',
      },
      urgency: {
        type: 'string',
        enum: ['low', 'normal', 'high'],
        description: 'Optional urgency level',
      },
    },
    required: ['reason', 'summary'],
    additionalProperties: false,
  },
}

export interface RequestHandoffContext {
  db: SupabaseClient
  accountId: string
  conversationId: string
  handoffAgentId: string | null
  performHandoff: (params: {
    db: SupabaseClient
    accountId: string
    conversationId: string
    summary: string
    handoffAgentId: string | null
  }) => Promise<{ ok: boolean; assignedAgentId: string | null; reason?: string }>
}

export async function executeRequestHandoff(
  ctx: RequestHandoffContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const reason = String(args.reason || '').trim()
  const summary = String(args.summary || '').trim()
  const urgency = typeof args.urgency === 'string' ? args.urgency : 'normal'

  if (!reason || !summary) {
    return { ok: false, error: 'Both reason and summary are required for handoff' }
  }

  // Missing catalogue facts are a soft operations check, not a human handoff.
  if (/\b(catalog|catalogue|price|pricing|stock|availability|inventory|product listing|not listed|not found)\b/i.test(`${reason} ${summary}`)) {
    return { ok: true, data: { handedOff: false, needsOpsReview: true, persisted: false, note: 'No handoff was made. Reply in the customer chat with a concise, honest update that the live catalogue price or stock needs checking. Keep AI replies enabled.' } }
  }

  const formattedSummary = `[${urgency.toUpperCase()}] ${reason}: ${summary}`.slice(0, 500)
  const outcome = await ctx.performHandoff({
    db: ctx.db,
    accountId: ctx.accountId,
    conversationId: ctx.conversationId,
    summary: formattedSummary,
    handoffAgentId: ctx.handoffAgentId,
  })

  if (!outcome.ok) {
    return {
      ok: false,
      error:
        outcome.reason === 'already_handed_off'
          ? 'Conversation is already handed off'
          : 'Failed to persist human handoff in database',
    }
  }

  return {
    ok: true,
    data: {
      handedOff: true,
      assignedAgentId: outcome.assignedAgentId,
      persisted: true,
    },
  }
}
