import { randomUUID } from 'node:crypto'

export type CoreLiveProduct = {
  websiteProductId: string
  sku: string
  name: string
  enabled: boolean
  price: number | null
  stockStatus: 'in_stock' | 'out_of_stock' | 'unknown'
  stockQuantity: number | null
  retrievedAt: string
  source: 'electrody_core_catalog'
}

function isCoreLiveProduct(value: unknown, requestedIds: Set<string>): value is CoreLiveProduct {
  if (!value || typeof value !== 'object') return false
  const product = value as Partial<CoreLiveProduct>
  return typeof product.websiteProductId === 'string'
    && requestedIds.has(product.websiteProductId)
    && typeof product.sku === 'string'
    && typeof product.name === 'string'
    && typeof product.enabled === 'boolean'
    && (product.price === null || (typeof product.price === 'number' && Number.isFinite(product.price) && product.price >= 0))
    && ['in_stock', 'out_of_stock', 'unknown'].includes(String(product.stockStatus))
    && (product.stockQuantity === null || (typeof product.stockQuantity === 'number' && Number.isFinite(product.stockQuantity) && product.stockQuantity >= 0))
    && typeof product.retrievedAt === 'string'
    && Number.isFinite(Date.parse(product.retrievedAt))
    && product.source === 'electrody_core_catalog'
}

export async function getCoreLiveProducts(websiteProductIds: string[]): Promise<Map<string, CoreLiveProduct>> {
  const secret = process.env.ELECTRODY_CATALOG_API_SECRET
  const base = (process.env.ELECTRODY_API_BASE || '').replace(/\/+$/, '')
  if (!secret || !base || websiteProductIds.length === 0) return new Map()

  const ids = Array.from(new Set(websiteProductIds)).slice(0, 50)
  const correlationId = randomUUID()
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(`${base}/api/crm-catalog`, {
        method: 'POST',
        redirect: 'error',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
          'X-Correlation-ID': correlationId,
        },
        body: JSON.stringify({ websiteProductIds: ids }),
        signal: AbortSignal.timeout(3500),
        cache: 'no-store',
      })
      if (response.status === 503 && attempt === 0) continue
      if (!response.ok) return new Map()
      const result = await response.json() as { matches?: unknown[] }
      const requestedIds = new Set(ids)
      const matches = (Array.isArray(result.matches) ? result.matches : [])
        .filter((product): product is CoreLiveProduct => isCoreLiveProduct(product, requestedIds))
      return new Map(matches.map((product) => [product.websiteProductId, product]))
    } catch {
      if (attempt === 1) return new Map()
    }
  }
  return new Map()
}

