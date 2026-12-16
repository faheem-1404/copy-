import { lookupOrdersInElectrody, normalizePhoneDigits } from '@/lib/ai/electrody-bridge'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ExternalOrder } from '@/lib/sync/order-sync'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const LOOKUP_ORDER_TOOL_DEF: ToolDefinition = {
  name: 'lookup_order',
  description:
    'Look up verified orders for the current customer. Uses account-scoped synced Core orders and verified project-specific identities. If no scoped data is available, request human support.',
  parameters: {
    type: 'object',
    properties: {
      reference: {
        type: 'string',
        description: 'Optional order reference (e.g. ETD-2026-1234) or Firestore document ID',
      },
    },
    required: [],
    additionalProperties: false,
  },
}

export interface LookupOrderContext {
  db: SupabaseClient
  accountId: string
  contactId: string
  contactPhone?: string | null
}

function formatScopedOrder(order: ExternalOrder) {
  const delivery = (order.delivery_info ?? {}) as Record<string, unknown>
  return {
    id: order.id,
    sourceProjectId: order.source_provider === 'firebase' ? order.source_project_id : null,
    sourceDocumentId: order.source_document_id,
    reference: order.source_reference || order.source_document_id,
    syncStatus: order.sync_status,
    paymentStatus: order.payment_status ?? 'unknown',
    fulfillmentStatus: order.fulfillment_status ?? 'unknown',
    shippingStatus:
      typeof delivery.shipping_status === 'string'
        ? delivery.shipping_status
        : typeof delivery.tracking_status === 'string'
          ? delivery.tracking_status
          : null,
        currency: order.currency ?? 'INR',
    grandTotal: order.grand_total ?? null,
    lineItems: order.line_items ?? [],
    syncedAt: order.synced_at ?? null,
  }
}

export async function executeLookupOrder(
  ctx: LookupOrderContext,
  args: Record<string, unknown>,
): Promise<ToolExecutionResult> {
  const reference = typeof args.reference === 'string' ? args.reference.trim() : ''

  // 1. Resolve verified Firebase external identities for this exact contact & account.
  let verifiedLinks: Array<{ external_uid: string; external_project_id: string }> = []
  try {
    const { data: links } = await ctx.db
      .from('external_identity_links')
      .select('external_uid, external_project_id')
      .eq('account_id', ctx.accountId)
      .eq('contact_id', ctx.contactId)
      .eq('provider', 'firebase')
      .eq('verification_status', 'verified')

    verifiedLinks = (links ?? []).filter((link) => link.external_uid && link.external_project_id).slice(0, 20)
  } catch {
    verifiedLinks = []
  }

  // 2. Query external_orders strictly scoped to account_id and contact_id (or verified UIDs).
  let scopedOrders: ExternalOrder[] = []
  try {
    const { data: contactOrders } = await ctx.db
      .from('external_orders')
      .select('*')
      .eq('account_id', ctx.accountId)
      .eq('contact_id', ctx.contactId)
      .order('source_updated_at', { ascending: false })
      .limit(10)

    scopedOrders = (contactOrders ?? []) as ExternalOrder[]

    if (scopedOrders.length === 0 && verifiedLinks.length > 0) {
      const projects = new Map<string, string[]>()
      for (const link of verifiedLinks) {
        projects.set(link.external_project_id, [...(projects.get(link.external_project_id) ?? []), link.external_uid])
      }
      const results = await Promise.all([...projects].map(([project, uids]) => ctx.db
        .from('external_orders').select('*')
        .eq('account_id', ctx.accountId).eq('source_provider', 'firebase').eq('source_project_id', project)
        .is('contact_id', null).in('firebase_customer_uid', uids)
        .order('source_updated_at', { ascending: false }).limit(10)))
      scopedOrders = results.flatMap(({ data, error }) => !error && data ? data as ExternalOrder[] : [])
        .sort((left, right) => String(right.source_updated_at).localeCompare(String(left.source_updated_at))).slice(0, 10)
    }
  } catch {
    scopedOrders = []
  }

  if (reference) {
    const needle = reference.toLowerCase()
    scopedOrders = scopedOrders.filter(
      (o) =>
        (o.source_reference && o.source_reference.toLowerCase() === needle) ||
        o.source_document_id.toLowerCase() === needle,
    )
  }

  if (scopedOrders.length > 0) {
    const allSynced = scopedOrders.every((o) => o.sync_status === 'synced')
    if (allSynced) {
      return {
        ok: true,
        data: {
          source: 'crm_external_orders',
          identityVerified: verifiedLinks.length > 0,
          multipleOrders: scopedOrders.length > 1,
          orders: scopedOrders.map(formatScopedOrder),
        },
      }
    }
  }

  // Firebase is the source of truth. If the CRM mirror is not yet synced,
  // fall back to a direct Firebase lookup scoped to this WhatsApp contact's
  // verified sender phone (or an explicit reference plus the same phone check).
  const phoneDigits = normalizePhoneDigits(ctx.contactPhone)
  if (phoneDigits.length >= 10) {
    const firebaseQuery = reference || phoneDigits.slice(-10)
    const firebaseMatches = await lookupOrdersInElectrody(firebaseQuery)
    const customerMatches = firebaseMatches.filter((order) => {
      const orderPhone = normalizePhoneDigits(order.customerMobile)
      return orderPhone.length >= 10 && orderPhone.slice(-10) === phoneDigits.slice(-10)
    })
    if (customerMatches.length > 0) {
      return {
        ok: true,
        data: {
          source: 'firebase_direct',
          identityVerified: true,
          multipleOrders: customerMatches.length > 1,
          orders: customerMatches.map((order) => ({
            id: order.orderId,
            sourceDocumentId: order.orderId,
            reference: order.reference,
            syncStatus: 'not_yet_synced_to_crm',
            paymentStatus: order.paymentStatus,
            fulfillmentStatus: order.status,
            grandTotal: order.grandTotal,
            lineItems: order.items,
            createdAt: order.createdAt,
          })),
          note: 'Order was read directly from Firebase. CRM mirror synchronization is pending; do not describe it as synced.',
        },
      }
    }
  }

  return {
    ok: true,
    data: {
      source: 'none',
      identityVerified: verifiedLinks.length > 0,
      orders: [],
      verificationRequired: true,
      note:
        'No verified orders found for this customer. Offer human support to verify the order and its customer link.',
    },
  }
}
