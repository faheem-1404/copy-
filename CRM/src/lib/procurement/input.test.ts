import { describe, expect, it } from 'vitest'
import { parseProcurementCommand } from './input'

const id = '00000000-0000-4000-8000-000000000001'
const parse = (action: string, data: Record<string, unknown>) => parseProcurementCommand({ action, data, requestId: id })

describe('procurement workflow inputs', () => {
  it('uses the stored BOM version instead of accepting client-supplied lines for conversation RFQs', () => {
    const command = parse('create_rfq', { vendorId: id, title: 'Parts', conversationId: id, bomVersion: 2, items: [{ name: 'Untrusted', quantity: 50 }] })
    expect(command?.data).toEqual({ vendorId: id, title: 'Parts', conversationId: id, bomVersion: 2 })
  })

  it('preserves a vendor’s zero availability and missing price as separate states', () => {
    const command = parse('record_response', { rfqId: id, version: 1, evidence: 'Supplier reply', lines: [{ line: 0, availableQuantity: 0 }] })
    expect(command?.data.lines).toEqual([{ line: 0, availableQuantity: 0, unitPrice: null }])
  })

  it('rejects duplicate response lines, negative prices and fractional receipt quantities', () => {
    const line = { line: 0, availableQuantity: 1, unitPrice: 12.34 }
    const response = { rfqId: id, version: 1, evidence: 'Supplier email' }
    expect(parse('record_response', { ...response, lines: [line, line] })).toBeNull()
    expect(parse('record_response', { ...response, lines: [{ ...line, unitPrice: -1 }] })).toBeNull()
    expect(parse('receive', { purchaseId: id, quantities: { 0: 1.5 } })).toBeNull()
  })

  it('rejects actions that imply sending or placing a supplier order', () => {
    expect(parse('send_rfq', { rfqId: id, version: 1 })).toBeNull()
    expect(parse('place_order', { purchaseId: id })).toBeNull()
  })
})
