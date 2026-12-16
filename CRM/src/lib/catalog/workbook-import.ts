import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'

export interface WorkbookImportBatch {
  version: string
  products: Array<Record<string, unknown>>
  aliases: Array<Record<string, unknown>>
  skuMappings: Array<Record<string, unknown>>
  variants: Array<Record<string, unknown>>
  mappings: Array<Record<string, unknown>>
  report: {
    checksum: string
    totalRowsProcessed: number
    productsProcessed: number
    duplicateProductIds: number
    invalidRows: number
    approvedMappings: number
    unapprovedMappings: number
    disabledProducts: number
    foreignKeyViolations: number
    missingWebsiteMappings: number
  }
}

function rows(sheet: XLSX.WorkSheet | undefined, required: string[], name: string) {
  if (!sheet) throw new Error(`Workbook sheet is missing: ${name}`)
  const values = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null, raw: true })
  const headers = new Set(values.length ? Object.keys(values[0]) : [])
  const missing = required.filter((header) => !headers.has(header))
  if (missing.length) throw new Error(`Workbook sheet ${name} is missing required columns`)
  return values
}

function text(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  return String(value).trim() || null
}

function yes(value: unknown): boolean {
  return String(value ?? '').trim().toLowerCase() === 'yes'
}

/** Parse only identity and governance sheets. Snapshot and supplier prices are retained
 * as source records but are never exposed as quote prices by this importer. */
export function parseElectrodyWorkbook(buffer: Buffer): WorkbookImportBatch {
  const workbook = XLSX.read(buffer, { type: 'buffer', cellDates: false })
  const productsRaw = rows(workbook.Sheets.Master_Product_Catalog, ['Master Product ID', 'Standardised Product Name', 'Original SKUs', 'Original Product Names', 'Source Reference'], 'Master_Product_Catalog')
  const aliasesRaw = rows(workbook.Sheets.Product_Aliases, ['Master Product ID', 'Alias', 'Alias Type', 'Approval Status', 'Source Reference'], 'Product_Aliases')
  const skusRaw = rows(workbook.Sheets.SKU_Mapping, ['Master Product ID', 'Original SKU', 'SKU Source', 'Mapping Status', 'Source Reference'], 'SKU_Mapping')
  const variantsRaw = rows(workbook.Sheets.Product_Variants, ['Master Product ID', 'Variant', 'Variant Review Status', 'Source Reference'], 'Product_Variants')
  const mappingsRaw = rows(workbook.Sheets.Website_Product_Mapping, ['Website Product ID', 'Candidate Master Product ID', 'Approved Master Product ID', 'Product Enabled Status', 'Product Identity Match Status', 'Manual Approval Status', 'Source Reference'], 'Website_Product_Mapping')

  const seen = new Set<string>()
  let duplicateProductIds = 0
  let invalidRows = 0
  const products = productsRaw.flatMap((row) => {
    const id = text(row['Master Product ID'])
    const name = text(row['Standardised Product Name'])
    if (!id || !name) { invalidRows++; return [] }
    if (seen.has(id)) { duplicateProductIds++; return [] }
    seen.add(id)
    return [{ master_product_id: id, standardised_name: name, source_reference: text(row['Source Reference']), source_record: row }]
  })

  const aliases = aliasesRaw.flatMap((row, rowIndex) => {
    const id = text(row['Master Product ID'])
    const alias = text(row.Alias)
    if (!id || !alias) { invalidRows++; return [] }
    return [{ master_product_id: id, alias, alias_type: text(row['Alias Type']), approval_status: text(row['Approval Status']), source_reference: text(row['Source Reference']) ?? '', source_row_number: rowIndex + 2, source_record: row }]
  })

  const skuMappings = skusRaw.flatMap((row, rowIndex) => {
    const id = text(row['Master Product ID'])
    const sku = text(row['Original SKU'])
    if (!id || !sku) { invalidRows++; return [] }
    return [{ master_product_id: id, original_sku: sku, sku_source: text(row['SKU Source']), mapping_status: text(row['Mapping Status']), source_reference: text(row['Source Reference']) ?? '', source_row_number: rowIndex + 2, source_record: row }]
  })

  const variants = variantsRaw.flatMap((row, rowIndex) => {
    const id = text(row['Master Product ID'])
    const variant = text(row.Variant)
    if (!id || !variant) { invalidRows++; return [] }
    return [{ master_product_id: id, variant, review_status: text(row['Variant Review Status']), source_reference: text(row['Source Reference']), source_row_number: rowIndex + 2, source_record: row }]
  })

  const productIds = new Set(products.map((product) => String(product.master_product_id)))
  let foreignKeyViolations = 0
  for (const row of [...aliases, ...skuMappings, ...variants]) {
    if (!productIds.has(String(row.master_product_id))) foreignKeyViolations++
  }
  let approvedMappings = 0
  let disabledProducts = 0
  const seenWebsiteIds = new Set<string>()
  const mappings = mappingsRaw.flatMap((row) => {
    const websiteId = text(row['Website Product ID'])
    if (!websiteId) { invalidRows++; return [] }
    if (seenWebsiteIds.has(websiteId)) throw new Error(`Duplicate Website Product ID: ${websiteId}`)
    seenWebsiteIds.add(websiteId)
    const approvedId = text(row['Approved Master Product ID'])
    const candidateId = text(row['Candidate Master Product ID'])
    const manualStatus = text(row['Manual Approval Status'])
    const isApproved = Boolean(approvedId) && manualStatus?.startsWith('Approved crosswalk') === true
    if (candidateId && !productIds.has(candidateId)) foreignKeyViolations++
    if (approvedId && !productIds.has(approvedId)) foreignKeyViolations++
    const enabled = yes(row['Product Enabled Status'])
    if (!enabled) disabledProducts++
    // Only import explicitly approved website identities. Unapproved/pending
    // rows are deliberately excluded from CRM until the owner manually verifies
    // them in the source workbook; they are never auto-approved here.
    if (!isApproved) return []
    approvedMappings++
    return [{ website_product_id: websiteId, candidate_master_product_id: candidateId, approved_master_product_id: approvedId, mapping_classification: text(row['Product Identity Match Status']), manual_approval_status: manualStatus, is_approved: true, is_enabled: enabled, source_reference: text(row['Source Reference']), source_record: row }]
  })

  const checksum = createHash('sha256').update(buffer).digest('hex')
  const mappedMasterIds = new Set(mappings.flatMap((mapping) => [mapping.candidate_master_product_id, mapping.approved_master_product_id].filter(Boolean)))
  const missingWebsiteMappings = products.filter((product) => !mappedMasterIds.has(String(product.master_product_id))).length
  if (duplicateProductIds > 0) throw new Error(`Workbook contains ${duplicateProductIds} duplicate Master Product IDs`)
  if (invalidRows > 0) throw new Error(`Workbook contains ${invalidRows} invalid identity rows`)
  if (foreignKeyViolations > 0) throw new Error(`Workbook contains ${foreignKeyViolations} invalid Master Product references`)
  return {
    version: checksum,
    products,
    aliases,
    mappings,
    report: { checksum, totalRowsProcessed: productsRaw.length + aliasesRaw.length + skusRaw.length + variantsRaw.length + mappingsRaw.length, productsProcessed: products.length, duplicateProductIds, invalidRows, approvedMappings, unapprovedMappings: 0, disabledProducts, foreignKeyViolations, missingWebsiteMappings },
    skuMappings,
    variants,
  }
}
