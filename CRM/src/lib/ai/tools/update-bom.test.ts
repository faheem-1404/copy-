import { describe, expect, it } from 'vitest'
import { createEmptyConversationAiState } from '../conversation-state'
import { executeUpdateBom, updateConversationBom } from './update-bom'

describe('update conversation BOM', () => {
  const populated = () => ({
    ...createEmptyConversationAiState(),
    workflowStage: 'bom_review' as const,
    draftBomItems: [{ query: 'ESP32', matchedProductId: 'MP-1', sku: 'SKU-1', name: 'Board', quantity: 2, unitPrice: null, stockStatus: 'unknown' as const, confirmationStatus: 'matched_unconfirmed' as const }],
    selectedProducts: [{ id: 'MP-1', sku: 'SKU-1', name: 'Board', quantity: 2, unitPrice: null, stockStatus: 'unknown' as const }],
  })

  it('sets quantities on the draft and selected representation together', () => {
    const next = updateConversationBom(populated(), 'set_quantity', 'MP-1', 7)
    expect(next.draftBomItems[0].quantity).toBe(7)
    expect(next.selectedProducts[0].quantity).toBe(7)
  })

  it('removes products from both draft and selected representations', () => {
    const next = updateConversationBom(populated(), 'remove', 'MP-1')
    expect(next.draftBomItems).toEqual([])
    expect(next.selectedProducts).toEqual([])
    expect(next.workflowStage).toBe('discovery')
  })

  it('clears all draft lines without involving external systems', () => {
    expect(updateConversationBom(populated(), 'clear')).toMatchObject({ draftBomItems: [], selectedProducts: [], workflowStage: 'discovery' })
  })

  it('rejects invalid quantities before database access', async () => {
    const db = { from: () => { throw new Error('database should not be accessed') } }
    const result = await executeUpdateBom({ action: 'set_quantity', query: 'ESP32', quantity: 1000 }, { db: db as never, accountId: 'a', conversationId: 'c' })
    expect(result.ok).toBe(false)
  })
})
