import type { SupabaseClient } from '@supabase/supabase-js'

export type CatalogIdentityMatch = {
  masterProductId: string
  name: string
  websiteProductId: string | null
  sku: string | null
  category: string | null
  matchReason: 'master_product_id' | 'website_product_id' | 'sku' | 'approved_alias' | 'technical_model' | 'product_name' | 'fuzzy_candidate'
  confidence: 'high' | 'medium'
  reviewRequired: boolean
  price: null
  stockStatus: 'unknown'
}

type Row = Record<string, unknown>
type CatalogRows = { products: Row[]; mappings: Row[] }
export type CatalogSearchSession = { rows: Map<string, Promise<CatalogRows>>; deadlineAt: number }
export function createCatalogSearchSession(): CatalogSearchSession { return { rows: new Map(), deadlineAt: Date.now() + 8_000 } }
export class CatalogSearchTimeoutError extends Error {
  constructor() { super('Catalogue lookup exceeded its reply time budget') }
}

async function withinSearchBudget<T>(work: Promise<T>, session?: CatalogSearchSession): Promise<T> {
  if (!session) return work
  const remaining = session.deadlineAt - Date.now()
  if (remaining <= 0) throw new CatalogSearchTimeoutError()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new CatalogSearchTimeoutError()), remaining)
    })])
  } finally {
    if (timer) clearTimeout(timer)
  }
}
const SEARCH_PAGE_SIZE = 500
const SEARCH_MAX_ROWS = 10_000

const normalize = (value: unknown) => String(value ?? '').toLocaleLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
const escapeLike = (value: string) => value.replace(/[\\%_]/g, '\\$&')
const exact = (value: unknown, query: string) => normalize(value) === normalize(query)

