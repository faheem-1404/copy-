/**
 * ============================================================================
 * CRM Integration Helper — src/lib/sync/crm-integration.ts
 * ============================================================================
 *
 * Exposes Customer 360° profile, paginated order history, unified chronological
 * timeline, and account-scoped order search without altering conversation
 * ownership or automatically merging contacts/conversations.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import type { ExternalIdentityLink } from '@/lib/identity/external-identity';
import type { ExternalOrder } from './order-sync';

export interface Customer360Summary {
  hasVerifiedLink: boolean;
  firebaseUid: string | null;
  firebaseProjectId: string | null;
  verificationStatus: string | null;
  totalOrders: number;
  totalSpent: number | null;
  currency: string;
}

export interface ContactExternalContext {
  contactId: string;
  accountId: string;
  identityLinks: ExternalIdentityLink[];
  orders: ExternalOrder[];
  totalOrders: number;
  page: number;
  limit: number;
  totalPages: number;
  latestOrder: ExternalOrder | null;
  summary: Customer360Summary;
}

export type TimelineEventOrigin = 'firebase_source' | 'crm_derived' | 'whatsapp';

export interface CustomerTimelineEvent {
  id: string;
  type:
    | 'order_created'
    | 'order_updated'
    | 'identity_linked'
    | 'identity_unlinked'
    | 'conversation_created'
    | 'whatsapp_message';
  origin: TimelineEventOrigin;
  timestamp: string;
  title: string;
  subtitle?: string | null;
  metadata?: Record<string, unknown>;
}

export async function getContactExternalContext(
  supabase: SupabaseClient,
  accountId: string,
  contactId: string,
  options: { page?: number; limit?: number } = {}
): Promise<ContactExternalContext | null> {
  const page = Math.max(1, Number(options.page) || 1);
  const limit = Math.min(50, Math.max(1, Number(options.limit) || 10));

  const { data: contact, error: contactErr } = await supabase
    .from('contacts')
    .select('id, account_id')
    .eq('id', contactId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (contactErr) throw contactErr;
  if (!contact) return null;

  const { data: links, error: linksErr } = await supabase
    .from('external_identity_links')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('created_at', { ascending: false });

  if (linksErr) throw linksErr;

  const { data: orders, error: ordersErr } = await supabase
    .from('external_orders')
    .select('*')
    .eq('account_id', accountId)
    .eq('contact_id', contactId)
    .order('source_updated_at', { ascending: false });

  if (ordersErr) throw ordersErr;

  const identityLinks = (links ?? []) as ExternalIdentityLink[];
  const allOrders = (orders ?? []) as ExternalOrder[];
  const sortedOrders = [...allOrders].sort(
    (a, b) => Date.parse(b.source_updated_at) - Date.parse(a.source_updated_at)
  );

  const totalOrders = sortedOrders.length;
  const totalPages = Math.max(1, Math.ceil(totalOrders / limit));
  const offset = (page - 1) * limit;
  const pagedOrders = sortedOrders.slice(offset, offset + limit);

  const primaryLink =
    identityLinks.find((l) => l.verification_status === 'verified') ??
    identityLinks[0] ??
    null;

  const totalsPresent = sortedOrders.filter((o) => typeof o.grand_total === 'number');
  const totalSpent =
    totalsPresent.length > 0
      ? Number(
          totalsPresent.reduce((sum, o) => sum + Number(o.grand_total || 0), 0).toFixed(2)
        )
      : null;

  return {
    contactId,
    accountId,
    identityLinks,
    orders: pagedOrders,
    totalOrders,
    page,
    limit,
    totalPages,
    latestOrder: sortedOrders[0] ?? null,
    summary: {
      hasVerifiedLink: identityLinks.some((l) => l.verification_status === 'verified'),
      firebaseUid: primaryLink?.external_uid ?? null,
      firebaseProjectId: primaryLink?.external_project_id ?? null,
      verificationStatus: primaryLink?.verification_status ?? null,
      totalOrders,
      totalSpent,
      currency: sortedOrders[0]?.currency || 'INR',
    },
  };
}

export async function getConversationExternalContext(
  supabase: SupabaseClient,
  accountId: string,
  conversationId: string,
  options: { page?: number; limit?: number } = {}
): Promise<ContactExternalContext | null> {
  const { data: conv, error: convErr } = await supabase
    .from('conversations')
    .select('id, contact_id, account_id')
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .maybeSingle();

  if (convErr) throw convErr;
  if (!conv || !conv.contact_id) return null;

  return getContactExternalContext(supabase, accountId, conv.contact_id, options);
}

export async function getContactTimeline(
  supabase: SupabaseClient,
  accountId: string,
  contactId: string,
  options: { limit?: number } = {}
): Promise<CustomerTimelineEvent[]> {
  const limit = Math.min(100, Math.max(1, Number(options.limit) || 50));
  const events: CustomerTimelineEvent[] = [];
  const seenIds = new Set<string>();

  const pushEvent = (evt: CustomerTimelineEvent) => {
    if (!evt.timestamp || Number.isNaN(Date.parse(evt.timestamp))) return;
    if (seenIds.has(evt.id)) return;
    seenIds.add(evt.id);
    events.push(evt);
  };

  // 1. External orders (source timestamps only, never fabricated)
  const { data: orders } = await supabase
    .from('external_orders')
    .select('id, source_reference, source_document_id, fulfillment_status, payment_status, grand_total, currency, source_created_at, source_updated_at')
    .eq('account_id', accountId)
    .eq('contact_id', contactId);

  for (const ord of orders ?? []) {
    const label = ord.source_reference || ord.source_document_id;
    if (ord.source_created_at) {
      pushEvent({
        id: `order_created:${ord.id}`,
        type: 'order_created',
        origin: 'firebase_source',
        timestamp: ord.source_created_at,
        title: `Website order ${label} placed`,
        subtitle: [
          ord.grand_total != null ? `${ord.currency || 'INR'} ${ord.grand_total}` : null,
          ord.payment_status ? `Payment: ${ord.payment_status}` : null,
        ]
          .filter(Boolean)
          .join(' · ') || null,
        metadata: { orderId: ord.id, sourceDocumentId: ord.source_document_id },
      });
    }
    if (
      ord.source_updated_at &&
      ord.source_updated_at !== ord.source_created_at
    ) {
      pushEvent({
        id: `order_updated:${ord.id}:${ord.source_updated_at}`,
        type: 'order_updated',
        origin: 'firebase_source',
        timestamp: ord.source_updated_at,
        title: `Order ${label} updated`,
        subtitle: [
          ord.fulfillment_status ? `Status: ${ord.fulfillment_status}` : null,
          ord.payment_status ? `Payment: ${ord.payment_status}` : null,
        ]
          .filter(Boolean)
          .join(' · ') || null,
        metadata: { orderId: ord.id, sourceDocumentId: ord.source_document_id },
      });
    }
  }

  // 2. Identity links
  const { data: links } = await supabase
    .from('external_identity_links')
    .select('id, provider, external_uid, verification_status, created_at, verified_at')
    .eq('account_id', accountId)
    .eq('contact_id', contactId);

  for (const link of links ?? []) {
    pushEvent({
      id: `identity_linked:${link.id}`,
      type: 'identity_linked',
      origin: 'crm_derived',
      timestamp: link.verified_at || link.created_at,
      title: `Linked ${link.provider} identity (${link.verification_status})`,
      subtitle: link.external_uid,
    });
  }

  // 3. Conversations & WhatsApp messages
  const { data: conversations } = await supabase
    .from('conversations')
    .select('id, created_at, status')
    .eq('account_id', accountId)
    .eq('contact_id', contactId);

  const convIds: string[] = [];
  for (const conv of conversations ?? []) {
    convIds.push(conv.id);
    if (conv.created_at) {
      pushEvent({
        id: `conversation:${conv.id}`,
        type: 'conversation_created',
        origin: 'crm_derived',
        timestamp: conv.created_at,
        title: 'WhatsApp conversation started',
        subtitle: conv.status ? `Status: ${conv.status}` : null,
      });
    }
  }

  if (convIds.length > 0) {
    const { data: messages } = await supabase
      .from('messages')
      .select('id, conversation_id, direction, type, content, created_at')
      .in('conversation_id', convIds)
      .order('created_at', { ascending: false })
      .limit(limit);

    for (const msg of messages ?? []) {
      pushEvent({
        id: `message:${msg.id}`,
        type: 'whatsapp_message',
        origin: 'whatsapp',
        timestamp: msg.created_at,
        title: msg.direction === 'inbound' ? 'Customer WhatsApp message' : 'CRM WhatsApp reply',
        subtitle: typeof msg.content === 'string' ? msg.content.slice(0, 140) : msg.type,
      });
    }
  }

  events.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  return events.slice(0, limit);
}

export async function searchExternalOrders(
  supabase: SupabaseClient,
  accountId: string,
  params: { query?: string; contactId?: string; firebaseUid?: string; limit?: number }
): Promise<ExternalOrder[]> {
  const requestedLimit = params.limit ?? 20;
  const limit = Number.isFinite(requestedLimit) ? Math.min(50, Math.max(1, Math.trunc(requestedLimit))) : 20;
  let q = supabase
    .from('external_orders')
    .select('*')
    .eq('account_id', accountId)
    .order('source_updated_at', { ascending: false })
    .limit(limit);

  if (params.contactId) {
    q = q.eq('contact_id', params.contactId);
  }
  if (params.firebaseUid) {
    q = q.eq('firebase_customer_uid', params.firebaseUid);
  }
  if (params.query && params.query.trim().length > 0) {
    const term = params.query.trim();
    // Quote PostgREST filter literals and escape ILIKE wildcards in the reference.
    const literal = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;
    const pattern = `%${term.replace(/[\\%_*]/g, '\\$&')}%`;
    q = q.or(`source_reference.ilike.${literal(pattern)},source_document_id.eq.${literal(term)}`);
  }

  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []) as ExternalOrder[];
}
