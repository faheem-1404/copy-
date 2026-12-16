import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getContactExternalContext,
  getContactTimeline,
  getConversationExternalContext,
  searchExternalOrders,
} from './crm-integration';

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const CONTACT_A = '22222222-2222-4222-8222-222222222222';
const CONV_A1 = '55555555-5555-4555-8555-555555555555';
const CONV_A2 = '66666666-6666-4666-8666-666666666666';

function makeCrmSupabase(options: {
  contactExists?: boolean;
  conversationExists?: boolean;
  links?: unknown[];
  orders?: unknown[];
  conversations?: unknown[];
  messages?: unknown[];
}) {
  return {
    from: (table: string) => {
      if (table === 'contacts') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: options.contactExists
                    ? { id: CONTACT_A, account_id: ACCOUNT_A }
                    : null,
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'conversations') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => {
                const res = {
                  data: options.conversations ?? [],
                  error: null,
                  maybeSingle: async () => ({
                    data: options.conversationExists
                      ? { id: CONV_A1, contact_id: CONTACT_A, account_id: ACCOUNT_A }
                      : null,
                    error: null,
                  }),
                };
                return res;
              },
            }),
          }),
        };
      }
      if (table === 'messages') {
        return {
          select: () => ({
            in: () => ({
              order: () => ({
                limit: async () => ({
                  data: options.messages ?? [],
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'external_identity_links') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => {
                const arr = options.links ?? [];
                return {
                  then: (resolve: (v: unknown) => void) =>
                    Promise.resolve(resolve({ data: arr, error: null })),
                  order: async () => ({ data: arr, error: null }),
                };
              },
            }),
          }),
        };
      }
      if (table === 'external_orders') {
        const arr = options.orders ?? [];
        const chain: Record<string, unknown> = {
          select: () => chain,
          eq: () => chain,
          or: () => chain,
          order: () => chain,
          limit: () => chain,
          then: (resolve: (v: unknown) => void) =>
            Promise.resolve(resolve({ data: arr, error: null })),
        };
        return chain;
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  } as unknown as SupabaseClient;
}

describe('CRM Customer 360°, Order Intelligence & Timeline', () => {
  it('returns Customer 360 summary and paginated orders sorted latest-first', async () => {
    const db = makeCrmSupabase({
      contactExists: true,
      links: [
        {
          id: 'l1',
          provider: 'firebase',
          external_project_id: 'zyphravision---1',
          external_uid: 'fb_1',
          verification_status: 'verified',
        },
      ],
      orders: [
        {
          id: 'o_old',
          source_reference: 'ETD-001',
          source_document_id: 'doc_1',
          sync_status: 'synced',
          fulfillment_status: 'delivered',
          payment_status: 'paid',
          grand_total: 500,
          currency: 'INR',
          source_updated_at: '2026-12-01T10:00:00Z',
        },
        {
          id: 'o_new',
          source_reference: 'ETD-002',
          source_document_id: 'doc_2',
          sync_status: 'synced',
          fulfillment_status: 'pending_whatsapp',
          payment_status: null,
          grand_total: 1200,
          currency: 'INR',
          source_updated_at: '2026-12-08T10:00:00Z',
        },
      ],
    });

    const page1 = await getContactExternalContext(db, ACCOUNT_A, CONTACT_A, {
      page: 1,
      limit: 1,
    });
    expect(page1?.summary.hasVerifiedLink).toBe(true);
    expect(page1?.summary.firebaseUid).toBe('fb_1');
    expect(page1?.summary.totalOrders).toBe(2);
    expect(page1?.summary.totalSpent).toBe(1700);
    expect(page1?.totalPages).toBe(2);
    expect(page1?.orders).toHaveLength(1);
    expect(page1?.orders[0].id).toBe('o_new');
    expect(page1?.latestOrder?.id).toBe('o_new');
  });

  it('handles unlinked contact with no orders and missing optional fields cleanly', async () => {
    const db = makeCrmSupabase({
      contactExists: true,
      links: [],
      orders: [],
    });

    const ctx = await getContactExternalContext(db, ACCOUNT_A, CONTACT_A);
    expect(ctx?.summary.hasVerifiedLink).toBe(false);
    expect(ctx?.summary.totalOrders).toBe(0);
    expect(ctx?.summary.totalSpent).toBeNull();
    expect(ctx?.latestOrder).toBeNull();
  });

  it('resolves external context for a WhatsApp conversation without merging', async () => {
    const db = makeCrmSupabase({
      conversationExists: true,
      contactExists: true,
      links: [{ id: 'l1', provider: 'firebase', external_uid: 'fb_1', verification_status: 'verified' }],
      orders: [{ id: 'o1', source_reference: 'ETD-001', source_updated_at: '2026-12-08T10:00:00Z' }],
    });

    const ctx = await getConversationExternalContext(db, ACCOUNT_A, CONV_A1);
    expect(ctx?.contactId).toBe(CONTACT_A);
    expect(ctx?.orders).toHaveLength(1);
  });

  it('builds chronological timeline across multiple conversations, messages, links, and orders', async () => {
    const db = makeCrmSupabase({
      contactExists: true,
      links: [
        {
          id: 'l1',
          provider: 'firebase',
          external_uid: 'fb_1',
          verification_status: 'verified',
          created_at: '2026-12-07T09:00:00Z',
          verified_at: '2026-12-07T09:05:00Z',
        },
      ],
      orders: [
        {
          id: 'o1',
          source_reference: 'ETD-101',
          source_document_id: 'doc_101',
          fulfillment_status: 'shipped',
          payment_status: 'paid',
          grand_total: 999,
          currency: 'INR',
          source_created_at: '2026-12-08T08:00:00Z',
          source_updated_at: '2026-12-08T12:00:00Z',
        },
      ],
      conversations: [
        { id: CONV_A1, created_at: '2026-12-08T07:00:00Z', status: 'open' },
        { id: CONV_A2, created_at: '2026-12-08T10:00:00Z', status: 'closed' },
      ],
      messages: [
        {
          id: 'm1',
          conversation_id: CONV_A1,
          direction: 'inbound',
          type: 'text',
          content: 'Where is my order ETD-101?',
          created_at: '2026-12-08T11:00:00Z',
        },
      ],
    });

    const timeline = await getContactTimeline(db, ACCOUNT_A, CONTACT_A);
    expect(timeline.map((e) => e.type)).toEqual([
      'order_updated',
      'whatsapp_message',
      'conversation_created',
      'order_created',
      'conversation_created',
      'identity_linked',
    ]);
    expect(timeline[0].origin).toBe('firebase_source');
    expect(timeline[1].origin).toBe('whatsapp');
    expect(timeline[2].origin).toBe('crm_derived');
  });

  it('searches external orders by reference or Firestore document ID', async () => {
    const db = makeCrmSupabase({
      orders: [{ id: 'o1', source_reference: 'ETD-101', source_document_id: 'doc_101' }],
    });

    const results = await searchExternalOrders(db, ACCOUNT_A, { query: 'ETD-101' });
    expect(results).toHaveLength(1);
    expect(results[0].source_document_id).toBe('doc_101');
  });

  it('returns null for cross-account or missing contact', async () => {
    const db = makeCrmSupabase({ contactExists: false });
    const ctx = await getContactExternalContext(db, ACCOUNT_A, CONTACT_A);
    expect(ctx).toBeNull();
  });
});
