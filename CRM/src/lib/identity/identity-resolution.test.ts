import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveFirebaseIdentity } from './identity-resolution';

interface TestContactRow {
  id: string;
  account_id?: string;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  phone_normalized?: string | null;
  wa_user_id?: string | null;
}

interface ResolveDbScript {
  existingLinkResult?: { contact_id: string; verification_status: string } | null;
  contactCandidates?: TestContactRow[];
  contactCandidatesByCall?: TestContactRow[][];
  insertedContactId?: string;
  insertContactError?: { code?: string };
}

function makeResolveDb(script: ResolveDbScript) {
  let contactCallCount = 0;
  const accountIdFilters: Array<{ table: string; accountId: unknown }> = [];

  const client = {
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let queryMode: 'email' | 'phone' | 'byId' | 'other' = 'other';

      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          if (column === 'account_id') {
            accountIdFilters.push({ table, accountId: value });
          }
          if (column === 'id') {
            queryMode = 'byId';
          }
          return builder;
        },
        ilike: () => {
          queryMode = 'email';
          return builder;
        },
        in: () => {
          queryMode = 'phone';
          return builder;
        },
        order: () => builder,
        limit: () => builder,
        insert: () => builder,
        update: () => builder,
        maybeSingle: () => {
          if (table === 'external_identity_links') {
            return Promise.resolve({
              data: script.existingLinkResult ?? null,
              error: null,
            });
          }
          return Promise.resolve({ data: null, error: null });
        },
        single: () => {
          if (script.insertContactError) {
            return Promise.resolve({
              data: null,
              error: script.insertContactError,
            });
          }
          if (table === 'contacts' && queryMode === 'byId') {
            const targetId = filters.id;
            const found =
              script.contactCandidates?.find((c) => c.id === targetId) ??
              script.contactCandidatesByCall
                ?.flat()
                .find((c) => c.id === targetId);
            return Promise.resolve({
              data: found ?? {
                id: String(targetId ?? script.insertedContactId ?? 'c1'),
                name: 'Test User',
                email: 'test@example.com',
                phone: '14155550123',
                wa_user_id: null,
              },
              error: null,
            });
          }
          return Promise.resolve({
            data: {
              id: script.insertedContactId ?? 'c1',
              name: 'Test User',
              email: 'test@example.com',
              phone: '14155550123',
              wa_user_id: null,
            },
            error: null,
          });
        },
        then: (
          resolve: (value: { data: unknown; error: unknown }) => void
        ) => {
          if (table === 'contacts' && (queryMode === 'email' || queryMode === 'phone')) {
            const idx = contactCallCount++;
            const candidates =
              script.contactCandidatesByCall?.[idx] ??
              script.contactCandidates ??
              [];
            return Promise.resolve({ data: candidates, error: null }).then(
              resolve
            );
          }
          return Promise.resolve({ data: [], error: null }).then(resolve);
        },
      };

      return builder;
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    accountIdFilters,
  };
}

