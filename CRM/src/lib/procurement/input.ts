import { isUuid } from '@/lib/api/v1/pagination'

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const text = (value: unknown, max: number) => typeof value === 'string' && value.trim() && value.trim().length <= max
  ? value.trim() : null
const uuid = (value: unknown): value is string => typeof value === 'string' && isUuid(value)
const integer = (value: unknown, min = 1, max = 2_147_483_647): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

export const adminActions = new Set(['save_vendor', 'approve', 'reject', 'record_order'])

export function parseProcurementCommand(body: unknown): { requestId: string; action: string; data: Record<string, unknown> } | null {
  if (!object(body) || !uuid(body.requestId) || typeof body.action !== 'string' || !object(body.data)) return null
  const { action, requestId, data } = body
  const result = (fields: Record<string, unknown>) => ({ requestId, action, data: fields })
  switch (action) {
    case 'save_vendor': {
      const name = text(data.name, 160)
      const contactName = text(data.contactName, 160)
      const email = text(data.email, 254)
      const phone = text(data.phone, 32)
      if (!name || (data.id != null && !uuid(data.id)) || (data.contactName && !contactName) ||
          (data.email && (!email || !/^[^@\s]+@[^@\s.]+(?:\.[^@\s.]+)+$/.test(email))) ||
          (data.phone && (!phone || !/^\+?[0-9() .-]{5,32}$/.test(phone)))) return null
      return result({ id: data.id, name, contactName, email, phone })
    }
    case 'create_rfq':
    case 'revise_rfq': {
      const creating = action === 'create_rfq'
      const title = text(data.title, 160)
      if (creating ? !title || !uuid(data.vendorId) : !uuid(data.rfqId) || !integer(data.expectedVersion)) return null
      if (creating && data.conversationId != null) {
        if (!uuid(data.conversationId) || !integer(data.bomVersion)) return null
        return result({ title, vendorId: data.vendorId, conversationId: data.conversationId, bomVersion: data.bomVersion })
      }
      if (!Array.isArray(data.items) || data.items.length < 1 || data.items.length > 30) return null
      const items = []
      for (const item of data.items) {
        if (!object(item) || !integer(item.quantity, 1, 999) || !text(item.name, 160) || (item.sku && !text(item.sku, 160))) return null
        items.push({ name: text(item.name, 160), sku: text(item.sku, 160), quantity: item.quantity })
      }
      return result(creating ? { vendorId: data.vendorId, title, items } : { rfqId: data.rfqId, expectedVersion: data.expectedVersion, items })
    }
    case 'record_sent':
      return uuid(data.rfqId) && integer(data.version) ? result({ rfqId: data.rfqId, version: data.version }) : null
    case 'record_response': {
      const evidence = text(data.evidence, 4000)
      if (!uuid(data.rfqId) || !integer(data.version) || !evidence || !Array.isArray(data.lines) || !data.lines.length || data.lines.length > 30) return null
      const lines = []
      const seen = new Set<number>()
      for (const line of data.lines) {
        if (!object(line) || !integer(line.line, 0, 29) || seen.has(line.line) ||
            !integer(line.availableQuantity, 0, 999) ||
            (line.unitPrice != null && (typeof line.unitPrice !== 'number' ||
              !Number.isFinite(line.unitPrice) || line.unitPrice < 0 || line.unitPrice > 10_000_000 ||
              Math.abs(Math.round(line.unitPrice * 100) - line.unitPrice * 100) > 0.0001))) return null
        seen.add(line.line)
        lines.push({ line: line.line, availableQuantity: line.availableQuantity, unitPrice: line.unitPrice ?? null })
      }
      return result({ rfqId: data.rfqId, version: data.version, evidence, lines })
    }
    case 'request_purchase':
      return uuid(data.responseId) ? result({ responseId: data.responseId }) : null
    case 'approve':
    case 'reject':
      return uuid(data.purchaseId) ? result({ purchaseId: data.purchaseId }) : null
    case 'record_order': {
      const reference = text(data.reference, 160)
      return uuid(data.purchaseId) && reference ? result({ purchaseId: data.purchaseId, reference }) : null
    }
    case 'receive': {
      if (!uuid(data.purchaseId) || !object(data.quantities)) return null
      const quantities = Object.entries(data.quantities)
      if (!quantities.length || quantities.some(([line, quantity]) => !/^(?:[0-9]|[12][0-9])$/.test(line) || !integer(quantity, 1, 999))) return null
      return result({ purchaseId: data.purchaseId, quantities: Object.fromEntries(quantities) })
    }
    default:
      return null
  }
}
