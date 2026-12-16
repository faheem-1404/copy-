import { describe, expect, it, vi, beforeEach } from 'vitest';
import { POST, DELETE } from './route';
import { requireApiKey } from '@/lib/auth/api-context';

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: vi.fn(),
}));

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111';
const ACCOUNT_B = '99999999-9999-4999-8999-999999999999';
const CONTACT_A = '22222222-2222-4222-8222-222222222222';
const LINK_ID = '44444444-4444-4444-8444-444444444444';

function makeLinksSupabase(options: {
  authorizedProject?: boolean;
  contactOwned?: boolean;
  existingLink?: Record<string, unknown> | null;
}) {
  const auditSpy = vi.fn();
  const deleteSpy = vi.fn();

  const supabase = {
    from: (table: string) => {
      if (table === 'account_firebase_projects') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: options.authorizedProject ? { id: 'proj-1' } : null,
                    error: null,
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
                maybeSingle: async () => ({
                  data: options.contactOwned ? { id: CONTACT_A } : null,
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
              eq: () => ({
                maybeSingle: async () => ({
                  data: options.existingLink ?? null,
                  error: null,
                }),
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: options.existingLink ?? null,
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
          insert: (rows: unknown[]) => ({
            select: () => ({
              single: async () => ({
                data: {
                  id: LINK_ID,
                  ...(rows[0] as Record<string, unknown>),
                },
                error: null,
              }),
            }),
          }),
          update: (patch: Record<string, unknown>) => ({
            eq: () => ({
              select: () => ({
                single: async () => ({
                  data: {
                    id: LINK_ID,
                    account_id: ACCOUNT_A,
                    contact_id: CONTACT_A,
                    provider: 'firebase',
                    external_project_id: 'zyphravision---1',
                    external_uid: 'fb_uid_1',
                    ...patch,
                  },
                  error: null,
                }),
              }),
            }),
          }),
          delete: () => ({
            eq: () => ({
              eq: async () => {
                deleteSpy();
                return { error: null };
              },
            }),
          }),
        };
      }
      if (table === 'sync_audit') {
        return {
          insert: (row: unknown) => {
            auditSpy(row);
            return {
              select: () => ({
                single: async () => ({ data: { id: 'audit-1' }, error: null }),
              }),
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return { supabase, auditSpy, deleteSpy };
}

describe('/api/identity/links', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects cross-account account_id with 403', async () => {
    const { supabase } = makeLinksSupabase({ authorizedProject: true, contactOwned: true });
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: supabase as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['identity:resolve'],
      createdBy: null,
    });

    const res = await POST(
      new Request('http://localhost/api/identity/links', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          account_id: ACCOUNT_B,
          contact_id: CONTACT_A,
          external_project_id: 'zyphravision---1',
          external_uid: 'fb_uid_1',
        }),
      })
    );
    expect(res.status).toBe(403);
  });

  it('rejects cross-account contact_id with 403', async () => {
    const { supabase } = makeLinksSupabase({ authorizedProject: true, contactOwned: false });
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: supabase as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['identity:resolve'],
      createdBy: null,
    });

    const res = await POST(
      new Request('http://localhost/api/identity/links', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contact_id: CONTACT_A,
          external_project_id: 'zyphravision---1',
          external_uid: 'fb_uid_1',
        }),
      })
    );
    expect(res.status).toBe(403);
  });

  it('creates and verifies explicit link with audit entry', async () => {
    const { supabase, auditSpy } = makeLinksSupabase({
      authorizedProject: true,
      contactOwned: true,
    });
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: supabase as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['identity:resolve'],
      createdBy: null,
    });

    const res = await POST(
      new Request('http://localhost/api/identity/links', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contact_id: CONTACT_A,
          external_project_id: 'zyphravision---1',
          external_uid: 'fb_uid_1',
          verify: true,
        }),
      })
    );
    expect(res.status).toBe(201);
    const json = await res.json();
    expect(json.data.created).toBe(true);
    expect(json.data.link.verification_status).toBe('verified');
    expect(auditSpy).toHaveBeenCalledTimes(1);
  });

  it('unlinks identity without modifying contact and logs audit entry', async () => {
    const { supabase, auditSpy, deleteSpy } = makeLinksSupabase({
      existingLink: {
        id: LINK_ID,
        account_id: ACCOUNT_A,
        provider: 'firebase',
        external_project_id: 'zyphravision---1',
        external_uid: 'fb_uid_1',
      },
    });
    vi.mocked(requireApiKey).mockResolvedValue({
      authType: 'api_key',
      supabase: supabase as never,
      accountId: ACCOUNT_A,
      keyId: 'key-1',
      scopes: ['identity:resolve'],
      createdBy: null,
    });

    const res = await DELETE(
      new Request(`http://localhost/api/identity/links?id=${LINK_ID}`, {
        method: 'DELETE',
      })
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.unlinked).toBe(true);
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(auditSpy).toHaveBeenCalledTimes(1);
  });
});
