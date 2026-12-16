import { syncOrder, OrderSyncStatus } from '@/lib/sync/order-sync'
import { createHash } from 'node:crypto'
import { searchWorkbookCatalog } from '@/lib/catalog/search'
import { getCoreLiveProducts } from '@/lib/catalog/core-live'
import { createOrderInElectrody, lookupOrderInElectrody } from '@/lib/ai/electrody-bridge'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const CREATE_ORDER_TOOL_DEF: ToolDefinition = {
  
  name: 'create_order',
  description: 'Create an ELECTRODY order in Firebase only after the customer explicitly confirms in their latest message and every requested item has one approved identity, a current live price, and sufficient verified stock. Never create an order with unresolved lines or guessed prices.',
  parameters: {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        description: 'The complete customer-approved order lines. Each item must identify one exact catalogue product and requested quantity.',
        items: { type: 'object', properties: { name: { type: 'string' }, quantity: { type: 'integer' } }, required: ['name', 'quantity'], additionalProperties: false },
      },
      delivery_note: { type: 'string', description: 'Customer-provided delivery instructions; do not imply a slot is confirmed.' },
      qa_test: { type: 'boolean', description: 'Internal controlled QA order only. Must never be used for customer orders.' },
    },
    required: ['items'],
    additionalProperties: false,
  },
}

