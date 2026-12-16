import { describe, expect, it, beforeEach, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  listIdentityLinks,
  getIdentityLinkByKey,
  createIdentityLink,
  updateIdentityLinkVerification,
  deleteIdentityLink,
  ExternalProvider,
  VerificationStatus,
  type IdentityLinkCreate,
} from './external-identity';

type IdentityLinkRow = {
  id: string;
  account_id: string;
  contact_id: string;
  provider: string;
  external_project_id: string;
  external_uid: string;
  verification_status: string;
  linking_method?: string | null;
  verified_at?: string | null;
  created_at: string;
  updated_at: string;
};

function makeIdentityDb(script: {
  links?: IdentityLinkRow[];
  getLinkByKeyResult?: IdentityLinkRow | null;
  insertLinkResult?: IdentityLinkRow;
  insertLinkError?: { code?: string };
  updateLinkResult?: IdentityLinkRow;
  deleteLinkError?: { code?: string; message?: string } | null;
}) {
  const deleteSpy = vi.fn();

  return {
    deleteSpy,
    client: {
      from: () => {
        let mode: 'select' | 'insert' | 'update' | 'delete' = 'select';
        const filters: Record<string, unknown> = {};

        const matchesFilters = (row: IdentityLinkRow) =>
          Object.entries(filters).every(
            ([k, v]) => (row as Record<string, unknown>)[k] === v
          );

        const builder: Record<string, unknown> = {
          select: () => builder,
          eq: (column: string, value: unknown) => {
            filters[column] = value;
            return builder;
          },
          maybeSingle: () => {
            if (script.getLinkByKeyResult !== undefined) {
              return Promise.resolve({
                data: script.getLinkByKeyResult,
                error: null,
              });
            }
            const match = (script.links ?? []).find(matchesFilters) ?? null;
            return Promise.resolve({ data: match, error: null });
          },
          insert: () => {
            mode = 'insert';
            return builder;
          },
          update: () => {
            mode = 'update';
            return builder;
          },
          delete: () => {
            mode = 'delete';
            deleteSpy();
            return builder;
          },
          single: () => {
            if (mode === 'update') {
              return Promise.resolve({
                data: script.updateLinkResult ?? null,
                error: null,
              });
            }
            if (script.insertLinkError) {
              return Promise.resolve({
                data: null,
                error: script.insertLinkError,
              });
            }
            return Promise.resolve({
              data: script.insertLinkResult ?? {
                ...IdentityLinkRowDefault,
                id: uuidv4(),
              },
              error: null,
            });
          },
          then: (
            resolve: (value: { data: unknown; error: unknown }) => void
          ) => {
            if (mode === 'delete') {
              return Promise.resolve({
                data: null,
                error: script.deleteLinkError ?? null,
              }).then(resolve);
            }
            const filtered = (script.links ?? []).filter(matchesFilters);
            return Promise.resolve({ data: filtered, error: null }).then(
              resolve
            );
          },
        };

        return builder;
      },
    } as unknown as SupabaseClient,
  };
}

const nowIso = '2024-01-15T10:00:00.000Z';

const IdentityLinkRowDefault: IdentityLinkRow = {
  id: 'default-link',
  account_id: 'acct_123',
  contact_id: 'c1',
  provider: 'firebase',
  external_project_id: 'proj_test',
  external_uid: 'uid_123',
  verification_status: 'unverified',
  created_at: nowIso,
  updated_at: nowIso,
};

function makeLinkRow(overrides: Partial<IdentityLinkRow> = {}): IdentityLinkRow {
  return {
    ...IdentityLinkRowDefault,
    ...overrides,
  };
}

function uuidv4(): string {
  return 'test-uuid-' + Math.random().toString(36).slice(2, 11);
}

