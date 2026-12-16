import type { SupabaseClient } from '@supabase/supabase-js'
import { loadConversationAiState, saveConversationAiState, type ConversationAiState } from '../conversation-state'
import { getCoreLiveProducts } from '@/lib/catalog/core-live'
import { searchWorkbookCatalog } from '@/lib/catalog/search'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const BUILD_BOM_TOOL_DEF: ToolDefinition = {
  name: 'build_bom',
  description: 'Build or extend the current conversation BOM from uniquely matched, approved catalog identities. Never quotes or creates an order.',
  parameters: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        description: 'Requested products and quantities, maximum 20 items.',
        items: { type: 'object', properties: { query: { type: 'string' }, quantity: { type: 'integer' } }, required: ['query', 'quantity'], additionalProperties: false },
      },
    },
    required: ['items'],
    additionalProperties: false,
  },
}

export function appendVerifiedBomItems(state: ConversationAiState, items: Array<{
  id: string; sku: string; name: string; quantity: number; query: string; websiteProductId?: string
}>): ConversationAiState {
  const next = { ...state, draftBomItems: state.draftBomItems.map((item) => ({ ...item })), selectedProducts: state.selectedProducts.map((item) => ({ ...item })), workflowStage: 'bom_review' as const }
  for (const item of items) {
    const current = next.draftBomItems.find((row) => row.matchedProductId === item.id)
    if (current) {
      current.quantity += item.quantity
      current.websiteProductId ??= item.websiteProductId
    }
    else next.draftBomItems.push({ query: item.query, matchedProductId: item.id, websiteProductId: item.websiteProductId, sku: item.sku, name: item.name, quantity: item.quantity, unitPrice: null, stockStatus: 'unknown', confirmationStatus: 'matched_unconfirmed' })
    const selected = next.selectedProducts.find((row) => row.id === item.id)
    if (selected) selected.quantity += item.quantity
    else next.selectedProducts.push({ id: item.id, sku: item.sku, name: item.name, quantity: item.quantity, unitPrice: null, stockStatus: 'unknown' })
  }
  return next
}

export async function executeBuildBom(args: Record<string, unknown>, ctx: { db: SupabaseClient; accountId: string; conversationId: string }): Promise<ToolExecutionResult> {
  if (!Array.isArray(args.items) || args.items.length < 1 || args.items.length > 20) return { ok: false, error: 'Provide between 1 and 20 BOM items.' }
  const requested: Array<{ query: string; quantity: number }> = []
  for (const value of args.items) {
    if (!value || typeof value !== 'object') return { ok: false, error: 'Each BOM item must include a product query and quantity.' }
    const row = value as Record<string, unknown>
    if (typeof row.query !== 'string' || !row.query.trim() || typeof row.quantity !== 'number' || !Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 999) {
      return { ok: false, error: 'Each BOM item needs a product query and a quantity from 1 to 999.' }
    }
    requested.push({ query: row.query.trim().slice(0, 160), quantity: row.quantity })
  }

  const resolved = []
  for (const item of requested) {
    const result = await searchWorkbookCatalog(ctx.db, ctx.accountId, item.query, 3)
    const match = result.matches.length === 1 ? result.matches[0] : null
    if (!match || match.reviewRequired || !match.websiteProductId) {
      return { ok: true, data: { status: 'needs_clarification', query: item.query, candidates: result.matches.map(({ masterProductId, name, sku, matchReason, confidence }) => ({ masterProductId, name, sku, matchReason, confidence })), note: 'This product does not have one approved website identity. Ask the customer to clarify or request human catalog review; no BOM changes were saved.' } }
    }
    resolved.push({ id: match.masterProductId, websiteProductId: match.websiteProductId, query: item.query, quantity: item.quantity })
  }

  const loaded = await loadConversationAiState(ctx.db, ctx.accountId, ctx.conversationId)
  if (!loaded.tableAvailable) return { ok: false, error: 'Conversation BOM storage is unavailable; no changes were saved.' }
  const verified = await getCoreLiveProducts(resolved.map((item) => item.websiteProductId))
  const items = []
  for (const item of resolved) {
    const core = verified.get(item.websiteProductId)
    const prior = loaded.state.draftBomItems.find((line) => line.matchedProductId === item.id)
    if (!core?.enabled || (prior?.websiteProductId && prior.websiteProductId !== item.websiteProductId)) {
      return { ok: false, error: 'Core could not verify the same enabled product for every item. No BOM changes were saved.' }
    }
    items.push({ ...item, sku: core.sku, name: core.name })
  }
  const next = appendVerifiedBomItems(loaded.state, items)
  if (next.draftBomItems.length > 30 || next.draftBomItems.some((item) => item.quantity > 999)) {
    return { ok: false, error: 'BOM item or quantity limit reached. No changes were saved.' }
  }
  const saved = await saveConversationAiState(ctx.db, ctx.accountId, ctx.conversationId, loaded.version, next)
  if (!saved.ok) return { ok: false, error: saved.conflict ? 'Conversation changed concurrently. Refresh the BOM before retrying.' : 'Conversation BOM could not be saved.' }
  return { ok: true, data: { status: 'saved', version: saved.version, items: next.draftBomItems.map(({ matchedProductId, sku, name, quantity, confirmationStatus }) => ({ masterProductId: matchedProductId, sku, name, quantity, confirmationStatus })), note: 'BOM saved as a draft. Prices and stock have not been quoted or verified.' } }
}