async function readAccountRows(
  queryForPage: () => ReturnType<SupabaseClient['from']>,
  table: string,
  accountId: string,
  orderColumn: string,
): Promise<Row[]> {
  const rows: Row[] = []
  for (let offset = 0; offset < SEARCH_MAX_ROWS; offset += SEARCH_PAGE_SIZE) {
    const { data, error } = await queryForPage()
      .select('*')
      .eq('account_id', accountId)
      .order(orderColumn, { ascending: true })
      .range(offset, offset + SEARCH_PAGE_SIZE - 1)
    if (error) throw new Error(`Workbook ${table} search failed`)
    const page = (data ?? []) as Row[]
    rows.push(...page)
    if (page.length < SEARCH_PAGE_SIZE) return rows
  }
  throw new Error(`Workbook ${table} exceeds the ${SEARCH_MAX_ROWS} row search safety limit`)
}
function editSimilarity(a: string, b: string) {
  if (!a || !b) return 0
  const previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = previous[0]
    previous[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = previous[j]
      previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (a[i - 1] === b[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length)
}

/** Workbook identity search. It never supplies customer prices or live stock. */
export async function searchWorkbookCatalog(db: SupabaseClient, accountId: string, rawQuery: string, limit = 5, session?: CatalogSearchSession) {
  const query = rawQuery.trim().slice(0, 160)
  if (!query || !accountId) return { status: 'not_found' as const, matches: [] as CatalogIdentityMatch[] }
  if (session && session.deadlineAt <= Date.now()) throw new CatalogSearchTimeoutError()
  const safeLimit = Math.min(8, Math.max(1, limit))

  let rows = session?.rows.get(accountId)
  if (!rows) {
    rows = Promise.all([
      readAccountRows(() => db.from('crm_master_products'), 'products', accountId, 'master_product_id'),
      readAccountRows(() => db.from('crm_website_product_mappings'), 'website mappings', accountId, 'website_product_id'),
    ]).then(([products, mappings]) => ({ products, mappings }))
    session?.rows.set(accountId, rows)
  }
  const [{ products, mappings }, skusResult, aliasesResult] = await withinSearchBudget(Promise.all([
    rows,
    db.from('crm_product_sku_mappings').select('master_product_id,original_sku,mapping_status').eq('account_id', accountId).ilike('original_sku', escapeLike(query)).limit(30),
    db.from('crm_product_aliases').select('master_product_id,alias,approval_status').eq('account_id', accountId).ilike('alias', `%${escapeLike(query)}%`).limit(60),
  ]), session)
  if (skusResult.error || aliasesResult.error) throw new Error('Workbook catalog search failed')

  const skus = (skusResult.data ?? []) as Row[]
  const aliases = (aliasesResult.data ?? []) as Row[]
  const productById = new Map(products.map((p) => [String(p.master_product_id), p]))
  const explicitlyDisabledMasterIds = new Set<string>()
  for (const mapping of mappings) {
    if (mapping.is_enabled === false) {
      const id = mapping.approved_master_product_id ?? mapping.candidate_master_product_id
      if (id) explicitlyDisabledMasterIds.add(String(id))
    }
  }

  const approvedWeb = new Map<string, string>()
  for (const mapping of mappings) {
    if (mapping.is_approved === true && mapping.is_enabled === true && mapping.approved_master_product_id) {
      approvedWeb.set(String(mapping.approved_master_product_id), String(mapping.website_product_id))
    }
  }

  const candidates: Array<{ id: string; reason: CatalogIdentityMatch['matchReason']; confidence: CatalogIdentityMatch['confidence']; review: boolean; matchedSku: string | null }> = []
  // Customer-facing search only returns approved, enabled website mappings.
  // Pending, unmapped, and disabled products must not appear as purchasable results.
  const add = (id: unknown, reason: CatalogIdentityMatch['matchReason'], confidence: CatalogIdentityMatch['confidence'], review = false, matchedSku: string | null = null) => {
    if (explicitlyDisabledMasterIds.has(String(id))) return
    if (!id || !productById.has(String(id)) || candidates.some((c) => c.id === String(id))) return
    candidates.push({ id: String(id), reason, confidence, review, matchedSku })
  }

  // Priority order: SKU, website ID, master ID, approved alias, normalized name.
  for (const sku of skus) if (exact(sku.original_sku, query)) {
    // SKU source rows have no independent approval flag; only trust them when
    // the same master identity already has an enabled, approved Core mapping.
    const isMapped = approvedWeb.has(String(sku.master_product_id))
    add(sku.master_product_id, 'sku', isMapped ? 'high' : 'medium', !isMapped, String(sku.original_sku))
  }
  for (const mapping of mappings) if (exact(mapping.website_product_id, query)) {
    const approvedId = mapping.is_approved === true && mapping.is_enabled === true ? mapping.approved_master_product_id : null
    add(approvedId ?? mapping.candidate_master_product_id, 'website_product_id', 'high', !approvedId)
  }
  for (const product of products) if (exact(product.master_product_id, query)) add(product.master_product_id, 'master_product_id', 'high')
  for (const alias of aliases) if (exact(alias.alias, query)) {
    const isApproved = /^(approved|verified|owner approved)$/i.test(String(alias.approval_status ?? '').trim())
    if (isApproved) add(alias.master_product_id, 'approved_alias', 'high')
  }

  const modelKeys = ['Model', 'Model Number', 'Technical Model', 'Part Number', 'Manufacturer Part Number']
  for (const product of products) {
    const source = (product.source_record && typeof product.source_record === 'object' ? product.source_record : {}) as Row
    if (modelKeys.some((key) => exact(source[key], query))) add(product.master_product_id, 'technical_model', 'high', !approvedWeb.has(String(product.master_product_id)))
  }

  const nq = normalize(query)
  for (const product of products) {
    if (normalize(product.standardised_name).includes(nq)) add(product.master_product_id, 'product_name', 'medium')
  }

  // An unapproved alias is only a review candidate, never a trusted identity.
  if (!candidates.length) {
    for (const alias of aliases) if (normalize(alias.alias).includes(nq)) add(alias.master_product_id, 'approved_alias', 'medium', true)
  }
  if (!candidates.length && nq.length >= 5) {
    for (const product of products) {
      const source = (product.source_record && typeof product.source_record === 'object' ? product.source_record : {}) as Row
      const haystack = [product.standardised_name, ...modelKeys.map((key) => source[key]), source['Original Product Names']]
        .filter(Boolean).map(normalize)
      if (haystack.some((value) => value.length >= 5 && editSimilarity(nq, value) >= 0.82)) {
        add(product.master_product_id, 'fuzzy_candidate', 'medium', true)
      }
    }
  }

  const matches = candidates.slice(0, safeLimit).flatMap((candidate) => {
    const product = productById.get(candidate.id)
    if (!product) return []
    const source = (product.source_record && typeof product.source_record === 'object' ? product.source_record : {}) as Row
    const websiteProductId = approvedWeb.get(candidate.id) ?? null
    const sku = candidate.matchedSku ?? (String(source['Original SKUs'] ?? '').split(/[;,\n]/).map((v) => v.trim()).filter(Boolean)[0] ?? null)
    return [{
      masterProductId: candidate.id,
      name: String(product.standardised_name ?? 'Unnamed product'),
      websiteProductId,
      sku,
      category: String(source['Category'] ?? source['Product Category'] ?? '') || null,
      matchReason: candidate.reason,
      confidence: candidate.confidence,
      reviewRequired: candidate.review || !websiteProductId,
      price: null,
      stockStatus: 'unknown' as const,
    }]
  })
  return { status: matches.length ? 'found' as const : 'not_found' as const, matches }
}
