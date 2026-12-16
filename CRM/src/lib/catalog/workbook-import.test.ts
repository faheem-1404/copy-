import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { parseElectrodyWorkbook } from './workbook-import'

function workbookBuffer() {
  const workbook = XLSX.utils.book_new()
  const add = (name: string, data: Record<string, unknown>[]) =>
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet(data), name)
  add('Master_Product_Catalog', [{
    'Master Product ID': 'MP-1',
    'Standardised Product Name': 'ESP32 DevKit',
    'Original SKUs': 'E32',
    'Original Product Names': 'ESP-32 Board',
    'Source Reference': 'catalog.csv:2',
    'Approved Selling Price (INR)': 999,
  }])
  add('Product_Aliases', [{ 'Master Product ID': 'MP-1', Alias: 'ESP-32', 'Alias Type': 'SKU alias', 'Approval Status': 'Approved', 'Source Reference': 'aliases.csv:2' }])
  add('SKU_Mapping', [{ 'Master Product ID': 'MP-1', 'Original SKU': 'E32', 'SKU Source': 'site', 'Mapping Status': 'Exact', 'Source Reference': 'sku.csv:2' }])
  add('Product_Variants', [{ 'Master Product ID': 'MP-1', Variant: '30-pin', 'Variant Review Status': 'Pending review', 'Source Reference': 'variants.csv:2' }])
  add('Website_Product_Mapping', [
    { 'Website Product ID': 'web-1', 'Candidate Master Product ID': 'MP-1', 'Approved Master Product ID': 'MP-1', 'Product Enabled Status': 'Yes', 'Product Identity Match Status': 'Exact', 'Manual Approval Status': 'Approved crosswalk only', 'Source Reference': 'site.csv:2' },
    { 'Website Product ID': 'web-2', 'Candidate Master Product ID': 'MP-1', 'Approved Master Product ID': 'MP-1', 'Product Enabled Status': 'No', 'Product Identity Match Status': 'Pending duplicate review', 'Manual Approval Status': 'Not approved', 'Source Reference': 'site.csv:3' },
  ])
  return XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
}

describe('parseElectrodyWorkbook', () => {
  it('preserves workbook identity records and keeps approval separate from candidates', () => {
    const result = parseElectrodyWorkbook(workbookBuffer())
    expect(result.products[0].master_product_id).toBe('MP-1')
    expect(result.products[0].source_record).toMatchObject({ 'Original SKUs': 'E32' })
    expect(result.aliases[0].alias).toBe('ESP-32')
    expect(result.skuMappings[0].original_sku).toBe('E32')
    expect(result.variants[0]).toMatchObject({ variant: '30-pin', review_status: 'Pending review' })
    expect(result.mappings).toHaveLength(1)
    expect(result.mappings[0]).toMatchObject({ candidate_master_product_id: 'MP-1', approved_master_product_id: 'MP-1', is_approved: true, is_enabled: true })
    // Pending/unapproved website identities are intentionally excluded from
    // the CRM import; the owner will verify them manually in the workbook.
    expect(result.mappings.some((mapping) => mapping.website_product_id === 'web-2')).toBe(false)
    expect(result.report.approvedMappings).toBe(1)
    expect(result.report.unapprovedMappings).toBe(0)
    expect(result.report.foreignKeyViolations).toBe(0)
    expect(result.report.disabledProducts).toBe(1)
    expect(result.report.missingWebsiteMappings).toBe(0)
    expect(result.version).toMatch(/^[a-f0-9]{64}$/)
  })

  it('rejects workbooks with missing required sheets or columns', () => {
    const workbook = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([{ bad: true }]), 'Master_Product_Catalog')
    expect(() => parseElectrodyWorkbook(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer)).toThrow(/missing required columns/)
  })
})
