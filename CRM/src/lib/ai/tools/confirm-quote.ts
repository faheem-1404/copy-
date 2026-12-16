import type { SupabaseClient } from '@supabase/supabase-js'
import { getCoreLiveProducts } from '@/lib/catalog/core-live'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const CONFIRM_QUOTE_TOOL_DEF: ToolDefinition = {
  name: 'confirm_quote',
  description: 'Confirm only the exact quote version explicitly named in the latest customer message. Recheck current Core price and stock first. This does not create an order.',
  parameters: {
    type: 'object',
    properties: { quoteId: { type: 'string' }, quoteVersion: { type: 'integer' } },
    required: ['quoteId', 'quoteVersion'],
    additionalProperties: false,
  },
}

export function explicitlyConfirmsQuote(message: string, version: number): boolean {
  const normalized = String(message || '').trim().replace(/[.!]+$/, '')
  const match = normalized.match(/^(?:yes[\s,]+)?(?:i\s+)?confirm\s+(?:(?:the\s+)?quote(?:\s+version)?|version)\s+v?#?(\d+)$/i)
  return Boolean(match && Number(match[1]) === version)
}

export async function executeConfirmQuote(args: Record<string, unknown>, ctx: {
  db: SupabaseClient; accountId: string; conversationId: string; latestCustomerMessage: string; confirmationMessageId?: string
}): Promise<ToolExecutionResult> {
  const quoteId = typeof args.quoteId === 'string' ? args.quoteId.trim() : ''
  const version = args.quoteVersion
  if (!quoteId || typeof version !== 'number' || !Number.isInteger(version) || version < 1) return { ok: false, error: 'A valid quote ID and version are required.' }
  if (!explicitlyConfirmsQuote(ctx.latestCustomerMessage, version)) return { ok: false, error: 'The latest customer message must explicitly confirm this exact quote version. Ask them to reply, for example, “Confirm quote version 2.”' }

  const { data: quote, error } = await ctx.db.from('crm_quotes')
    .select('id, account_id, conversation_id, quote_version, status, quote_data, expires_at, confirmed_at, confirmation_message_id')
    .eq('id', quoteId).eq('account_id', ctx.accountId).eq('conversation_id', ctx.conversationId).maybeSingle()
  if (error || !quote) return { ok: false, error: 'That quotation was not found for this conversation.' }
  if (quote.quote_version !== version) return { ok: false, error: 'Quote version does not match. Present the latest quote and request confirmation again.' }
  if (quote.status === 'confirmed') return { ok: true, data: { status: 'confirmed', quoteId, quoteVersion: version, confirmedAt: quote.confirmed_at } }
  if (quote.status !== 'open') return { ok: false, error: `This quote is ${String(quote.status)} and cannot be confirmed.` }

  const expire = async (status: 'expired' | 'superseded') => {
    const { error: expireError } = await ctx.db.from('crm_quotes').update({ status })
      .eq('id', quoteId).eq('account_id', ctx.accountId).eq('status', 'open')
    return !expireError
  }
  if (!quote.expires_at || Date.parse(quote.expires_at) <= Date.now()) {
    await expire('expired')
    return { ok: true, data: { status: 'expired', quoteVersion: version, note: 'This quote expired. Generate a fresh quote before asking for confirmation.' } }
  }
  const lines = quote.quote_data?.lines
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > 30 || lines.some((line: unknown) => !line || typeof line !== 'object' || typeof (line as Record<string, unknown>).websiteProductId !== 'string' || typeof (line as Record<string, unknown>).unitPrice !== 'number' || !Number.isInteger((line as Record<string, unknown>).quantity))) {
    return { ok: false, error: 'The stored quotation is invalid and cannot be confirmed.' }
  }

  const live = await getCoreLiveProducts(lines.map((line: Record<string, unknown>) => String(line.websiteProductId)))
  for (const line of lines as Array<Record<string, unknown>>) {
    const current = live.get(String(line.websiteProductId))
    if (!current || !current.enabled || current.price === null || current.price !== line.unitPrice) {
      if (!current) return { ok: true, data: { status: 'core_unavailable', quoteVersion: version, note: 'Core product details could not be verified. Retry before confirming.' } }
      if (!await expire('superseded')) return { ok: false, error: 'The quote became stale but its state could not be updated. Do not confirm it; request human review.' }
      return { ok: true, data: { status: 'price_changed', quoteVersion: version, note: 'Core price is unavailable or changed. This quote was invalidated; generate and present a new version for confirmation.' } }
    }
    if (current.stockStatus !== 'in_stock' || (current.stockQuantity === null || current.stockQuantity < Number(line.quantity))) {
      return { ok: true, data: { status: 'stock_unverified', quoteVersion: version, product: current.name, note: 'Current stock for the quoted quantity could not be verified. Do not confirm this quotation; revise the BOM or ask a human to verify availability.' } }
    }
  }

  const { data: confirmed, error: updateError } = await ctx.db.from('crm_quotes')
    .update({ status: 'confirmed', confirmed_at: new Date().toISOString(),
      ...(ctx.confirmationMessageId ? { confirmation_message_id: ctx.confirmationMessageId } : {}),
    })
    .eq('id', quoteId).eq('account_id', ctx.accountId).eq('conversation_id', ctx.conversationId)
    .eq('quote_version', version).eq('status', 'open').select('id, quote_version, confirmed_at').maybeSingle()
  if (updateError || !confirmed) return { ok: false, error: 'Quote confirmation could not be saved. Refresh the quote status before retrying.' }
  return { ok: true, data: { status: 'confirmed', quoteId: confirmed.id, quoteVersion: confirmed.quote_version, confirmedAt: confirmed.confirmed_at, note: 'The exact quote version was confirmed and price/stock were rechecked. This has not created an order; order creation remains a separate Core workflow.' } }
}
