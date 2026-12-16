import type { SupabaseClient } from '@supabase/supabase-js'
import { getCoreLiveProducts } from '@/lib/catalog/core-live'
import { searchWorkbookCatalog } from '@/lib/catalog/search'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const GENERATE_QUOTE_TOOL_DEF: ToolDefinition = {
  name: 'generate_quote',
  description: 'Refresh Core live prices for every approved item in the saved BOM and create a versioned quotation. Never creates an order.',
  parameters: { type: 'object', properties: {}, required: [], additionalProperties: false },
}

export type QuoteLine = { masterProductId: string; websiteProductId: string; sku: string; name: string; quantity: number; unitPrice: number; lineTotal: number; stockStatus: string; priceRetrievedAt: string }

export function calculateQuote(lines: Array<Omit<QuoteLine, 'lineTotal'>>): { lines: QuoteLine[]; subtotal: number } {
  const calculated = lines.map((line) => ({ ...line, lineTotal: Math.round((line.unitPrice * line.quantity + Number.EPSILON) * 100) / 100 }))
  return { lines: calculated, subtotal: Math.round((calculated.reduce((sum, line) => sum + line.lineTotal, 0) + Number.EPSILON) * 100) / 100 }
}

export async function executeGenerateQuote(args: Record<string, unknown>, ctx: { db: SupabaseClient; accountId: string; conversationId: string }): Promise<ToolExecutionResult> {
  const requestId = typeof args.requestId === 'string' ? args.requestId : null
  if (requestId) {
    const { data: existing, error } = await ctx.db.from('crm_quotes')
      .select('id, quote_version, expires_at, quote_data').eq('account_id', ctx.accountId)
      .eq('conversation_id', ctx.conversationId).eq('request_id', requestId).maybeSingle()
    if (error) return { ok: false, error: 'Quotation history is unavailable.' }
    if (existing) return { ok: true, data: { quoteId: existing.id, quoteVersion: existing.quote_version, expiresAt: existing.expires_at, currency: 'INR', ...existing.quote_data } }
  }
  const { data: stateRow, error: stateError } = await ctx.db.from('conversation_ai_state')
    .select('state, version').eq('account_id', ctx.accountId).eq('conversation_id', ctx.conversationId).maybeSingle()
  if (stateError || !stateRow?.state || !Array.isArray(stateRow.state.draftBomItems) || stateRow.state.draftBomItems.length === 0) {
    return { ok: false, error: 'No saved BOM is available to quote.' }
  }
  if (typeof args.bomVersion === 'number' && args.bomVersion !== stateRow.version) {
    return { ok: false, error: 'The BOM changed. Refresh it before generating a quotation.' }
  }
  const bom = stateRow.state.draftBomItems as Array<Record<string, unknown>>
  if (bom.length > 30 || bom.some((item) => typeof item.matchedProductId !== 'string' || !Number.isInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 999 || item.confirmationStatus === 'unverified')) {
    return { ok: false, error: 'Every BOM item must have a matched identity and valid quantity before quoting.' }
  }

  const identities = await Promise.all(bom.map(async (item) => {
    const identity = await searchWorkbookCatalog(ctx.db, ctx.accountId, String(item.matchedProductId), 2)
    const match = identity.matches.find((candidate) => candidate.masterProductId === item.matchedProductId && !candidate.reviewRequired)
    return match?.websiteProductId && (!item.websiteProductId || item.websiteProductId === match.websiteProductId) ? { ...match, websiteProductId: match.websiteProductId, quantity: Number(item.quantity) } : null
  }))
  if (identities.some((identity) => !identity)) return { ok: false, error: 'Every item needs an approved Core mapping before quoting.' }
  const approved = identities.filter((identity) => identity !== null)
  const live = await getCoreLiveProducts(approved.map((item) => item.websiteProductId))
  const lines: Array<Omit<QuoteLine, 'lineTotal'>> = []
  for (const item of approved) {
    const product = live.get(item.websiteProductId)
    if (!product?.enabled || product.price === null) return { ok: false, error: `A current Core price could not be verified for ${item.name}. No quotation was saved.` }
    lines.push({ masterProductId: item.masterProductId, websiteProductId: item.websiteProductId, sku: product.sku, name: product.name || item.name, quantity: item.quantity, unitPrice: product.price, stockStatus: product.stockStatus, priceRetrievedAt: product.retrievedAt })
  }

  const quote = calculateQuote(lines)
  const expiresAt = new Date(Date.now() + 15 * 60_000).toISOString()
  const quoteData = { ...quote, shipping: null, tax: null, totalsNote: 'Shipping and tax are not included because Core did not return verified values.' }
  const { data: saved, error: saveError } = await ctx.db.rpc('save_crm_quote', {
    p_account: ctx.accountId, p_conversation: ctx.conversationId, p_bom_version: stateRow.version,
    p_request: requestId, p_quote: quoteData, p_expires_at: expiresAt,
  }).single<{ id: string; quote_version: number; expires_at: string; quote_data: typeof quoteData }>()
  if (saveError || !saved) return { ok: false, error: 'Quotation could not be saved. Retry after refreshing the conversation.' }
  return { ok: true, data: { quoteId: saved.id, quoteVersion: saved.quote_version, expiresAt: saved.expires_at, currency: 'INR', ...saved.quote_data, note: 'This is a versioned quote only. Refresh prices and verify this exact version before customer confirmation or order creation.' } }
}