function latestMessageExplicitlyConfirms(message: string): boolean {
  const text = message.trim().toLowerCase()
  return /\b(confirm|place|book|proceed|order it|go ahead)\b/.test(text) &&
    !/\b(don't|do not|not yet|wait|hold|maybe|quote only|just price)\b/.test(text)
}

export async function executeCreateOrder(
  args: Record<string, unknown>,
  ctx: { db: SupabaseClient; accountId: string; contactId: string; contactPhone?: string | null; latestCustomerMessage: string },
): Promise<ToolExecutionResult> {
  if (!latestMessageExplicitlyConfirms(ctx.latestCustomerMessage)) {
    return { ok: false, error: 'The latest customer message does not explicitly authorize placing this order. Ask for a clear confirmation.' }
  }
  if (!Array.isArray(args.items) || args.items.length < 1 || args.items.length > 30) {
    return { ok: false, error: 'Provide between 1 and 30 order lines.' }
  }

  const isQaTest = args.qa_test === true
  const qaLabel = 'QA TEST — DO NOT FULFIL'
  const lines: Array<{ name: string; sku: string; qty: number; price: number }> = []
  const issues: string[] = []
  for (const raw of args.items) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'Invalid order line.' }
    const line = raw as Record<string, unknown>
    const name = typeof line.name === 'string' ? line.name.trim() : ''
    const quantity = line.quantity
    if (!name || typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
      return { ok: false, error: 'Each line needs a product name and a whole-number quantity from 1 to 500.' }
    }

    const identity = await searchWorkbookCatalog(ctx.db, ctx.accountId, name, 5)
    const approved = identity.matches.filter((m) => !m.reviewRequired && m.websiteProductId)
    if (identity.status !== 'found' || approved.length !== 1) {
      issues.push(`${name}: exact approved catalogue identity is not established`)
      continue
    }
    const product = approved[0]
    const live = await getCoreLiveProducts([product.websiteProductId!])
    const current = live.get(product.websiteProductId!)
    if (!current || !current.enabled || current.price === null || current.stockStatus !== 'in_stock' ||
        current.stockQuantity === null || current.stockQuantity < quantity) {
      issues.push(`${product.name}: live price or sufficient stock is not verified`)
      continue
    }
    lines.push({ name: current.name || product.name, sku: current.sku || product.sku || '', qty: quantity, price: current.price })
  }

  if (issues.length || lines.length !== args.items.length) {
    return {
      ok: true,
      data: {
        status: 'needs_ops_review',
        orderCreated: false,
        issues,
        note: 'No Firebase order was created. Resolve every listed identity, live price, and stock issue, then ask the customer to reconfirm the complete order.',
      },
    }
  }


  const { data: contact } = await ctx.db.from('contacts').select('name, phone, company')
    .eq('account_id', ctx.accountId).eq('id', ctx.contactId).maybeSingle()
  const created = await createOrderInElectrody({
    customerName: String(contact?.name || 'WhatsApp customer'),
    customerMobile: String(contact?.phone || ctx.contactPhone || ''),
    college: String(contact?.company || ''),
    items: lines,
    idempotencyKey: createHash('sha256').update(JSON.stringify({ contactId: ctx.contactId, message: ctx.latestCustomerMessage.trim().toLowerCase(), lines })).digest('hex'),
    deliveryNote: isQaTest ? qaLabel : (typeof args.delivery_note === 'string' ? args.delivery_note.slice(0, 500) : ''),
    isQaTest,
    qaLabel: isQaTest ? qaLabel : undefined,
    note: isQaTest ? `${qaLabel}. Controlled integration test; no fulfilment.` : 'Created via WhatsApp CRM after live catalogue verification; operations confirmation pending.',
  })
  if (!created?.ok || !created.reference) {
    return { ok: false, error: 'Firebase did not confirm order creation. Do not tell the customer the order was placed; request operations assistance.' }
  }

  const verified = await lookupOrderInElectrody(created.reference)
  if (!verified || verified.orderId !== created.orderId || verified.reference !== created.reference || verified.status !== 'pending_whatsapp' || (isQaTest && verified.isQaTest !== true) || !verified.createdAt || Number(verified.grandTotal) !== lines.reduce((sum, line) => sum + line.qty * line.price, 0)) {
    return { ok: false, error: 'Firebase create returned a reference, but a follow-up read did not verify the persisted order, timestamp, and total. Do not confirm placement; operations must reconcile this reference.' }
  }

  const firebaseProjectId = (process.env.ELECTRODY_FIREBASE_PROJECT_ID || 'zyphravision---1').trim()
  const { data: projectAccess } = await ctx.db.from('account_firebase_projects').select('id')
    .eq('account_id', ctx.accountId).eq('firebase_project_id', firebaseProjectId).eq('is_active', true).maybeSingle()
  let crmSyncStatus = 'blocked_project_not_authorized'
  if (projectAccess) {
    try {
      const syncResult = await syncOrder(ctx.db, {
        account_id: ctx.accountId,
        source_provider: 'firebase',
        source_project_id: firebaseProjectId,
        source_document_id: verified.orderId,
        source_reference: verified.reference,
        sync_status: OrderSyncStatus.Synced,
        fulfillment_status: verified.status,
        source_created_at: verified.createdAt,
        source_updated_at: verified.createdAt,
        currency: 'INR',
        subtotal: lines.reduce((sum, line) => sum + line.qty * line.price, 0),
        discount: 0,
        grand_total: verified.grandTotal,
        payment_status: verified.paymentStatus,
        delivery_info: isQaTest ? { delivery_note: qaLabel, is_qa_test: true, qa_label: qaLabel, fulfilment_blocked: true } : (typeof args.delivery_note === 'string' ? { delivery_note: args.delivery_note.slice(0, 500) } : {}),
        line_items: lines.map((line) => ({
          name: line.name, sku: line.sku, qty: line.qty,
          unit_price: line.price, line_total: line.qty * line.price,
        })),
      })
      crmSyncStatus = syncResult.order.sync_status === OrderSyncStatus.Synced ? 'synced' : 'pending'
    } catch {
      crmSyncStatus = 'sync_failed'
    }
  }

  return {
    ok: true,
    data: {
      status: 'created_and_verified_in_firebase',
      operationsStatus: isQaTest ? 'qa_test_do_not_fulfil' : 'pending_whatsapp',
      isQaTest,
      qaLabel: isQaTest ? qaLabel : undefined,
      crmSyncStatus,
      orderCreated: true,
      orderReference: verified.reference,
      orderStatus: verified.status,
      grandTotal: verified.grandTotal,
      itemCount: verified.itemsCount,
      note: isQaTest ? 'QA order created, verified in Firebase, and excluded from fulfilment. It is marked QA TEST — DO NOT FULFIL.' : crmSyncStatus === 'synced'
        ? 'The Firebase order was verified and synchronized to the CRM website. It is pending operations acceptance; delivery timing and dispatch are not confirmed.'
        : 'The Firebase order was verified, but CRM website synchronization is not complete. Operations must authorize the Firebase project and reconcile the CRM mirror. Delivery timing and dispatch are not confirmed.',
    },
  }
}
