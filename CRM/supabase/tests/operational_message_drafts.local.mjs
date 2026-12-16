// Disposable PostgreSQL fixture. Pass the absolute path to a local PGlite
// runtime as the sole argument. The database lives in memory.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

if (!process.argv[2]) throw new Error('Provide a local PGlite entry file.');
const { PGlite } = await import(pathToFileURL(resolve(process.argv[2])).href);
const db = new PGlite();
const a = '11111111-0000-4000-8000-000000000000';
const b = '22222222-0000-4000-8000-000000000000';
const user = '33333333-0000-4000-8000-000000000000';
const thread = '44444444-0000-4000-8000-000000000000';
const draft = '55555555-0000-4000-8000-000000000000';

try {
  await db.exec(`
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (id uuid PRIMARY KEY);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS
      $$ SELECT nullif(current_setting('test.user', true), '')::uuid $$;
    CREATE TABLE accounts (id uuid PRIMARY KEY, owner_user_id uuid);
    CREATE TABLE profiles (account_id uuid, user_id uuid, account_role text);
    CREATE TABLE conversations (id uuid PRIMARY KEY, account_id uuid NOT NULL);
    CREATE TABLE account_invitations (
      token_hash text, account_id uuid, role text, accepted_at timestamptz,
      expires_at timestamptz, accepted_by_user_id uuid
    );
    CREATE TABLE external_order_requests (account_id uuid, request_status text);
    ALTER TABLE external_order_requests ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE ON external_order_requests TO authenticated;
    CREATE POLICY test_visible_orders ON external_order_requests FOR SELECT
      TO authenticated USING (account_id = current_setting('test.account')::uuid);
    CREATE FUNCTION is_account_member(target_account uuid, minimum text DEFAULT 'viewer')
      RETURNS boolean LANGUAGE sql AS $$ SELECT target_account = current_setting('test.account')::uuid
      AND CASE current_setting('test.role') WHEN 'viewer' THEN 1 WHEN 'agent' THEN 2 ELSE 3 END
      >= CASE minimum WHEN 'viewer' THEN 1 WHEN 'agent' THEN 2 ELSE 3 END $$;
    INSERT INTO auth.users VALUES ('${user}');
    INSERT INTO accounts VALUES ('${a}', '${user}'), ('${b}', NULL);
    INSERT INTO profiles VALUES ('${a}', '${user}', 'owner');
    INSERT INTO account_invitations VALUES ('fixture', '${b}', 'agent', NULL, now() + interval '1 hour', NULL);
    INSERT INTO conversations VALUES ('${thread}', '${b}');
  `);
  const migration = (name) => readFile(new URL('../migrations/' + name, import.meta.url), 'utf8');
  await db.exec(await migration('073_operational_message_drafts.sql'));
  const reviews = await migration('074_draft_and_order_review_guards.sql');
  const dependencies = [...new Set([...reviews.matchAll(/FROM (\w+) WHERE account_id = v_old_account_id/g)].map((match) => match[1]))];
  for (const table of dependencies) {
    await db.exec(`CREATE TABLE IF NOT EXISTS public.${table} (account_id uuid)`);
  }
  await db.exec(reviews);
  await db.exec("SET ROLE service_role");
  await db.query("INSERT INTO operational_template_versions (account_id, template_key, version, definition) VALUES ($1, 'example.key', 1, '{}'), ($1, 'example.key', 2, '{}'), ($2, 'other.key', 1, '{}')", [a, b]);
  const insert = `INSERT INTO operational_message_drafts (account_id, request_id, conversation_id, template_key, template_version, event_key, audience, channel, language, body)
    VALUES ($1, $2, $3, 'example.key', 2, 'vendor.rfq_created', 'vendor', 'whatsapp', 'en', 'Reviewed RFQ draft')`;
  await assert.rejects(db.query(insert, [a, draft, thread]), { code: '42501' });
  await db.query(insert, [a, draft, null]);
  await assert.rejects(db.query(insert, [a, draft, null]), { code: '23505' });
  await db.exec("RESET ROLE; SET ROLE authenticated");
  await db.query("SELECT set_config('test.account', $1, false), set_config('test.user', $2, false), set_config('test.role', 'admin', false)", [a, user]);
  assert.deepEqual((await db.query('SELECT template_key, version FROM operational_templates_current')).rows, [{ template_key: 'example.key', version: 2 }]);
  assert.equal((await db.query('SELECT request_id FROM operational_message_drafts')).rows.length, 1);
  await assert.rejects(db.query("SELECT redeem_invitation('fixture')"), { code: '23505' });
  await assert.rejects(db.query(insert, [a, draft, null]), { code: '42501' });
  await assert.rejects(db.query("INSERT INTO external_order_requests VALUES ($1, 'confirmed_by_firebase')", [a]), { code: '42501' });
  await db.query("INSERT INTO external_order_requests VALUES ($1, 'pending_review')", [a]);
  await assert.rejects(db.query("UPDATE external_order_requests SET request_status = 'confirmed_by_firebase'"), { code: '42501' });
  assert.equal((await db.query("UPDATE external_order_requests SET request_status = 'approved_for_firebase' RETURNING *")).rows.length, 1);
  assert.equal((await db.query("UPDATE external_order_requests SET request_status = 'rejected' RETURNING *")).rows.length, 0);
  await db.exec("SET test.role = 'viewer'");
  assert.equal((await db.query('SELECT request_id FROM operational_message_drafts')).rows.length, 0);
  assert.equal((await db.query('SELECT template_key FROM operational_templates_current')).rows.length, 0);
  console.log('Operational migrations passed disposable PostgreSQL fixture checks.');
} finally {
  await db.close();
}
