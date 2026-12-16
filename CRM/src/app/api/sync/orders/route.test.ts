import { describe, expect, it, vi, beforeEach } from 'vitest';
import { POST } from './route';
import { requireApiKey } from '@/lib/auth/api-context';

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: vi.fn(),
}));

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '99999999-9999-4999-8999-999999999999';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';

function makeRouteSupabase(options: {
  authorizedProject?: boolean;
  rpcData?: unknown;
  rpcError?: { code?: string; message: string } | null;
  identityContact?: string;
  order?: Record<string, unknown>;
}) {
  return {
    from: (table: string) => {
      if (table === 'account_firebase_projects') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: options.authorizedProject ? { id: 'proj-auth-1' } : null,
                    error: null,
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'external_identity_links' || table === 'external_orders') {
        const filters: Record<string, string> = {};
        const chain = {
          select: () => chain,
          eq: (key: string, value: string) => { filters[key] = value; return chain; },
          maybeSingle: async () => ({ error: null, data: table === 'external_orders' && filters.account_id === ACCOUNT_A ? options.order :
            (filters.verification_status === 'verified' && options.identityContact ? { contact_id: options.identityContact } : null) }),
        };
        return chain;
      }
      if (table === 'sync_audit') {
        return {
          insert: () => ({
            select: () => ({
              single: async () => ({ data: { id: 'audit-1' }, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: vi.fn(async () => ({
      data: options.rpcData ?? [
        {
          result_action: 'inserted',
          order_id: ORDER_ID,
          sync_status: 'synced',
          source_updated_at: '2026-12-08T10:00:00.000Z',
          synced_at: '2026-12-08T10:00:01.000Z',
        },
      ],
      error: options.rpcError ?? null,
    })),
  };
}

function makeRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/api/sync/orders', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer wacrm_live_test_key',
    },
    body: JSON.stringify(body),
  });
}

describe('POST /api/sync/orders', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects cross-account account_id with 403 forbidden', async () => {
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: makeRouteSupabase({ authorizedProject: true }) as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['orders:sync'],
      createdBy: null,
    });

    const res = await POST(
      makeRequest({
        account_id: ACCOUNT_B,
        source_provider: 'firebase',
        source_project_id: 'zyphravision---1',
        source_document_id: 'order_1',
        source_updated_at: '2026-12-08T10:00:00.000Z',
      })
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe('forbidden');
  });

  it('rejects unauthorized Firebase project with 403 forbidden', async () => {
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: makeRouteSupabase({ authorizedProject: false }) as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['orders:sync'],
      createdBy: null,
    });

    const res = await POST(
      makeRequest({
        account_id: ACCOUNT_A,
        source_provider: 'firebase',
        source_project_id: 'rogue-firebase-project',
        source_document_id: 'order_1',
        source_updated_at: '2026-12-08T10:00:00.000Z',
      })
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe('forbidden');
  });

  it('rejects "delivered" as sync_status with 400 bad_request', async () => {
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: makeRouteSupabase({ authorizedProject: true }) as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['orders:sync'],
      createdBy: null,
    });

    const res = await POST(
      makeRequest({
        account_id: ACCOUNT_A,
        source_provider: 'firebase',
        source_project_id: 'zyphravision---1',
        source_document_id: 'order_1',
        sync_status: 'delivered',
        source_updated_at: '2026-12-08T10:00:00.000Z',
      })
    );

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error.code).toBe('bad_request');
  });

  it('syncs authorized order using verified ctx.accountId', async () => {
    const mockSupabase = makeRouteSupabase({ authorizedProject: true });
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: mockSupabase as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['orders:sync'],
      createdBy: null,
    });

    const res = await POST(
      makeRequest({
        source_provider: 'firebase',
        source_project_id: 'zyphravision---1',
        source_document_id: 'order_1',
        fulfillment_status: 'delivered',
        source_updated_at: '2026-12-08T10:00:00.000Z',
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.action).toBe('inserted');
    expect(json.data.id).toBe(ORDER_ID);
    expect(mockSupabase.rpc).toHaveBeenCalledTimes(1);
  });
});

const source = {
  source_provider: 'firebase',
  source_project_id: 'zyphravision---1',
  source_document_id: 'order_1',
  source_updated_at: '2026-12-08T10:00:00.000Z',
};

function authorize(db: ReturnType<typeof makeRouteSupabase>) {
  vi.mocked(requireApiKey).mockResolvedValue({
    authType: 'api_key', supabase: db as never, accountId: ACCOUNT_A, keyId: 'key-1',
    scopes: ['orders:sync'], createdBy: null,
  });
}

it('rejects a claimed customer that differs from the verified Core identity', async () => {
  const db = makeRouteSupabase({ authorizedProject: true, identityContact: ACCOUNT_A });
  authorize(db);
  const response = await POST(makeRequest({ ...source, firebase_customer_uid: 'uid', contact_id: ACCOUNT_B }));
  expect(response.status).toBe(403);
  expect(db.rpc).not.toHaveBeenCalled();
});

it('returns stored authoritative payment state for a stale event', async () => {
  const db = makeRouteSupabase({
    authorizedProject: true,
    order: { id: ORDER_ID, payment_status: 'verified_paid' },
    rpcData: [{ order_id: ORDER_ID, result_action: 'stale_ignored' }],
  });
  authorize(db);
  const response = await POST(makeRequest({ ...source, payment_status: 'pending' }));
  expect((await response.json()).data).toMatchObject({
    action: 'stale_ignored', order: { payment_status: 'verified_paid' },
  });
});
