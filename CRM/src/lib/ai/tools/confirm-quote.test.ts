import { afterEach, describe, expect, it, vi } from 'vitest'
import { executeConfirmQuote, explicitlyConfirmsQuote } from './confirm-quote'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function quoteDb(quote: Record<string, unknown>) {
  const writes: Array<Record<string, unknown>> = []
  const db = {
    from: () => {
      let updatePatch: Record<string, unknown> | null = null
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        update: (patch: Record<string, unknown>) => { updatePatch = patch; writes.push(patch); return chain },
        maybeSingle: async () => ({ data: updatePatch ? { id: 'q-1', quote_version: 4, confirmed_at: '2026-12-09T10:00:00.000Z' } : quote, error: null }),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(resolve),
      }
      return chain
    },
  }
  return { db, writes }
}

const validQuote = () => ({
  id: 'q-1', account_id: 'a-1', conversation_id: 'c-1', quote_version: 4, status: 'open',
  expires_at: new Date(Date.now() + 60_000).toISOString(),
  quote_data: { lines: [{ websiteProductId: 'p-1', unitPrice: 10, quantity: 2 }] },
})

function stubCore(price = 10, stockStatus = 'in_stock', stockQuantity: number | null = 5) {
  vi.stubEnv('ELECTRODY_CATALOG_API_SECRET', 'mock-secret')
  vi.stubEnv('ELECTRODY_API_BASE', 'https://core.example.test')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ matches: [{
    websiteProductId: 'p-1', sku: 'S1', name: 'Board', enabled: true, price,
    stockStatus, stockQuantity, retrievedAt: '2026-12-09T09:00:00.000Z', source: 'electrody_core_catalog',
  }] }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
}

describe('exact quote confirmation', () => {
  it.each([
    ['Confirm quote version 4', true], ['I confirm quote v4', true], ['Yes, confirm the quote 4', true],
    ['Confirm quote version 3', false], ['I may confirm quote version 4', false], ['Do not confirm quote 4', false], ['Yes, confirm 4', false],
  ])('matches explicit confirmation text %j', (message, expected) => {
    expect(explicitlyConfirmsQuote(message, 4)).toBe(expected)
  })

  it('requires exact customer confirmation before reading or updating the quote', async () => {
    const { db, writes } = quoteDb(validQuote())
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const result = await executeConfirmQuote({ quoteId: 'q-1', quoteVersion: 4 }, {
      db: db as never, accountId: 'a-1', conversationId: 'c-1', latestCustomerMessage: 'Looks good',
    })
    expect(result.ok).toBe(false)
    expect(writes).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('confirms only when live Core price and stock still satisfy the exact quote', async () => {
    stubCore()
    const { db, writes } = quoteDb(validQuote())
    const result = await executeConfirmQuote({ quoteId: 'q-1', quoteVersion: 4 }, {
      db: db as never, accountId: 'a-1', conversationId: 'c-1', latestCustomerMessage: 'Confirm quote version 4',
    })
    expect(result).toMatchObject({ ok: true, data: { status: 'confirmed', quoteVersion: 4 } })
    expect(writes).toContainEqual(expect.objectContaining({ status: 'confirmed' }))
  })

  it('invalidates a quote when the Core live price has changed', async () => {
    stubCore(11)
    const { db, writes } = quoteDb(validQuote())
    const result = await executeConfirmQuote({ quoteId: 'q-1', quoteVersion: 4 }, {
      db: db as never, accountId: 'a-1', conversationId: 'c-1', latestCustomerMessage: 'Confirm quote version 4',
    })
    expect(result).toMatchObject({ ok: true, data: { status: 'price_changed' } })
    expect(writes).toContainEqual({ status: 'superseded' })
  })

  it('does not treat an in-stock flag without a quantity as verified availability', async () => {
    stubCore(10, 'in_stock', null)
    const { db, writes } = quoteDb(validQuote())
    const result = await executeConfirmQuote({ quoteId: 'q-1', quoteVersion: 4 }, {
      db: db as never, accountId: 'a-1', conversationId: 'c-1', latestCustomerMessage: 'Confirm quote version 4',
    })
    expect(result).toMatchObject({ ok: true, data: { status: 'stock_unverified' } })
    expect(writes).toEqual([])
  })

  it('does not confirm when the quoted quantity is not currently available', async () => {
    stubCore(10, 'in_stock', 1)
    const { db, writes } = quoteDb(validQuote())
    const result = await executeConfirmQuote({ quoteId: 'q-1', quoteVersion: 4 }, {
      db: db as never, accountId: 'a-1', conversationId: 'c-1', latestCustomerMessage: 'Confirm quote version 4',
    })
    expect(result).toMatchObject({ ok: true, data: { status: 'stock_unverified' } })
    expect(writes).toEqual([])
  })
})
