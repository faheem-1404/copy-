import { describe, expect, it, vi, beforeEach } from 'vitest';
import { POST } from './route';
import { requireApiKey } from '@/lib/auth/api-context';

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: vi.fn(),
}));

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '99999999-9999-4999-8999-999999999999';
const CONTACT_A = '22222222-2222-4222-8222-222222222222';

function makeResolveRouteSupabase(authorizedProject: boolean) {
  return {
    from: (table: string) => {
      if (table === 'account_firebase_projects') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: authorizedProject ? { id: 'proj-auth-1' } : null,
                    error: null,
                  }),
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
              eq: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: {
                        id: 'link-1',
                        contact_id: CONTACT_A,
                        verification_status: 'verified',
                      },
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'contacts') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                single: async () => ({
                  data: {
                    id: CONTACT_A,
                    name: 'Test Customer',
                    email: 'cust@example.com',
                    phone: '919876543210',
                    wa_user_id: null,
                  },
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };
}

function makeRequest(body: Record<string, unknown>) {
  return new Request('http://localhost/api/identity/resolve', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer wacrm_live_test_key',
    },
    body: JSON.stringify(body),
  });
}

describe('POST /api/identity/resolve', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects cross-account account_id with 403 forbidden', async () => {
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: makeResolveRouteSupabase(true) as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['identity:resolve'],
      createdBy: null,
    });

    const res = await POST(
      makeRequest({
        account_id: ACCOUNT_B,
        firebase_project_id: 'zyphravision---1',
        firebase_uid: 'uid_123',
      })
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe('forbidden');
  });

  it('rejects unauthorized Firebase project with 403 forbidden', async () => {
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: makeResolveRouteSupabase(false) as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['identity:resolve'],
      createdBy: null,
    });

    const res = await POST(
      makeRequest({
        account_id: ACCOUNT_A,
        firebase_project_id: 'unauthorized-proj',
        firebase_uid: 'uid_123',
      })
    );

    expect(res.status).toBe(403);
    const json = await res.json();
    expect(json.error.code).toBe('forbidden');
  });

  it('resolves authorized identity for verified ctx.accountId', async () => {
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: makeResolveRouteSupabase(true) as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['identity:resolve'],
      createdBy: null,
    });

    const res = await POST(
      makeRequest({
        firebase_project_id: 'zyphravision---1',
        firebase_uid: 'uid_123',
      })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.result).toBe('linked');
    expect(json.data.contactId).toBe(CONTACT_A);
  });
});
