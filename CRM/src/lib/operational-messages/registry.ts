export type Audience = 'customer' | 'vendor' | 'internal'
export type Channel = 'whatsapp' | 'internal_note'
export type Language = 'en' | 'tanglish'

type EventDefinition = { audience: Audience; name: string; body: string; tanglish?: string }
const customer = (name: string, body: string, tanglish?: string): EventDefinition =>
  ({ audience: 'customer', name, body, tanglish })
const vendor = (name: string, body: string): EventDefinition => ({ audience: 'vendor', name, body })
const internal = (name: string, body: string): EventDefinition => ({ audience: 'internal', name, body })

export const events: Record<string, EventDefinition> = {
  'customer.enquiry_received': customer('Enquiry acknowledgement', 'Hi {{customer_first_name}}. We received your enquiry and will follow up here.', 'Hi {{customer_first_name}}, unga enquiry vandhuduchu. Update inga share panrom.'),
  'customer.checking_availability': customer('Checking availability', 'We are checking availability for {{items_summary}}. We will share an update once verified.'),
  'customer.clarification_needed': customer('Clarification', 'Could you confirm the exact model, variant and quantity for {{items_summary}}?'),
  'bom.prepared': customer('BOM prepared', 'Your draft component list is ready for review: {{items_summary}}.'),
  'quote.ready': customer('Quote ready', 'Quote {{quote_id}}, version {{quote_version}}, is ready. Item subtotal: {{currency}} {{quote_total}}. Please review this version.'),
  'quote.reminder_due': customer('Quote reminder', 'Would you like to proceed with quote {{quote_id}}, version {{quote_version}}, or make changes?'),
  'quote.revised': customer('Revised quote', 'Please review revised quote {{quote_id}}, version {{quote_version}}. Item subtotal: {{currency}} {{quote_total}}. Your confirmation is needed for this version.'),
  'quote.confirmed': customer('Quote confirmed', 'We recorded your confirmation of quote {{quote_id}}, version {{quote_version}}. We will share an order reference once available.'),
  'order.created': customer('Order placed', 'Your order reference is {{order_reference}}. Current status: {{order_status}}.'),
  'order.processing': customer('Order processing', 'Order {{order_reference}} is being processed.'),
  'order.procurement_started': customer('Procurement in progress', 'We are sourcing components for order {{order_reference}}.'),
  'order.partially_available': customer('Partial availability', 'Some items for order {{order_reference}} are currently available. Please review the item update: {{items_summary}}.'),
  'order.item_unavailable': customer('Unavailable item or alternative', 'These items are unavailable for order {{order_reference}}: {{items_summary}}. Please confirm before we make any changes.'),
  'order.packed': customer('Order packed', 'Order {{order_reference}} has been packed.'),
  'order.dispatched': customer('Order dispatched', 'Order {{order_reference}} has been dispatched.'),
  'order.tracking_shared': customer('Tracking details', 'Track order {{order_reference}} here: {{tracking_link}}'),
  'order.delivered': customer('Order delivered', 'Delivery was recorded for order {{order_reference}}. Please tell us if anything needs attention.'),
  'order.delivery_delay': customer('Delivery delay', 'Delivery for order {{order_reference}} is delayed. We will share an updated estimate after it is confirmed.'),
  'order.cancellation_requested': customer('Cancellation requested', 'We received your cancellation request for order {{order_reference}}. It is awaiting review.'),
  'order.cancelled': customer('Cancellation confirmed', 'Cancellation is confirmed for order {{order_reference}}.'),
  'order.cancellation_rejected': customer('Cancellation needs follow-up', 'Please contact us about the cancellation request for order {{order_reference}} so we can explain the outcome.'),
  'payment.refund_initiated': customer('Refund initiated', 'The payment provider has confirmed initiation of the refund for order {{order_reference}}.'),
  'payment.refund_completed': customer('Refund completed', 'The payment provider has confirmed completion of the refund for order {{order_reference}}.'),
  'payment.pending': customer('Payment pending', 'Payment is pending for order {{order_reference}}.'),
  'payment.confirmed': customer('Payment confirmed', 'Payment is confirmed for order {{order_reference}}.'),
  'customer.post_delivery': customer('Post-delivery follow-up', 'How are the items from order {{order_reference}} working for you? Reply here if you need support.'),
  'vendor.enquiry': vendor('Procurement enquiry', 'Hi {{vendor_name}}. Can you supply the following items? {{items_summary}}'),
  'vendor.rfq_created': vendor('Request for quotation', 'Hi {{vendor_name}}. Please quote stock, unit prices and lead time for {{items_summary}}. This is a request for information.'),
  'vendor.stock_price': vendor('Stock and price check', 'Please confirm stock and unit price for {{items_summary}}. Reference: {{vendor_order_reference}}.'),
  'vendor.lead_time': vendor('Lead-time check', 'Please confirm the lead time for reference {{vendor_order_reference}}.'),
  'vendor.po_sent': vendor('Purchase order notice', 'Please review approved purchase order {{vendor_order_reference}} for {{items_summary}} and acknowledge receipt.'),
  'vendor.acknowledgement_requested': vendor('Acknowledgement request', 'Please acknowledge receipt of reference {{vendor_order_reference}}.'),
  'vendor.acknowledged': vendor('Vendor confirmation recorded', 'We recorded your acknowledgement for reference {{vendor_order_reference}}.'),
  'vendor.partially_available': vendor('Partial availability', 'For reference {{vendor_order_reference}}, we recorded {{confirmed_quantity}} units confirmed and {{shortage_quantity}} short. Please verify.'),
  'vendor.item_unavailable': vendor('Unavailable item', 'We recorded these items as unavailable for reference {{vendor_order_reference}}: {{items_summary}}.'),
  'vendor.substitute_requested': vendor('Substitute proposal', 'Please propose a substitute for {{items_summary}} for our review. Please wait for approval before substituting.'),
  'vendor.dispatch_requested': vendor('Dispatch confirmation', 'Please confirm whether reference {{vendor_order_reference}} has dispatched.'),
  'vendor.tracking_requested': vendor('Tracking request', 'Please share tracking details for reference {{vendor_order_reference}}.'),
  'procurement.receipt_recorded': vendor('Goods receipt acknowledgement', 'We recorded receipt for reference {{vendor_order_reference}}.'),
  'procurement.discrepancy': vendor('Quantity or quality discrepancy', 'Please help review this discrepancy for reference {{vendor_order_reference}}: {{items_summary}}.'),
  'vendor.settlement_followup': vendor('Settlement follow-up', 'Please share the settlement status for reference {{vendor_order_reference}}.'),
  'vendor.cancellation_requested': vendor('Procurement cancellation request', 'Can we cancel reference {{vendor_order_reference}}? Please confirm the outcome before we update our records.'),
  'internal.priority_enquiry': internal('High-priority enquiry', 'Please review the priority enquiry for {{customer_name}}.'),
  'internal.quote_waiting': internal('Awaiting customer', 'Quote {{quote_id}} version {{quote_version}} is awaiting the customer.'),
  'internal.order_waiting': internal('Awaiting order', 'Confirmed quote {{quote_id}} version {{quote_version}} is awaiting Core order creation.'),
  'internal.order_failed': internal('Order creation failed', 'The order attempt for quote {{quote_id}} needs review. Check Core before retrying.'),
  'internal.order_sync_failed': internal('Order sync failed', 'Core order {{order_reference}} needs CRM reconciliation.'),
  'internal.vendor_overdue': internal('Vendor response overdue', 'Review the response for vendor reference {{vendor_order_reference}}.'),
  'internal.procurement_blocked': internal('Procurement blocked', 'Procurement for {{order_reference}} needs attention.'),
  'internal.price_stock_changed': internal('Price or stock changed', 'Review price or stock changes for quote {{quote_id}} before proceeding.'),
  'internal.cancellation_requested': internal('Cancellation review', 'Check Core cancellation eligibility for {{order_reference}}.'),
  'message.delivery_failed': internal('Message delivery failed', 'Review the failed message and check its delivery state before retrying.'),
  'conversation.handoff_required': internal('Human handoff', 'Please review the conversation for {{customer_name}}.'),
  'internal.escalation': internal('Complaint or escalation', 'Please review the escalation for {{customer_name}}.'),
}
Object.setPrototypeOf(events, null)

export type Template = {
  key: string; event: string; name: string; audience: Audience; channel: Channel;
  language: Language; body: string; active: boolean; version: number; isDefault: boolean
}

export const seedTemplates: Template[] = Object.entries(events).flatMap(([event, definition]) => {
  const base = { event, name: definition.name, audience: definition.audience,
    channel: (definition.audience === 'internal' ? 'internal_note' : 'whatsapp') as Channel,
    active: true, isDefault: true, version: 0 }
  return [
    { ...base, key: event + '.en', language: 'en', body: definition.body },
    ...(definition.tanglish ? [{ ...base, key: event + '.tanglish', language: 'tanglish' as const, body: definition.tanglish }] : []),
  ]
})
