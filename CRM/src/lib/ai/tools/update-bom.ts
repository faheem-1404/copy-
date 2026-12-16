import type { SupabaseClient } from '@supabase/supabase-js'
import { loadConversationAiState, saveConversationAiState, type ConversationAiState } from '../conversation-state'
import { searchWorkbookCatalog } from '@/lib/catalog/search'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const UPDATE_BOM_TOOL_DEF: ToolDefinition = {
  name: 'update_bom',
  description: 'Remove an item, change its quantity, or clear the saved draft BOM. Requires a uniquely matched approved catalog identity for item actions.',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['remove', 'set_quantity', 'clear'] },
      query: { type: 'string', description: 'Product name, SKU, or master product ID for remove/set_quantity.' },
      quantity: { type: 'integer', description: 'New quantity from 1 to 999; required for set_quantity.' },
    },
    required: ['action'],
    additionalProperties: false,
  },
}

export function updateConversationBom(state: ConversationAiState, action: 'remove' | 'set_quantity' | 'clear', masterProductId?: string, quantity?: number): ConversationAiState {
  const next: ConversationAiState = {
    ...state,
    draftBomItems: state.draftBomItems.map((item) => ({ ...item })),
    selectedProducts: state.selectedProducts.map((item) => ({ ...item })),
  }
  if (action === 'clear') {
    next.draftBomItems = []
    next.selectedProducts = []
    next.workflowStage = 'discovery'
    return next
  }
  if (!masterProductId) return next
  if (action === 'remove') {
    next.draftBomItems = next.draftBomItems.filter((item) => item.matchedProductId !== masterProductId)
    next.selectedProducts = next.selectedProducts.filter((item) => item.id !== masterProductId)
  } else {
    const item = next.draftBomItems.find((row) => row.matchedProductId === masterProductId)
    const selected = next.selectedProducts.find((row) => row.id === masterProductId)
    if (item) item.quantity = quantity!
    if (selected) selected.quantity = quantity!
  }
  if (next.draftBomItems.length === 0) next.workflowStage = 'discovery'
  return next
}

export async function executeUpdateBom(args: Record<string, unknown>, ctx: { db: SupabaseClient; accountId: string; conversationId: string }): Promise<ToolExecutionResult> {
  const action = args.action
  if (!['remove', 'set_quantity', 'clear'].includes(String(action))) return { ok: false, error: 'Invalid BOM action.' }
  const typedAction = action as 'remove' | 'set_quantity' | 'clear'
  let masterProductId: string | undefined
  if (typedAction !== 'clear') {
    if (typeof args.query !== 'string' || !args.query.trim()) return { ok: false, error: 'Provide the product to change.' }
    if (typedAction === 'set_quantity' && (!Number.isInteger(args.quantity) || Number(args.quantity) < 1 || Number(args.quantity) > 999)) return { ok: false, error: 'Quantity must be an integer from 1 to 999.' }
    const result = await searchWorkbookCatalog(ctx.db, ctx.accountId, args.query.trim().slice(0, 160), 3)
    const match = result.matches.length === 1 ? result.matches[0] : null
    if (!match || match.reviewRequired || !match.websiteProductId) return { ok: true, data: { status: 'needs_clarification', candidates: result.matches.map(({ masterProductId: id, name, sku }) => ({ masterProductId: id, name, sku })), note: 'No BOM change was saved because the product identity is ambiguous or unapproved.' } }
    masterProductId = match.masterProductId
  }
  const loaded = await loadConversationAiState(ctx.db, ctx.accountId, ctx.conversationId)
  if (!loaded.tableAvailable) return { ok: false, error: 'Conversation BOM storage is unavailable.' }
  const exists = masterProductId && loaded.state.draftBomItems.some((item) => item.matchedProductId === masterProductId)
  if (typedAction !== 'clear' && !exists) return { ok: false, error: 'That approved product is not in the current BOM.' }
  const next = updateConversationBom(loaded.state, typedAction, masterProductId, Number(args.quantity))
  const saved = await saveConversationAiState(ctx.db, ctx.accountId, ctx.conversationId, loaded.version, next)
  if (!saved.ok) return { ok: false, error: saved.conflict ? 'Conversation changed concurrently. Refresh the BOM and retry.' : 'BOM update could not be saved.' }
  return { ok: true, data: { status: 'saved', action: typedAction, version: saved.version, items: next.draftBomItems.map(({ matchedProductId: id, sku, name, quantity }) => ({ masterProductId: id, sku, name, quantity })) } }
}
