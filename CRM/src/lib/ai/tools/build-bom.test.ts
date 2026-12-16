import { describe, expect, it } from 'vitest'
import { createEmptyConversationAiState } from '../conversation-state'
import { appendVerifiedBomItems, executeBuildBom } from './build-bom'

describe('conversation BOM tool', () => {
  it('adds verified identities and increments an existing product without adding prices', () => {
    const state = appendVerifiedBomItems(createEmptyConversationAiState(), [
      { id: 'MP-1', sku: 'SKU-1', name: 'ESP32 Board', quantity: 2, query: 'ESP32' },
    ])
    const updated = appendVerifiedBomItems(state, [
      { id: 'MP-1', sku: 'SKU-1', name: 'ESP32 Board', quantity: 3, query: 'ESP32 board' },
    ])
    expect(updated.workflowStage).toBe('bom_review')
    expect(updated.draftBomItems).toHaveLength(1)
    expect(updated.draftBomItems[0]).toMatchObject({ matchedProductId: 'MP-1', quantity: 5, unitPrice: null, confirmationStatus: 'matched_unconfirmed' })
    expect(updated.selectedProducts[0]).toMatchObject({ id: 'MP-1', quantity: 5, unitPrice: null, stockStatus: 'unknown' })
  })

  it('rejects invalid quantities before accessing persistence', async () => {
    const db = { from: () => { throw new Error('database should not be accessed') } }
    const result = await executeBuildBom({ items: [{ query: 'ESP32', quantity: 0 }] }, { db: db as never, accountId: 'a', conversationId: 'c' })
    expect(result).toMatchObject({ ok: false })
  })
})
