import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_SCOPES, isApiScope } from '@/lib/api-keys/scopes';
import { redactErrorMessage } from '@/lib/sync/sync-audit';
import { isOrderSyncStatus, OrderSyncStatus } from '@/lib/sync/order-sync';

const MIGRATIONS_DIR = join(process.cwd(), 'supabase', 'migrations');

function readMigration(filename: string): string {
  return readFileSync(join(MIGRATIONS_DIR, filename), 'utf8');
}

describe('Security & hardening verification', () => {
  describe('API scopes', () => {
    it('registers identity:resolve and orders:sync scopes', () => {
      expect(isApiScope('identity:resolve')).toBe(true);
      expect(isApiScope('orders:sync')).toBe(true);
      expect(API_SCOPES).toContain('identity:resolve');
      expect(API_SCOPES).toContain('orders:sync');
    });
  });

  describe('PII and credential redaction in sync_audit', () => {
    it('redacts E.164 phone numbers', () => {
      expect(
        redactErrorMessage('Failed for +14155550123 during sync')
      ).toBe('Failed for [phone number redacted] during sync');
    });

    it('redacts email addresses', () => {
      expect(
        redactErrorMessage('Duplicate email alice.smith@example.com found')
      ).toBe('Duplicate email [email redacted] found');
    });

    it('redacts Google/Firebase OAuth tokens and API keys', () => {
      expect(
        redactErrorMessage('Token ya29.a0AfH6SMBx12345 and key AIzaSyD1234567890abc')
      ).toBe('Token [Firebase token redacted] and key [AIzaSy key redacted]');
    });
  });

  describe('OrderSyncStatus enum semantics', () => {
    it('excludes fulfillment states such as delivered', () => {
      expect(Object.values(OrderSyncStatus)).toEqual(['pending', 'synced', 'failed']);
      expect(isOrderSyncStatus('delivered')).toBe(false);
    });
  });

  describe('SQL migrations 062-065 static security invariants', () => {
    it('uses distinct dollar-quoting tags without nested $$ collisions', () => {
      for (const file of [
        '062_external_identity_links.sql',
        '063_external_orders.sql',
        '064_sync_audit.sql',
        '065_external_auth_and_upsert_rpc.sql',
      ]) {
        const sql = readMigration(file);
        expect(sql).not.toContain('$$');
      }
    });

    it('attaches contact-account validation triggers on external_identity_links and external_orders', () => {
      const m062 = readMigration('062_external_identity_links.sql');
      expect(m062).toContain('CREATE TRIGGER trg_verify_identity_link_contact_account');
      expect(m062).toContain('BEFORE INSERT OR UPDATE ON public.external_identity_links');

      const m063 = readMigration('063_external_orders.sql');
      expect(m063).toContain('CREATE TRIGGER trg_verify_external_order_contact_account');
      expect(m063).toContain('BEFORE INSERT OR UPDATE ON public.external_orders');
    });

    it('secures sync_audit with no WITH CHECK (true) and ON DELETE RESTRICT', () => {
      const m064 = readMigration('064_sync_audit.sql');
      expect(m064).not.toMatch(/WITH\s+CHECK\s*\(\s*true\s*\)/i);
      expect(m064).toContain('REFERENCES public.accounts(id) ON DELETE RESTRICT');
      expect(m064).toContain('REVOKE ALL ON TABLE public.sync_audit FROM PUBLIC, anon, authenticated');
      expect(m064).toContain('CREATE TRIGGER trg_prevent_sync_audit_mutation');
    });

    it('restricts upsert_external_order to service_role and validates account + Firebase project', () => {
      const m065 = readMigration('065_external_auth_and_upsert_rpc.sql');
      expect(m065).not.toContain('v_existing_source_updated_at');
      expect(m065).toContain('is_firebase_project_authorized(p_account_id, p_source_project_id)');
      expect(m065).toContain('ON CONFLICT ON CONSTRAINT uq_external_orders_source');
      expect(m065).toContain('FROM PUBLIC, anon, authenticated');
      expect(m065).toContain('TO service_role');
    });
  });
});