describe('External Identity Links CRUD', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('listIdentityLinks', () => {
    it('returns all identity links for an account', async () => {
      const { client } = makeIdentityDb({
        links: [
          makeLinkRow({
            id: 'link1',
            contact_id: 'c1',
            external_project_id: 'proj_1',
            external_uid: 'uid_1',
            verification_status: 'verified',
          }),
          makeLinkRow({
            id: 'link2',
            contact_id: 'c2',
            external_project_id: 'proj_1',
            external_uid: 'uid_2',
            verification_status: 'unverified',
          }),
        ],
      });

      const data = await listIdentityLinks(client, 'acct_123');

      expect(data.length).toBe(2);
      expect(data[0]?.id).toBe('link1');
      expect(data[1]?.verification_status).toBe('unverified');
    });

    it('returns empty array when no links exist', async () => {
      const { client } = makeIdentityDb({ links: [] });

      const data = await listIdentityLinks(client, 'acct_123');

      expect(data).toEqual([]);
    });

    it('isolates links by account_id', async () => {
      const { client } = makeIdentityDb({
        links: [
          makeLinkRow({ id: 'link1', account_id: 'acct_123' }),
          makeLinkRow({ id: 'link2', account_id: 'acct_other' }),
        ],
      });

      const data = await listIdentityLinks(client, 'acct_123');

      expect(data).toHaveLength(1);
      expect(data[0]?.id).toBe('link1');
    });
  });

  describe('getIdentityLinkByKey', () => {
    it('finds an existing link by canonical key', async () => {
      const { client } = makeIdentityDb({
        links: [
          makeLinkRow({
            id: 'link1',
            external_project_id: 'proj_1',
            external_uid: 'uid_1',
            verification_status: 'verified',
          }),
        ],
      });

      const result = await getIdentityLinkByKey(
        client,
        'acct_123',
        ExternalProvider.Firebase,
        'proj_1',
        'uid_1'
      );

      expect(result?.id).toBe('link1');
      expect(result?.verification_status).toBe('verified');
    });

    it('returns null when no link matches the key', async () => {
      const { client } = makeIdentityDb({
        links: [
          makeLinkRow({
            id: 'link1',
            external_project_id: 'proj_1',
            external_uid: 'uid_1',
            verification_status: 'unverified',
          }),
        ],
      });

      const result = await getIdentityLinkByKey(
        client,
        'acct_123',
        ExternalProvider.Firebase,
        'proj_1',
        'uid_999'
      );

      expect(result).toBeNull();
    });
  });

  describe('createIdentityLink', () => {
    it('creates a new identity link with verification_status = unverified', async () => {
      const { client } = makeIdentityDb({
        insertLinkResult: makeLinkRow({
          id: 'new_link',
          external_project_id: 'proj_1',
          external_uid: 'uid_1',
          verification_status: 'unverified',
          linking_method: 'email_match',
        }),
      });

      const link: IdentityLinkCreate = {
        account_id: 'acct_123',
        contact_id: 'c1',
        provider: ExternalProvider.Firebase,
        external_project_id: 'proj_1',
        external_uid: 'uid_1',
        linking_method: 'email_match',
      };

      const result = await createIdentityLink(client, link);

      expect(result.id).toBe('new_link');
      expect(result.verification_status).toBe('unverified');
      expect(result.linking_method).toBe('email_match');
    });

    it('fails with unique constraint violation on duplicate link', async () => {
      const { client } = makeIdentityDb({
        links: [
          makeLinkRow({
            id: 'existing_link',
            external_project_id: 'proj_1',
            external_uid: 'uid_1',
          }),
        ],
        insertLinkError: { code: '23505' },
      });

      const link: IdentityLinkCreate = {
        account_id: 'acct_123',
        contact_id: 'c1',
        provider: ExternalProvider.Firebase,
        external_project_id: 'proj_1',
        external_uid: 'uid_1',
      };

      await expect(createIdentityLink(client, link)).rejects.toThrow();
    });
  });

  describe('updateIdentityLinkVerification', () => {
    it('updates verification status to verified', async () => {
      const { client } = makeIdentityDb({
        links: [
          makeLinkRow({
            id: 'link1',
            external_project_id: 'proj_1',
            external_uid: 'uid_1',
            verification_status: 'unverified',
          }),
        ],
        updateLinkResult: makeLinkRow({
          id: 'link1',
          verification_status: VerificationStatus.Verified,
          verified_at: nowIso,
          linking_method: 'email_match',
        }),
      });

      const result = await updateIdentityLinkVerification(client, 'link1', {
        verification_status: VerificationStatus.Verified,
      });

      expect(result.verification_status).toBe('verified');
      expect(result.verified_at).toBeDefined();
    });

    it('preserves existing verified_at when updating from unverified to verified', async () => {
      const preservedAt = '2024-01-15T10:00:00.000Z';
      const { client } = makeIdentityDb({
        links: [
          makeLinkRow({
            id: 'link1',
            external_project_id: 'proj_1',
            external_uid: 'uid_1',
            verification_status: 'unverified',
            verified_at: preservedAt,
          }),
        ],
        updateLinkResult: makeLinkRow({
          id: 'link1',
          verification_status: VerificationStatus.Verified,
          verified_at: preservedAt,
        }),
      });

      const result = await updateIdentityLinkVerification(client, 'link1', {
        verification_status: VerificationStatus.Verified,
      });

      expect(result.verification_status).toBe('verified');
      expect(result.verified_at).toBe(preservedAt);
    });
  });

  describe('deleteIdentityLink', () => {
    it('deletes an identity link successfully', async () => {
      const { client, deleteSpy } = makeIdentityDb({
        links: [
          makeLinkRow({
            id: 'link1',
            external_project_id: 'proj_1',
            external_uid: 'uid_1',
          }),
        ],
      });

      await expect(
        deleteIdentityLink(client, 'link1', 'acct_123')
      ).resolves.toBeUndefined();
      expect(deleteSpy).toHaveBeenCalledTimes(1);
    });
  });
});
