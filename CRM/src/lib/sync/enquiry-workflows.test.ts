import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  buildOrderReplySuggestion,
  createOrderChangeRequest,
  ENQUIRY_TYPES,
  isEnquiryType,
  updateConversationEnquiry,
} from './enquiry-workflows';
import { OrderSyncStatus, type ExternalOrder } from './order-sync';

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const CONV_A = '55555555-5555-4555-8555-555555555555';
const ORDER_UUID = '33333333-3333-4333-8333-333333333333';

const SAMPLE_ORDER: ExternalOrder = {
  id: ORDER_UUID,
  account_id: ACCOUNT_A,
  source_provider: 'firebase',
  source_project_id: 'zyphravision---1',
  source_document_id: 'fs_doc_1',
  source_reference: 'ETD-100200',
  sync_status: OrderSyncStatus.Synced,
  fulfillment_status: 'shipped',
  payment_status: 'paid',
  currency: 'INR',
  grand_total: 1450,
  source_created_at: '2026-12-08T08:00:00Z',
  source_updated_at: '2026-12-08T10:00:00Z',
};

describe('Enquiry classification & order-aware reply assistance', () => {
  it('validates all 10 operational enquiry types', () => {
    expect(ENQUIRY_TYPES).toHaveLength(10);
    expect(isEnquiryType('order_status')).toBe(true);
    expect(isEnquiryType('cancellation')).toBe(true);
    expect(isEnquiryType('invalid_type')).toBe(false);
  });

  it('generates accurate order status and payment drafts without inventing missing fields', () => {
    const statusDraft = buildOrderReplySuggestion({
      enquiryType: 'order_status',
      order: SAMPLE_ORDER,
      customerName: 'Asha',
    });
    expect(statusDraft.requiresStaffReview).toBe(true);
    expect(statusDraft.draftText).toContain('ETD-100200');
    expect(statusDraft.draftText).toContain('shipped');
    expect(statusDraft.draftText).toContain('paid');

    const missingPaymentOrder: ExternalOrder = {
      ...SAMPLE_ORDER,
      payment_status: null,
    };
    const paymentDraft = buildOrderReplySuggestion({
      enquiryType: 'payment',
      order: missingPaymentOrder,
    });
    expect(paymentDraft.missingFields).toContain('payment_status');
    expect(paymentDraft.draftText).toContain('currently unavailable');
  });

  it('handles missing order by asking for ETD reference without guessing', () => {
    const draft = buildOrderReplySuggestion({
      enquiryType: 'delivery',
      order: null,
    });
    expect(draft.missingFields).toContain('order');
    expect(draft.draftText).toContain('ETD-XXXXXX');
  });

  it('generates safe modification/cancellation draft noting staff review required', () => {
    const draft = buildOrderReplySuggestion({
      enquiryType: 'cancellation',
      order: SAMPLE_ORDER,
    });
    expect(draft.draftText).toContain('not final until confirmed');
  });

  it('updates conversation enquiry classification, issue flag, and status scoped to accountId', async () => {
    const updateSpy = vi.fn();
    const supabase = {
      from: () => ({
        update: (patch: unknown) => {
          updateSpy(patch);
          return {
            eq: () => ({
              eq: () => ({
                select: () => ({
                  single: async () => ({
                    data: { id: CONV_A, ...(patch as Record<string, unknown>) },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        },
      }),
    } as unknown as SupabaseClient;

    const updated = await updateConversationEnquiry(supabase, ACCOUNT_A, CONV_A, {
      enquiryType: 'delivery',
      issueFlagged: true,
      status: 'pending',
    });
    expect(updated.enquiry_type).toBe('delivery');
    expect(updated.enquiry_issue_flagged).toBe(true);
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it('records pending_review order change request and rejects cross-account order', async () => {
    const supabaseOk = {
      from: (table: string) => {
        if (table === 'external_orders') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: ORDER_UUID, account_id: ACCOUNT_A },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        return {
          insert: (row: unknown) => ({
            select: () => ({
              single: async () => ({ data: { id: 'req-1', ...(row as Record<string, unknown>) }, error: null }),
            }),
          }),
        };
      },
    } as unknown as SupabaseClient;

    const req = await createOrderChangeRequest(supabaseOk, ACCOUNT_A, USER_A, {
      conversationId: CONV_A,
      externalOrderId: ORDER_UUID,
      requestType: 'cancellation',
      requestedDetails: 'Customer requested cancellation via WhatsApp',
    });
    expect(req.request_status).toBe('pending_review');

    const supabaseCross = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await expect(
      createOrderChangeRequest(supabaseCross, ACCOUNT_A, USER_A, {
        externalOrderId: ORDER_UUID,
        requestType: 'modification',
        requestedDetails: 'Change qty',
      })
    ).rejects.toThrow('External order not found in this account');
  });
});
