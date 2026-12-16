/**
 * ELECTRODY Bridge — connects wacrm directly to ELECTRODY's live
 * Firebase backend (/api/elevenlabs-tool) and Gemini analyzer (/api/analyze).
 */

export type StockStatus = 'in_stock' | 'out_of_stock' | 'unknown' | 'not_found'

export interface CatalogMatch {
  id?: string
  sku: string
  name: string
  price: number | null
  inStock: boolean
  stockStatus: StockStatus
  stockQuantity: number | null
  category: string
}

export interface CatalogSearchResult {
  query: string
  status: 'found' | 'not_found'
  matches: CatalogMatch[]
}

export interface ElectrodyOrderSummary {
  orderId: string
  reference: string
  status: string
  paymentStatus: string
  customerName: string
  customerCollege: string
  customerMobile: string
  grandTotal: number
  discount: number
  itemsCount: number
  items: string
  createdAt: string | null
  aiLastDecision: string | null
  isQaTest?: boolean
  qaLabel?: string | null
}

function toolBaseUrl(): string {
  return (process.env.ELECTRODY_API_BASE || '').trim().replace(/\/+$/, '')
}

function toolSecret(): string {
  return process.env.ELEVENLABS_TOOL_SECRET || ''
}

export function getVendorPhones(): string[] {
  const raw = process.env.ELECTRODY_VENDOR_PHONES || process.env.ELECTRODY_VENDOR_PHONE || ''
  return raw
    .split(',')
    .map((p) => p.replace(/[^\d]/g, ''))
    .filter(Boolean)
}

export function getOwnerPhone(): string {
  return (process.env.ELECTRODY_OWNER_PHONE || '').replace(/[^\d]/g, '')
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
  return String(phone || '').replace(/[^\d]/g, '')
}

export function phonesMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  const da = normalizePhoneDigits(a)
  const db = normalizePhoneDigits(b)
  if (!da || !db) return false
  return da === db || da.slice(-10) === db.slice(-10)
}

