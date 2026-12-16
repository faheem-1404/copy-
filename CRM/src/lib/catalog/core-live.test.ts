import { afterEach, describe, expect, it, vi } from 'vitest'
import { getCoreLiveProducts } from './core-live'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('getCoreLiveProducts', () => {
  it('keeps only complete, correctly typed results for requested Core IDs', async () => {
    vi.stubEnv('ELECTRODY_CATALOG_API_SECRET', 'test-secret')
    vi.stubEnv('ELECTRODY_API_BASE', 'https://core.example.test/')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ matches: [
      {
        websiteProductId: 'p-1', sku: 'SKU-1', name: 'Board', enabled: true,
        price: 19.5, stockStatus: 'in_stock', stockQuantity: 4,
        retrievedAt: '2026-12-09T09:00:00.000Z', source: 'electrody_core_catalog',
      },
      { websiteProductId: 'p-2', source: 'electrody_core_catalog' },
      {
        websiteProductId: 'not-requested', sku: 'X', name: 'Wrong ID', enabled: true,
        price: 1, stockStatus: 'unknown', stockQuantity: null,
        retrievedAt: '2026-12-09T09:00:00.000Z', source: 'electrody_core_catalog',
      },
      {
        websiteProductId: 'p-3', sku: 'SKU-3', name: 'Malformed price', enabled: true,
        price: 'free', stockStatus: 'unknown', stockQuantity: null,
        retrievedAt: 'not-a-date', source: 'electrody_core_catalog',
      },
    ] }), { status: 200, headers: { 'Content-Type': 'application/json' } })))

    const products = await getCoreLiveProducts(['p-1', 'p-2', 'p-3'])
    expect([...products.keys()]).toEqual(['p-1'])
    expect(products.get('p-1')?.price).toBe(19.5)
  })

  it('does not call Core when required credentials are absent', async () => {
    vi.stubEnv('ELECTRODY_CATALOG_API_SECRET', '')
    vi.stubEnv('ELECTRODY_API_BASE', '')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await getCoreLiveProducts(['p-1'])).toEqual(new Map())
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
