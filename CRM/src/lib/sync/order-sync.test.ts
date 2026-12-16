import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  isOrderSyncStatus,
  OrderSyncStatus,
  syncOrder,
  syncOrdersBatch,
} from './order-sync';

function makeOrderRpcDb(options: {
  rpcData?: unknown;
  rpcError?: { code?: string; message: string } | null;
  auditInsertSpy?: ReturnType<typeof vi.fn<(row: unknown) => void>>;
  rpcSpy?: ReturnType<typeof vi.fn<() => Promise<{ data: unknown; error: { code?: string; message: string } | null }>>>;
}) {
  const auditInsertSpy = options.auditInsertSpy ?? vi.fn<(row: unknown) => void>();
  const rpcSpy =
    options.rpcSpy ??
    vi.fn(async () => ({
      data: options.rpcData ?? null,
      error: options.rpcError ?? null,
    }));

  const mockSupabase = {
    rpc: rpcSpy,
    from: (table: string) => {
      if (table === 'sync_audit') {
        return {
          insert: (row: unknown) => {
            auditInsertSpy(row);
            return {
              select: () => ({
                single: async () => ({ data: { id: 'audit-1' }, error: null }),
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table access: ${table}`);
    },
  };

  return {
    supabase: mockSupabase as unknown as SupabaseClient,
    rpcSpy,
    auditInsertSpy,
  };
}

const VALID_ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const VALID_CONTACT_ID = '22222222-2222-4222-8222-222222222222';
const VALID_ORDER_ID = '33333333-3333-4333-8333-333333333333';

describe('OrderSyncStatus enum semantics', () => {
  it('only allows pending, synced, and failed (never delivered)', () => {
    expect(isOrderSyncStatus('pending')).toBe(true);
    expect(isOrderSyncStatus('synced')).toBe(true);
    expect(isOrderSyncStatus('failed')).toBe(true);
    expect(isOrderSyncStatus('delivered')).toBe(false);
    expect(Object.values(OrderSyncStatus)).toEqual(['pending', 'synced', 'failed']);
  });
});

describe('syncOrder (atomic upsert_external_order RPC)', () => {
  it('calls upsert_external_order RPC and maps inserted result', async () => {
    const { supabase, rpcSpy, auditInsertSpy } = makeOrderRpcDb({
      rpcData: [
        {
          result_action: 'inserted',
          order_id: VALID_ORDER_ID,
          sync_status: 'synced',
          source_updated_at: '2026-12-08T10:00:00.000Z',
          synced_at: '2026-12-08T10:00:05.000Z',
        },
      ],
    });

    const result = await syncOrder(supabase, {
      account_id: VALID_ACCOUNT_ID,
      source_provider: 'firebase',
      source_project_id: 'zyphravision---1',
      source_document_id: 'doc_order_1',
      source_reference: 'ETD-000101',
      firebase_customer_uid: 'fb_uid_1',
      contact_id: VALID_CONTACT_ID,
      sync_status: OrderSyncStatus.Synced,
      fulfillment_status: 'delivered',
      source_created_at: '2026-12-08T09:00:00.000Z',
      source_updated_at: '2026-12-08T10:00:00.000Z',
    });

    expect(rpcSpy).toHaveBeenCalledWith('upsert_external_order', {
      p_account_id: VALID_ACCOUNT_ID,
      p_source_provider: 'firebase',
      p_source_project_id: 'zyphravision---1',
      p_source_document_id: 'doc_order_1',
      p_source_reference: 'ETD-000101',
      p_firebase_customer_uid: 'fb_uid_1',
      p_contact_id: VALID_CONTACT_ID,
      p_sync_status: 'synced',
      p_fulfillment_status: 'delivered',
      p_source_created_at: '2026-12-08T09:00:00.000Z',
      p_source_updated_at: '2026-12-08T10:00:00.000Z',
      p_sync_error_message: null,
      p_currency: 'INR',
    });
    expect(result.action).toBe('inserted');
    expect(result.id).toBe(VALID_ORDER_ID);
    expect(result.order.sync_status).toBe('synced');
    expect(result.order.fulfillment_status).toBe('delivered');
    expect(auditInsertSpy).toHaveBeenCalledTimes(1);
  });

  it('maps updated result on idempotent newer event', async () => {
    const { supabase } = makeOrderRpcDb({
      rpcData: [
        {
          result_action: 'updated',
          order_id: VALID_ORDER_ID,
          sync_status: 'synced',
          source_updated_at: '2026-12-08T11:00:00.000Z',
          synced_at: '2026-12-08T11:00:02.000Z',
        },
      ],
    });

    const result = await syncOrder(supabase, {
      account_id: VALID_ACCOUNT_ID,
      source_provider: 'firebase',
      source_project_id: 'zyphravision---1',
      source_document_id: 'doc_order_1',
      source_updated_at: '2026-12-08T11:00:00.000Z',
    });

    expect(result.action).toBe('updated');
    expect(result.order.source_created_at).toBeNull();
  });

  it('maps stale_ignored result and logs stale_ignored audit entry', async () => {
    const { supabase, auditInsertSpy } = makeOrderRpcDb({
      rpcData: [
        {
          result_action: 'stale_ignored',
          order_id: VALID_ORDER_ID,
          sync_status: 'synced',
          source_updated_at: '2026-12-08T11:00:00.000Z',
          synced_at: '2026-12-08T11:00:02.000Z',
        },
      ],
    });

    const result = await syncOrder(supabase, {
      account_id: VALID_ACCOUNT_ID,
      source_provider: 'firebase',
      source_project_id: 'zyphravision---1',
      source_document_id: 'doc_order_1',
      source_updated_at: '2026-12-08T09:00:00.000Z',
    });

    expect(result.action).toBe('stale_ignored');
    expect(auditInsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'stale_ignored' })
    );
  });

  it('rejects missing or invalid source_updated_at without fabricating timestamps', async () => {
    const { supabase, rpcSpy } = makeOrderRpcDb({});

    await expect(
      syncOrder(supabase, {
        account_id: VALID_ACCOUNT_ID,
        source_provider: 'firebase',
        source_project_id: 'zyphravision---1',
        source_document_id: 'doc_order_1',
        source_updated_at: '',
      })
    ).rejects.toThrow('source_updated_at is required');

    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('throws and logs failed audit entry when RPC returns an error', async () => {
    const { supabase, auditInsertSpy } = makeOrderRpcDb({
      rpcError: { code: '42501', message: 'Firebase project is not authorized' },
    });

    await expect(
      syncOrder(supabase, {
        account_id: VALID_ACCOUNT_ID,
        source_provider: 'firebase',
        source_project_id: 'unauthorized-proj',
        source_document_id: 'doc_order_1',
        source_updated_at: '2026-12-08T10:00:00.000Z',
      })
    ).rejects.toThrow('Failed to upsert external order: Firebase project is not authorized');

    expect(auditInsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error_code: '42501',
      })
    );
  });

  it('syncOrdersBatch isolates per-order errors', async () => {
    const rpcSpy = vi
      .fn()
      .mockResolvedValueOnce({
        data: [
          {
            result_action: 'inserted',
            order_id: VALID_ORDER_ID,
            sync_status: 'synced',
            source_updated_at: '2026-12-08T10:00:00.000Z',
            synced_at: '2026-12-08T10:00:01.000Z',
          },
        ],
        error: null,
      })
      .mockResolvedValueOnce({
        data: null,
        error: { code: '42501', message: 'Cross-account contact forbidden' },
      });

    const { supabase } = makeOrderRpcDb({ rpcSpy });

    const results = await syncOrdersBatch(supabase, [
      {
        account_id: VALID_ACCOUNT_ID,
        source_provider: 'firebase',
        source_project_id: 'zyphravision---1',
        source_document_id: 'doc_1',
        source_updated_at: '2026-12-08T10:00:00.000Z',
      },
      {
        account_id: VALID_ACCOUNT_ID,
        source_provider: 'firebase',
        source_project_id: 'zyphravision---1',
        source_document_id: 'doc_2',
        source_updated_at: '2026-12-08T10:00:00.000Z',
      },
    ]);

    expect(results).toHaveLength(2);
    expect(results[0].action).toBe('inserted');
    expect(results[1].action).toBe('error');
    expect(results[1].order.sync_status).toBe(OrderSyncStatus.Failed);
  });
});