async function callElectrodyTool<T = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<T | null> {
  const secret = toolSecret()
  const base = toolBaseUrl()
  if (!secret || !base) return null
  try {
    const resp = await fetch(`${base}/api/elevenlabs-tool`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-elevenlabs-secret': secret,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    })
    if (!resp.ok) return null
    return (await resp.json()) as T
  } catch {
    return null
  }
}

interface RawCatalogItem {
  id?: string
  sku?: string
  name?: string
  price?: number | string
  inStock?: boolean
  stockQuantity?: number | null
  category?: string
  enabled?: boolean
}

let catalogCache: { base: string; items: RawCatalogItem[]; expiresAt: number } | null = null

export function clearCatalogCache(): void {
  catalogCache = null
}

async function loadLiveCatalog(): Promise<RawCatalogItem[]> {
  const base = toolBaseUrl()
  // A removed or changed deployment target must not reuse another target's data.
  if (catalogCache?.base !== base) catalogCache = null
  if (!base) return []
  if (catalogCache && Date.now() < catalogCache.expiresAt) {
    return catalogCache.items
  }
  try {
    const resp = await fetch(`${base}/data/catalog_slim.json`, {
      signal: AbortSignal.timeout(4000),
    })
    if (!resp.ok) return catalogCache?.items ?? []
    const parsed = (await resp.json()) as RawCatalogItem[] | { products?: RawCatalogItem[] }
    const items = (Array.isArray(parsed) ? parsed : parsed?.products || []).filter(
      (p) => p && p.enabled !== false && Number(p.price) > 0,
    )
    if (items.length > 0) {
      catalogCache = { base, items, expiresAt: Date.now() + 15 * 60 * 1000 }
    }
    return items
  } catch {
    return catalogCache?.items ?? []
  }
}

/**
 * Supplementary hardware aliases appended to the original product name.
 * Never replaces the original name and never cross-links unrelated parts
 * (e.g. different motor drivers or different sensor families).
 */
const HARDWARE_SYNONYMS: Array<{ pattern: RegExp; aliases: string[] }> = [
  { pattern: /\besp[\s-]?32\b/i, aliases: ['esp32', 'esp-32'] },
  { pattern: /\besp[\s-]?8266\b/i, aliases: ['esp8266', 'esp-8266'] },
  { pattern: /\bwroom\b/i, aliases: ['esp32', 'wroom'] },
  { pattern: /\b(devkit|development board)\b/i, aliases: ['devkit', 'development board'] },
  { pattern: /\bnodemcu\b/i, aliases: ['nodemcu', 'development board'] },
  { pattern: /\bhc[\s-]?sr04\b/i, aliases: ['hc-sr04', 'ultrasonic sensor'] },
  { pattern: /\bus[\s-]?100\b/i, aliases: ['us-100', 'ultrasonic sensor'] },
  { pattern: /\bjsn[\s-]?sr04t\b/i, aliases: ['jsn-sr04t', 'waterproof ultrasonic sensor'] },
  { pattern: /\bds18b20\b/i, aliases: ['ds18b20', 'temperature sensor'] },
  { pattern: /\blm35\b/i, aliases: ['lm35', 'temperature sensor'] },
  { pattern: /\bdht(?:11|22)\b/i, aliases: ['temperature sensor', 'humidity sensor'] },
  { pattern: /\bmpu[\s-]?6050\b/i, aliases: ['mpu6050', 'accelerometer', 'gyro'] },
  { pattern: /\boled\b/i, aliases: ['oled', 'display'] },
]

/**
 * Normalize a hardware product name for search indexing while preserving the
 * full original product identity (model numbers, variants, identifiers).
 * Synonyms are appended as supplementary terms, never as replacements.
 */
export function normalizeHardwareName(name: string): string {
  const lower = name.toLowerCase().replace(/\s+/g, ' ').trim()
  if (!lower) return ''

  const extras = new Set<string>()
  for (const entry of HARDWARE_SYNONYMS) {
    if (entry.pattern.test(lower)) {
      for (const alias of entry.aliases) {
        if (!lower.includes(alias)) extras.add(alias)
      }
    }
  }

  return extras.size > 0 ? `${lower} ${Array.from(extras).join(' ')}` : lower
}

export function resolveStockStatus(item: {
  inStock?: unknown
  stockQuantity?: unknown
}): StockStatus {
  const qty = typeof item.stockQuantity === 'number' && Number.isFinite(item.stockQuantity)
    ? item.stockQuantity
    : null

  if (item.inStock === false || (qty !== null && qty <= 0)) {
    return 'out_of_stock'
  }
  if (item.inStock === true || (qty !== null && qty > 0)) {
    return 'in_stock'
  }
  return 'unknown'
}

function toCatalogMatch(p: RawCatalogItem, fallbackName = ''): CatalogMatch {
  const rawId = String(p.id || '').trim()
  const shortCode = rawId.includes('-')
    ? rawId.split('-').slice(1).join('-').slice(0, 8).toUpperCase()
    : rawId.slice(0, 8).toUpperCase()
  const numericPrice = Number(p.price)
  const price = Number.isFinite(numericPrice) && numericPrice > 0 ? numericPrice : null
  const stockQuantity =
    typeof p.stockQuantity === 'number' && Number.isFinite(p.stockQuantity)
      ? p.stockQuantity
      : null
  const stockStatus = resolveStockStatus({ inStock: p.inStock, stockQuantity })

  return {
    ...(rawId ? { id: rawId } : {}),
    sku: String(p.sku || (shortCode ? `ETD-${shortCode}` : rawId)),
    name: String(p.name || fallbackName),
    price,
    inStock: stockStatus === 'in_stock',
    stockStatus,
    stockQuantity,
    category: String(p.category || ''),
  }
}

function hasCameraMismatch(query: string, itemName: string): number {
  const queryLower = query.toLowerCase()
  const itemLower = itemName.toLowerCase()
  const queryIsAboutCamera = /\bcamera\b|\bcam\b/.test(queryLower)
  const itemIsCamera = /\bcamera\b|\bcam\b/.test(itemLower)
  if (queryIsAboutCamera && !itemIsCamera) {
    return 30
  }
  if (!queryIsAboutCamera && itemIsCamera) {
    return 20
  }
  return 0
}

export function matchCatalogItems(
  catalog: RawCatalogItem[],
  query: string,
  limit = 5,
): CatalogMatch[] {
  const cleaned = query
    .trim()
    .toLowerCase()
    .replace(/[?!.,;:()[\]{}'"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!cleaned || catalog.length === 0 || limit <= 0) return []

  const skuNeedle = cleaned.replace(/^etd\s*-\s*/i, '')
  // 1. Exact/substring SKU/id match (handles ETD-8RA0JRHU -> om-8RA0jrHuca92Ykrz5ahP)
  if (/^[a-z0-9]{6,}$/i.test(skuNeedle) && cleaned.startsWith('etd')) {
    const skuHits = catalog.filter((p) => {
      const idStr = `${p.id || ''} ${p.sku || ''}`.toLowerCase()
      return idStr.includes(skuNeedle)
    })
    if (skuHits.length > 0) {
      return skuHits.slice(0, limit).map((p) => {
        const match = toCatalogMatch(p, query)
        return {
          ...match,
          sku: p.sku ? String(p.sku) : `ETD-${skuNeedle.toUpperCase()}`,
        }
      })
    }
  }

  // 2. Term-scored search returning top-K candidates
  const terms = cleaned
    .split(/[\s,+/|]+/)
    .map((t) => t.replace(/^[^a-z0-9]+|[^a-z0-9]+$/gi, ''))
    .filter((t) => t.length >= 2)
  if (terms.length === 0) return []

  const scored: Array<{ item: RawCatalogItem; score: number }> = []
  for (const p of catalog) {
    const normalizedName = normalizeHardwareName(p.name || '')
    const hay = `${p.id || ''} ${p.sku || ''} ${normalizedName} ${p.category || ''}`.toLowerCase()
    let hits = 0
    for (const t of terms) {
      if (hay.includes(t)) hits++
    }
    if (hits === 0) continue

    const cameraPenalty = hasCameraMismatch(cleaned, p.name || '')
    const adjustedHits = hits - cameraPenalty
    if (adjustedHits <= 0) continue

    if (hits === terms.length || hits >= Math.ceil(terms.length * 0.6)) {
      const stockStatus = resolveStockStatus(p)
      const score =
        adjustedHits * 100 +
        (hits === terms.length ? 50 : 0) +
        (stockStatus === 'in_stock' ? 20 : 0) -
        String(p.name || '').length * 0.05
      scored.push({ item: p, score })
    }
  }

  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((s) => toCatalogMatch(s.item, query))
}

export async function searchCatalogMatches(
  query: string,
  limit = 5,
): Promise<CatalogSearchResult> {
  const trimmed = query.trim()
  if (!trimmed || limit <= 0) {
    return { query: trimmed, status: 'not_found', matches: [] }
  }

  const catalog = await loadLiveCatalog()
  if (catalog.length > 0) {
    const matches = matchCatalogItems(catalog, trimmed, limit)
    if (matches.length > 0) {
      return { query: trimmed, status: 'found', matches }
    }
  }

  const data = await callElectrodyTool<{ ok?: boolean; matches?: RawCatalogItem[] }>({
    action: 'check_catalog_stock',
    query: trimmed,
  })
  if (data?.ok && Array.isArray(data.matches) && data.matches.length > 0) {
    const matches = data.matches.slice(0, limit).map((m) => toCatalogMatch(m, trimmed))
    return { query: trimmed, status: 'found', matches }
  }

  return { query: trimmed, status: 'not_found', matches: [] }
}

export async function lookupCatalogMatches(
  query: string,
  limit = 5,
): Promise<CatalogMatch[]> {
  const res = await searchCatalogMatches(query, limit)
  return res.matches
}

export async function lookupCatalogPrice(query: string): Promise<CatalogMatch | null> {
  const res = await searchCatalogMatches(query, 1)
  return res.matches[0] ?? null
}

const EXACT_MODEL_PATTERNS: RegExp[] = [
  /\bETD\s*-\s*[A-Z0-9]{4,}\b/gi,
  /\bESP32[\s-]*(?:WROOM(?:[\s-]*32)?|S3|C3|CAM|DEVKIT(?:[\s-]*V\d+)?|NODEMCU)\b/gi,
  /\bESP8266(?:[\s-]*NODEMCU)?\b/gi,
  /\b(?:HC[\s-]*SR04|JSN[\s-]*SR04T|US[\s-]*100)\b/gi,
  /\b(?:L298N|TB6612FNG|TB6612|BTS7960|DRV8825|A4988)\b/gi,
  /\b(?:BME280|BMP280|DHT11|DHT22|DS18B20|LM35|MPU[\s-]*6050|MQ[\s-]?\d+|BH1750|INA219)\b/gi,
  /\b(?:ARDUINO\s+(?:UNO(?:\s+R\d)?|NANO|MEGA)|RASPBERRY\s+PI(?:\s+\d+)?)\b/gi,
  /\bwaterproof\s+(?:ultrasonic|temperature|ds18b20)\s*(?:sensor|probe)?\b/gi,
]

/**
 * Extract exact component model identifiers and modifiers from customer text
 * before any generic normalization runs.
 */
export function extractCatalogSearchQueries(text: string): string[] {
  const found = new Set<string>()
  for (const pattern of EXACT_MODEL_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const cleaned = match[0].replace(/\s+/g, ' ').trim()
      if (cleaned) found.add(cleaned)
    }
  }
  return Array.from(found)
}

export async function lookupOrdersInElectrody(query: string): Promise<ElectrodyOrderSummary[]> {
  const data = await callElectrodyTool<{ ok?: boolean; orders?: ElectrodyOrderSummary[] }>({
    action: 'lookup_order',
    query,
  })
  return data?.ok && Array.isArray(data.orders) ? data.orders : []
}

export async function lookupOrderInElectrody(query: string): Promise<ElectrodyOrderSummary | null> {
  return (await lookupOrdersInElectrody(query))[0] ?? null
}

export async function createOrderInElectrody(params: {
  customerName: string
  customerMobile: string
  college?: string
  items: Array<{ name: string; sku?: string; qty: number; price?: number }>
  note?: string
  deliveryNote?: string
  isQaTest?: boolean
  qaLabel?: string
  idempotencyKey: string
  discountPercent?: number
}): Promise<{ ok: boolean; orderId?: string; reference?: string; grandTotal?: number; status?: string; createdAt?: string } | null> {
  return callElectrodyTool({
    action: 'create_order',
    customer_name: params.customerName,
    customer_mobile: params.customerMobile,
    college: params.college || '',
    items: params.items,
    note: params.note || 'Created via WhatsApp CRM',
    delivery_note: params.deliveryNote || '',
    is_qa_test: params.isQaTest === true,
    ...(params.qaLabel ? { qa_label: params.qaLabel } : {}),
    idempotency_key: params.idempotencyKey,
    discount_percent: params.discountPercent || 0,
  })
}

export async function updateOrderInElectrody(params: {
  reference: string
  status?: 'confirmed' | 'packed' | 'dispatched' | 'delivered' | 'cancelled'
  hold?: boolean
  decision?: string
  note?: string
  discountPercent?: number
}): Promise<{ ok: boolean; reference?: string } | null> {
  return callElectrodyTool({
    action: 'update_order_decision',
    reference: params.reference,
    status: params.status,
    hold: params.hold,
    decision: params.decision,
    note: params.note,
    discount_percent: params.discountPercent,
  })
}

export async function makeBillInElectrody(reference: string): Promise<{
  ok: boolean
  invoiceNo?: string
  grandTotal?: number
  reference?: string
} | null> {
  return callElectrodyTool({
    action: 'make_bill',
    reference,
  })
}

/**
 * Parse vendor quote lines like:
 *   "Arduino Uno - 320, OLED - 180" or "ESP32 x2 @ 280"
 */
export function parseVendorQuoteLines(text: string): Array<{ name: string; unitPrice: number }> {
  const lines = String(text || '')
    .split(/\n|;/)
    .map((l) => l.trim())
    .filter(Boolean)

  const parsed: Array<{ name: string; unitPrice: number }> = []
  for (const line of lines) {
    const m = line.match(/^(.*?)\s*[-:@=]\s*(?:rs\.?|inr|₹)?\s*(\d+(?:\.\d+)?)/i)
    if (m) {
      const name = m[1].replace(/\s*x\s*\d+$/i, '').trim()
      const unitPrice = Number(m[2])
      if (name && Number.isFinite(unitPrice) && unitPrice > 0) {
        parsed.push({ name, unitPrice })
      }
    }
  }
  return parsed
}
