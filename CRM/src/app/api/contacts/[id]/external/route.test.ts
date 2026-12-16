import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { requireRole } from '@/lib/auth/account';
import {
  getContactExternalContext,
  getContactTimeline,
} from '@/lib/sync/crm-integration';

vi.mock('@/lib/auth/account', () => ({
  requireRole: vi.fn(),
  toErrorResponse: vi.fn((err: unknown) => {
    const msg = err instanceof Error ? err.message : 'Internal error';
    return new Response(JSON.stringify({ error: msg }), { status: 500 });
  }),
}));

vi.mock('@/lib/sync/crm-integration', () => ({
  getContactExternalContext: vi.fn(),
  getContactTimeline: vi.fn(),
}));

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
const CONTACT_ID = '22222222-2222-4222-8222-222222222222';

describe('GET /api/contacts/[id]/external', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(requireRole).mockResolvedValue({
      supabase: {} as never,
      userId: 'user-1',
      accountId: ACCOUNT_ID,
      role: 'viewer',
      account: { id: ACCOUNT_ID, name: 'Test Account' },
    });
  });

  it('rejects invalid contact UUID with 400', async () => {
    const res = await GET(
      new Request('http://localhost/api/contacts/not-a-uuid/external'),
      { params: Promise.resolve({ id: 'not-a-uuid' }) }
    );
    expect(res.status).toBe(400);
  });

  it('returns 404 when contact is not in the caller account', async () => {
    vi.mocked(getContactExternalContext).mockResolvedValue(null);

    const res = await GET(
      new Request(`http://localhost/api/contacts/${CONTACT_ID}/external`),
      { params: Promise.resolve({ id: CONTACT_ID }) }
    );

    expect(res.status).toBe(404);
    expect(getContactExternalContext).toHaveBeenCalledWith(
      expect.anything(),
      ACCOUNT_ID,
      CONTACT_ID,
      { page: 1, limit: 10 }
    );
  });

  it('returns paginated external context and optional timeline', async () => {
    vi.mocked(getContactExternalContext).mockResolvedValue({
      contactId: CONTACT_ID,
      accountId: ACCOUNT_ID,
      identityLinks: [],
      orders: [],
      totalOrders: 0,
      page: 2,
      limit: 5,
      totalPages: 1,
      latestOrder: null,
      summary: {
        hasVerifiedLink: false,
        firebaseUid: null,
        firebaseProjectId: null,
        verificationStatus: null,
        totalOrders: 0,
        totalSpent: null,
        currency: 'INR',
      },
    });
    vi.mocked(getContactTimeline).mockResolvedValue([
      {
        id: 'evt-1',
        type: 'order_created',
        origin: 'firebase_source',
        timestamp: '2026-01-01T00:00:00Z',
        title: 'Website order ETD-1001 placed',
      },
    ]);

    const res = await GET(
      new Request(
        `http://localhost/api/contacts/${CONTACT_ID}/external?page=2&limit=5&include=timeline`
      ),
      { params: Promise.resolve({ id: CONTACT_ID }) }
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data.contactId).toBe(CONTACT_ID);
    expect(json.data.timeline).toHaveLength(1);
    expect(getContactTimeline).toHaveBeenCalledWith(
      expect.anything(),
      ACCOUNT_ID,
      CONTACT_ID
    );
  });
});