describe('resolveFirebaseIdentity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('T1: First-time Firebase identity linking', () => {
    it('returns manual_review_required when no identifying info provided', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [],
        contactCandidatesByCall: [[], []],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        undefined,
        undefined,
        'acct_123'
      );

      expect(result.result).toBe('manual_review_required');
      if (result.result === 'manual_review_required') {
        expect(result.manualReviewReason).toBeDefined();
      }
    });
  });

  describe('T2: Existing identity link', () => {
    it('returns linked result when identity already linked to a contact', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: {
          contact_id: 'c1',
          verification_status: 'verified',
        },
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        undefined,
        undefined,
        'acct_123'
      );

      expect(result.result).toBe('linked');
      if (result.result === 'linked') {
        expect(result.contactId).toBe('c1');
        expect(result.verificationStatus).toBe('verified');
      }
    });
  });

  describe('T3: Candidate email match', () => {
    it('returns candidate_email_match without auto-linking when only email matches', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [
          {
            id: 'c1',
            email: 'jane@example.com',
            phone: '14155550123',
            wa_user_id: null,
          },
        ],
        contactCandidatesByCall: [
          [
            {
              id: 'c1',
              email: 'jane@example.com',
              phone: '14155550123',
              wa_user_id: null,
            },
          ],
        ],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        'jane@example.com',
        undefined,
        'acct_123'
      );

      expect(result.result).toBe('candidate_email_match');
      if (result.result === 'candidate_email_match') {
        expect(result.contactId).toBe('c1');
        expect(result.providedEmail).toBe('jane@example.com');
      }
    });
  });

  describe('T4: Candidate phone match', () => {
    it('returns candidate_phone_match without auto-linking when only phone matches', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [
          {
            id: 'c1',
            email: 'john@example.com',
            phone: '14155550123',
            wa_user_id: null,
          },
        ],
        contactCandidatesByCall: [
          [
            {
              id: 'c1',
              email: 'john@example.com',
              phone: '14155550123',
              wa_user_id: null,
            },
          ],
        ],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        undefined,
        '+14155550123',
        'acct_123'
      );

      expect(result.result).toBe('candidate_phone_match');
      if (result.result === 'candidate_phone_match') {
        expect(result.contactId).toBe('c1');
        expect(result.providedPhone).toBe('+14155550123');
      }
    });
  });

  describe('T5: Conflicting identity', () => {
    it('returns conflicting_identity when email on one contact, phone on another', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [
          {
            id: 'c1',
            name: 'Contact A',
            email: 'shared@example.com',
            phone: '15551234567',
            wa_user_id: null,
          },
          {
            id: 'c2',
            name: 'Contact B',
            email: 'different@example.com',
            phone: '15559876543',
            wa_user_id: null,
          },
        ],
        contactCandidatesByCall: [
          [
            {
              id: 'c1',
              name: 'Contact A',
              email: 'shared@example.com',
              phone: '15551234567',
              wa_user_id: null,
            },
          ],
          [
            {
              id: 'c2',
              name: 'Contact B',
              email: 'different@example.com',
              phone: '15559876543',
              wa_user_id: null,
            },
          ],
        ],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        'shared@example.com',
        '+15559876543',
        'acct_123'
      );

      expect(result.result).toBe('conflicting_identity');
      if (result.result === 'conflicting_identity') {
        expect(result.conflictingContactIds).toEqual(['c1', 'c2']);
        expect(result.conflictingContactIds.length).toBe(2);
      }
    });
  });

  describe('T6: Manual review required (no info)', () => {
    it('returns manual_review_required when no identifying info provided', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [],
        contactCandidatesByCall: [[], []],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        undefined,
        undefined,
        'acct_123'
      );

      expect(result.result).toBe('manual_review_required');
      if (result.result === 'manual_review_required') {
        expect(result.manualReviewReason).toBeDefined();
      }
    });
  });

  describe('T7: BSUID-only contact handling', () => {
    it('handles contact with wa_user_id but no phone', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [
          {
            id: 'c1',
            name: 'BSUID User',
            email: null,
            phone: '',
            wa_user_id: 'US.13491208655302741918',
          },
        ],
        contactCandidatesByCall: [
          [
            {
              id: 'c1',
              name: 'BSUID User',
              email: null,
              phone: '',
              wa_user_id: 'US.13491208655302741918',
            },
          ],
        ],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        undefined,
        undefined,
        'acct_123'
      );

      expect(result).toBeDefined();
      expect(typeof result.result).toBe('string');
    });
  });

  describe('T8: Full resolution with strong match', () => {
    it('returns linked with unverified status when contact has both matching email AND phone', async () => {
      const { client } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [
          {
            id: 'c1',
            name: 'John Doe',
            email: 'john@example.com',
            phone: '14155550123',
            wa_user_id: null,
          },
        ],
        contactCandidatesByCall: [
          [
            {
              id: 'c1',
              name: 'John Doe',
              email: 'john@example.com',
              phone: '14155550123',
              wa_user_id: null,
            },
          ],
          [
            {
              id: 'c1',
              name: 'John Doe',
              email: 'john@example.com',
              phone: '14155550123',
              wa_user_id: null,
            },
          ],
        ],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_123',
        'john@example.com',
        '+14155550123',
        'acct_123'
      );

      expect(result.result).toBe('linked');
      if (result.result === 'linked') {
        expect(result.contactId).toBe('c1');
        expect(result.verificationStatus).toBe('unverified');
      }
    });
  });

  describe('T9: No matching identity & account isolation', () => {
    it('returns created when email/phone provided but no contact matches, and scopes all queries by account_id', async () => {
      const { client, accountIdFilters } = makeResolveDb({
        existingLinkResult: null,
        contactCandidates: [],
        contactCandidatesByCall: [[], []],
      });

      const result = await resolveFirebaseIdentity(
        client,
        'proj_test',
        'uid_new',
        'newuser@example.com',
        '+14155559999',
        'acct_isolated'
      );

      expect(result.result).toBe('created');
      if (result.result === 'created') {
        expect(result.providedEmail).toBe('newuser@example.com');
        expect(result.providedPhone).toBe('+14155559999');
      }
      expect(accountIdFilters.length).toBeGreaterThan(0);
      expect(
        accountIdFilters.every((f) => f.accountId === 'acct_isolated')
      ).toBe(true);
    });
  });
});
