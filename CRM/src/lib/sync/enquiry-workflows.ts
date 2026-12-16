/**
 * ============================================================================
 * CRM Operational Workflows — src/lib/sync/enquiry-workflows.ts
 * ============================================================================
 *
 * Provides:
 *   - Enquiry classification constants & validation
 *   - Order-aware reply draft suggestions (never auto-sent, never fabricates
 *     delivery dates, stock, or payment confirmations)
 *   - Safe modification/cancellation request recording (never mutates Firebase)
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExternalOrder } from './order-sync';

export const ENQUIRY_TYPES = [
  'new_order',
  'order_status',
  'payment',
  'delivery',
  'product_component',
  'order_modification',
  'cancellation',
  'general',
  'complaint',
  'other',
] as const;

export type EnquiryType = (typeof ENQUIRY_TYPES)[number];

export const ENQUIRY_TYPE_LABELS: Record<EnquiryType, string> = {
  new_order: 'New order enquiry',
  order_status: 'Existing order status',
  payment: 'Payment enquiry',
  delivery: 'Delivery enquiry',
  product_component: 'Product / component enquiry',
  order_modification: 'Order modification request',
  cancellation: 'Cancellation request',
  general: 'General enquiry',
  complaint: 'Complaint or issue',
  other: 'Other',
};

export function isEnquiryType(value: unknown): value is EnquiryType {
  return typeof value === 'string' && (ENQUIRY_TYPES as readonly string[]).includes(value);
}

export interface ReplySuggestion {
  enquiryType: EnquiryType;
  draftText: string;
  missingFields: string[];
  requiresStaffReview: true;
}

/**
 * Generate a contextual reply suggestion for staff review.
 * Never fabricates missing delivery dates, payment confirmations, or stock.
 */
export function buildOrderReplySuggestion(params: {
  enquiryType: EnquiryType;
  order: ExternalOrder | null;
  customerName?: string | null;
}): ReplySuggestion {
  const greeting = params.customerName ? `Hi ${params.customerName},` : 'Hi,';
  const missingFields: string[] = [];

  if (!params.order) {
    missingFields.push('order');
    return {
      enquiryType: params.enquiryType,
      missingFields,
      requiresStaffReview: true,
      draftText: `${greeting} could you please share your ELECTRODY order reference (e.g. ETD-XXXXXX) so we can check your order details?`,
    };
  }

  const ref = params.order.source_reference || params.order.source_document_id;
  const fulfillment = params.order.fulfillment_status;
  const payment = params.order.payment_status;
  const total =
    params.order.grand_total != null
      ? `${params.order.currency || 'INR'} ${Number(params.order.grand_total).toFixed(2)}`
      : null;

  if (!fulfillment) missingFields.push('fulfillment_status');
  if (!payment) missingFields.push('payment_status');

  switch (params.enquiryType) {
    case 'payment':
      return {
        enquiryType: params.enquiryType,
        missingFields,
        requiresStaffReview: true,
        draftText: payment
          ? `${greeting} for order ${ref}${total ? ` (${total})` : ''}, the current recorded payment status is "${payment}". Let us know if you need any further help.`
          : `${greeting} we found order ${ref}, but payment status is currently unavailable in the CRM sync. Our team is verifying it and will update you shortly.`,
      };

    case 'delivery':
    case 'order_status':
      return {
        enquiryType: params.enquiryType,
        missingFields,
        requiresStaffReview: true,
        draftText: fulfillment
          ? `${greeting} your order ${ref} currently has fulfillment status "${fulfillment}"${payment ? ` (payment: "${payment}")` : ''}.`
          : `${greeting} we located your order ${ref}, and our team is checking the latest fulfillment update for you.`,
      };

    case 'order_modification':
    case 'cancellation':
      return {
        enquiryType: params.enquiryType,
        missingFields,
        requiresStaffReview: true,
        draftText: `${greeting} we have logged your ${params.enquiryType === 'cancellation' ? 'cancellation' : 'modification'} request for order ${ref} for staff review. Please note the change is not final until confirmed by our order desk.`,
      };

    case 'product_component':
      return {
        enquiryType: params.enquiryType,
        missingFields,
        requiresStaffReview: true,
        draftText: `${greeting} thanks for checking on components${ref ? ` regarding order ${ref}` : ''}. Let us know the exact part name or SKU and our team will verify live availability.`,
      };

    default:
      return {
        enquiryType: params.enquiryType,
        missingFields,
        requiresStaffReview: true,
        draftText: `${greeting} we have your order ${ref} on file${fulfillment ? ` (status: "${fulfillment}")` : ''}. How can we help you today?`,
      };
  }
}

export async function updateConversationEnquiry(
  supabase: SupabaseClient,
  accountId: string,
  conversationId: string,
  patch: {
    enquiryType?: EnquiryType | null;
    issueFlagged?: boolean;
    linkedExternalOrderId?: string | null;
    status?: 'open' | 'pending' | 'closed';
    assignedAgentId?: string | null;
  }
) {
  const updates: Record<string, unknown> = {};
  if (patch.enquiryType !== undefined) updates.enquiry_type = patch.enquiryType;
  if (patch.issueFlagged !== undefined) updates.enquiry_issue_flagged = patch.issueFlagged;
  if (patch.linkedExternalOrderId !== undefined) {
    updates.linked_external_order_id = patch.linkedExternalOrderId;
  }
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.assignedAgentId !== undefined) updates.assigned_agent_id = patch.assignedAgentId;

  const { data, error } = await supabase
    .from('conversations')
    .update(updates)
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .select('*')
    .single();

  if (error) throw error;
  return data;
}

export async function createOrderChangeRequest(
  supabase: SupabaseClient,
  accountId: string,
  userId: string,
  input: {
    conversationId?: string | null;
    contactId?: string | null;
    externalOrderId: string;
    requestType: 'modification' | 'cancellation';
    requestedDetails: string;
  }
) {
  // Verify order belongs to accountId
  const { data: orderRow, error: orderErr } = await supabase
    .from('external_orders')
    .select('id, account_id')
    .eq('id', input.externalOrderId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (orderErr) throw orderErr;
  if (!orderRow) {
    throw new Error('External order not found in this account');
  }

  const { data, error } = await supabase
    .from('external_order_requests')
    .insert({
      account_id: accountId,
      conversation_id: input.conversationId ?? null,
      contact_id: input.contactId ?? null,
      external_order_id: input.externalOrderId,
      request_type: input.requestType,
      request_status: 'pending_review',
      requested_details: input.requestedDetails.trim(),
      requested_by_user_id: userId,
    })
    .select('*')
    .single();

  if (error) throw error;
  return data;
}
