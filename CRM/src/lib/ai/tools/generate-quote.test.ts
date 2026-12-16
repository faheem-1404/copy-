import { describe, expect, it } from 'vitest'
import { calculateQuote } from './generate-quote'

describe('deterministic quote calculations', () => {
  it('calculates rounded line totals and subtotal from refreshed live-price lines', () => {
    const result = calculateQuote([
      { masterProductId: 'MP-1', websiteProductId: 'p-1', sku: 'S1', name: 'Board', quantity: 3, unitPrice: 12.35, stockStatus: 'in_stock', priceRetrievedAt: '2026-12-09T09:00:00Z' },
      { masterProductId: 'MP-2', websiteProductId: 'p-2', sku: 'S2', name: 'Sensor', quantity: 2, unitPrice: 4.1, stockStatus: 'unknown', priceRetrievedAt: '2026-12-09T09:01:00Z' },
    ])
    expect(result.lines.map((line) => line.lineTotal)).toEqual([37.05, 8.2])
    expect(result.subtotal).toBe(45.25)
    expect(result.lines[1].priceRetrievedAt).toBe('2026-12-09T09:01:00Z')
  })
})
