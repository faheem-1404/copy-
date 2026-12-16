import { CatalogSearchTimeoutError, searchWorkbookCatalog, type CatalogSearchSession } from '@/lib/catalog/search'
import { getCoreLiveProducts } from '@/lib/catalog/core-live'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const SEARCH_CATALOG_TOOL_DEF: ToolDefinition = {
  name: 'search_catalog',
  description:
    'Search the ELECTRODY electronics catalog for components, variants, verified prices, and stock status. Always use this before stating any price, SKU, or stock availability.',
  parameters: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Component name, model number, or SKU (e.g. "ESP32", "HC-SR04", "JSN-SR04T", "BME280")',
      },
      requirements: {
        type: 'string',
        description: 'Optional technical requirement or constraint (e.g. "waterproof", "3.3V", "high current")',
      },
      quantity: {
        type: 'integer',
        description: 'Optional requested quantity',
      },
      limit: {
        type: 'integer',
        description: 'Maximum candidates to return (1-8, default 5)',
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
}

export async function executeSearchCatalog(
  args: Record<string, unknown>,
  context: { db: SupabaseClient; accountId: string; searchSession?: CatalogSearchSession },
): Promise<ToolExecutionResult> {
  const query = String(args.query || '').trim()
  const requirements = typeof args.requirements === 'string' ? args.requirements.trim() : ''
  const quantity =
    typeof args.quantity === 'number' && Number.isInteger(args.quantity) && args.quantity > 0
      ? args.quantity
      : null
  const limit =
    typeof args.limit === 'number' && Number.isInteger(args.limit)
      ? Math.min(8, Math.max(1, args.limit))
      : 5

  if (!query) {
    return { ok: false, error: 'Search query must not be empty' }
  }

  const combinedQuery = requirements ? `${query} ${requirements}` : query
  let result
  try {
    result = await searchWorkbookCatalog(context.db, context.accountId, combinedQuery, limit, context.searchSession)

  // If combined query returned nothing, fall back to base query so we can
  // inspect candidates and explicitly check whether requirements are met.
  if (result.status === 'not_found' && requirements) {
    result = await searchWorkbookCatalog(context.db, context.accountId, query, limit, context.searchSession)
  }
  } catch (error) {
    if (!(error instanceof CatalogSearchTimeoutError)) throw error
    return { ok: true, data: { query, requirements: requirements || null, quantity,
      status: 'unverified', matches: [], confidence: 'none', clarificationRequired: true,
      note: 'Live catalogue information could not be checked in time. Do not state a price or stock claim. Tell the customer the team will confirm it.' } }
  }

  // Keep unverified workbook identities as non-purchasable suggestions.
  // Explicitly disabled mappings are excluded in searchWorkbookCatalog; live Core also filters disabled mapped listings.
  let matches: Array<{
    id: string | null
    sku: string | null
    name: string
    price: number | null
    stockStatus: string
    stockQuantity: number | null
    category: string | null
    websiteProductId: string | null
    matchReason: string | null
    confidence: string
    reviewRequired: boolean
  }> = result.matches.map((m) => ({
    id: m.masterProductId,
    sku: m.sku ?? null,
    name: m.name,
    price: m.price,
    stockStatus: m.stockStatus,
    stockQuantity: null,
    category: m.category,
    websiteProductId: m.websiteProductId,
    matchReason: m.matchReason,
    confidence: m.confidence,
    reviewRequired: m.reviewRequired,
  }))

  {
    const approvedIds = matches.filter((match) => !match.reviewRequired && match.websiteProductId).map((match) => match.websiteProductId!)
    const live = await getCoreLiveProducts(approvedIds)
    const disabledIds = new Set(matches.flatMap((match) => {
      const current = match.websiteProductId ? live.get(match.websiteProductId) : undefined
      return current && !current.enabled && match.websiteProductId ? [match.websiteProductId] : []
    }))
    matches = matches.filter((match) => !match.websiteProductId || !disabledIds.has(match.websiteProductId)).map((match) => {
      const current = match.websiteProductId ? live.get(match.websiteProductId) : undefined
      if (!current || match.reviewRequired) return match
      return { ...match, sku: current.sku, name: current.name || match.name, price: current.price, stockStatus: current.stockStatus, stockQuantity: current.stockQuantity }
    })
  }
  let requirementMismatchNote: string | null = null

  if (requirements && /\bwaterproof\b/i.test(requirements)) {
    const waterproofMatches = matches.filter((m) =>
      /\b(waterproof|jsn-sr04t|ip6\d)\b/i.test(`${m.name} ${m.category}`),
    )
    if (waterproofMatches.length > 0) {
      matches = waterproofMatches
    } else if (matches.length > 0) {
      // Never silently substitute an ordinary non-waterproof sensor as waterproof.
      matches = []
      requirementMismatchNote =
        'No waterproof variant matched in the catalog. Do NOT recommend non-waterproof alternatives as waterproof.'
    }
  }

  if (matches.length === 0) {
    return {
      ok: true,
      data: {
        query,
        requirements: requirements || null,
        quantity,
        status: 'not_found',
        matches: [],
        confidence: 'none',
        clarificationRequired: true,
        note:
          requirementMismatchNote ||
          'Product not found in catalog. Do not invent a price or availability; offer to check with a human team member.',
      },
    }
  }

  const clarificationRequired = matches.length > 1
  const confidence = matches.length === 1 ? 'high' : 'medium'
  // Internal identifiers are useful for server-side matching and Core lookups,
  // but must never be exposed to the language model/customer transcript.
  const customerSafeMatches = matches.map(({ id: _id, sku: _sku, websiteProductId: _websiteProductId, ...match }) => match)

  return {
    ok: true,
    data: {
      query,
      requirements: requirements || null,
      quantity,
      status: 'found',
      confidence,
      clarificationRequired,
      matches: customerSafeMatches,
    },
  }
}
