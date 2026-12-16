import { describe, expect, it } from 'vitest'
import { CatalogSearchTimeoutError, createCatalogSearchSession, searchWorkbookCatalog } from './search'

function createDb() {
  const products = [
    { master_product_id: 'MP-100', standardised_name: 'ESP32 Development Board', source_record: { 'Original SKUs': 'ETD-ESP32' } },
    { master_product_id: 'MP-200', standardised_name: 'Ultrasonic Sensor', source_record: {} },
  ]
  const tables: Record<string, Array<Record<string, unknown>>> = {
    crm_master_products: products,
    crm_website_product_mappings: [
      { website_product_id: '812', approved_master_product_id: 'MP-100', candidate_master_product_id: 'MP-100', is_approved: true, is_enabled: true },
      { website_product_id: '813', approved_master_product_id: null, candidate_master_product_id: 'MP-200', is_approved: false, is_enabled: true },
    ],
    crm_product_sku_mappings: [
      { master_product_id: 'MP-100', original_sku: 'ETD-ESP32', mapping_status: 'verified' },
    ],
    crm_product_aliases: [
      { master_product_id: 'MP-100', alias: 'ESP32 Devkit', approval_status: 'Approved' },
      { master_product_id: 'MP-200', alias: 'waterproof ultrasonic', approval_status: 'Pending review' },
    ],
  }
  const db = {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = []
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: (key: string, value: unknown) => { filters.push([key, value]); return chain },
        ilike: (key: string, value: unknown) => { filters.push([key, value]); return chain },
        order: () => chain,
        range: async (from: number, to: number) => {
          const accountFilter = filters.find(([key]) => key === 'account_id')
          if (accountFilter?.[1] !== 'account-1') throw new Error('Missing account isolation')
          return { data: (tables[table] ?? []).slice(from, to + 1), error: null }
        },
        limit: async () => {
          const accountFilter = filters.find(([key]) => key === 'account_id')
          if (accountFilter?.[1] !== 'account-1') throw new Error('Missing account isolation')
          let data = tables[table] ?? []
          const ilike = filters.find(([key]) => key === 'original_sku')
          if (ilike) data = data.filter((row) => String(row.original_sku).toLowerCase() === String(ilike[1]).toLowerCase())
          const aliasSearch = filters.find(([key]) => key === 'alias')
          if (aliasSearch) {
            const needle = String(aliasSearch[1]).replaceAll('%', '').toLowerCase()
            data = data.filter((row) => String(row.alias).toLowerCase().includes(needle))
          }
          return { data, error: null }
        },
      }
      return chain
    },
  }
  return db
}

describe('searchWorkbookCatalog', () => {
  it('stops an AI search when its shared reply budget has expired', async () => {
    const session = createCatalogSearchSession()
    session.deadlineAt = Date.now() - 1
    await expect(searchWorkbookCatalog(createDb() as never, 'account-1', 'ESP32', 5, session))
      .rejects.toBeInstanceOf(CatalogSearchTimeoutError)
  })
  it('reuses the same account snapshot only within one explicit AI search session', async () => {
    const db = createDb()
    const originalFrom = db.from
    const reads: string[] = []
    db.from = (table: string) => { reads.push(table); return originalFrom(table) }
    const session = createCatalogSearchSession()
    await searchWorkbookCatalog(db as never, 'account-1', 'ESP32', 5, session)
    await searchWorkbookCatalog(db as never, 'account-1', 'ETD-ESP32', 5, session)
    expect(reads.filter((table) => table === 'crm_master_products')).toHaveLength(1)
    expect(reads.filter((table) => table === 'crm_website_product_mappings')).toHaveLength(1)
    await searchWorkbookCatalog(db as never, 'account-1', 'ESP32', 5, createCatalogSearchSession())
    expect(reads.filter((table) => table === 'crm_master_products')).toHaveLength(2)
  })
  it('resolves exact SKU and approved website identity without exposing workbook prices', async () => {
    const result = await searchWorkbookCatalog(createDb() as never, 'account-1', 'ETD-ESP32')
    expect(result.matches[0]).toMatchObject({ masterProductId: 'MP-100', sku: 'ETD-ESP32', websiteProductId: '812', matchReason: 'sku', price: null, stockStatus: 'unknown', reviewRequired: false })
  })

  it('returns an unapproved website mapping only as a review-required candidate', async () => {
    const result = await searchWorkbookCatalog(createDb() as never, 'account-1', '813')
    expect(result.matches[0]).toMatchObject({ masterProductId: 'MP-200', matchReason: 'website_product_id', reviewRequired: true, websiteProductId: null })
  })

  it('does not accept pending aliases as trusted matches', async () => {
    const result = await searchWorkbookCatalog(createDb() as never, 'account-1', 'waterproof ultrasonic')
    expect(result.matches[0]).toMatchObject({ masterProductId: 'MP-200', reviewRequired: true })
  })

  it('reads later catalog pages instead of silently missing products past the API page cap', async () => {
    const db = createDb() as { from: (table: string) => unknown }
    const originalFrom = db.from
    db.from = (table: string) => {
      const query = originalFrom(table) as Record<string, (...args: unknown[]) => unknown>
      if (table !== 'crm_master_products') return query
      // Add enough rows to force a second page while preserving the normal query chain.
      const rows = Array.from({ length: 510 }, (_, index) => ({
        master_product_id: `MP-${String(index).padStart(4, '0')}`,
        standardised_name: `Product ${index}`,
        source_record: {},
      }))
      rows[509] = { master_product_id: 'MP-LATE', standardised_name: 'Late Page Product', source_record: {} }
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
      }
      return chain
    }
    const result = await searchWorkbookCatalog(db as never, 'account-1', 'MP-LATE')
    expect(result.matches[0]?.masterProductId).toBe('MP-LATE')
  })
})
