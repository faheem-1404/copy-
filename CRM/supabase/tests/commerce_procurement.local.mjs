// Run only against an in-memory database. Point ELECTRODY_PGLITE_MODULE at
// a temporary installation of PGlite. No CRM or staging credentials are used.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const modulePath = process.env.ELECTRODY_PGLITE_MODULE
if (!modulePath) throw new Error('Set ELECTRODY_PGLITE_MODULE to PGlite’s dist/index.js')
const { PGlite } = await import(pathToFileURL(modulePath).href)
const db = new PGlite()
const ids = Array.from({ length: 32 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`)
const [a, b, owner, agent, outside, contact, other, thread, otherThread, order, vendor, rfq, response, purchase, receipt, message, request] = ids

const fixtures = `
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
CREATE TYPE account_role_enum AS ENUM ('viewer', 'agent', 'admin', 'owner');
CREATE TABLE accounts(id uuid PRIMARY KEY, owner_user_id uuid REFERENCES auth.users(id));
CREATE TABLE profiles(user_id uuid PRIMARY KEY REFERENCES auth.users(id), account_id uuid REFERENCES accounts(id), account_role account_role_enum);
CREATE TABLE account_invitations(token_hash text, accepted_at timestamptz, expires_at timestamptz, role account_role_enum, account_id uuid);
CREATE FUNCTION public.is_account_member(a uuid, r account_role_enum DEFAULT 'viewer') RETURNS boolean
LANGUAGE sql SECURITY DEFINER AS $$ SELECT EXISTS(SELECT 1 FROM public.profiles WHERE account_id=a AND user_id=auth.uid() AND account_role>=r) $$;
CREATE TABLE contacts(id uuid PRIMARY KEY, account_id uuid REFERENCES accounts(id));
CREATE TABLE external_orders(id uuid PRIMARY KEY, account_id uuid REFERENCES accounts(id), contact_id uuid REFERENCES contacts(id),
  source_provider text, source_project_id text, firebase_customer_uid text, sync_status text);
CREATE TABLE external_identity_links(account_id uuid, contact_id uuid, provider text, external_project_id text, external_uid text, verification_status text);
CREATE TABLE conversations(id uuid PRIMARY KEY, account_id uuid REFERENCES accounts(id), contact_id uuid REFERENCES contacts(id),
  enquiry_type text, enquiry_issue_flagged boolean DEFAULT false, linked_external_order_id uuid REFERENCES external_orders(id),
  status text DEFAULT 'open', assigned_agent_id uuid, unread_count integer DEFAULT 0,
  last_message_text text, last_message_at timestamptz, closed_at timestamptz, updated_at timestamptz);
CREATE TABLE contact_notes(account_id uuid, user_id uuid, contact_id uuid NOT NULL, note_text text NOT NULL);
CREATE TABLE messages(id uuid PRIMARY KEY, conversation_id uuid REFERENCES conversations(id), sender_type text, message_id text,
  content_type text, content_text text, created_at timestamptz, UNIQUE(conversation_id,message_id));
CREATE TABLE conversation_ai_state(conversation_id uuid PRIMARY KEY REFERENCES conversations(id), account_id uuid,
  version integer, state jsonb, updated_at timestamptz DEFAULT now());
CREATE TABLE crm_quotes(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid, conversation_id uuid REFERENCES conversations(id),
  quote_version integer, status text DEFAULT 'open', quote_data jsonb, expires_at timestamptz, created_at timestamptz DEFAULT now(), confirmed_at timestamptz,
  UNIQUE(account_id,conversation_id,quote_version));
GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT UPDATE ON conversations TO authenticated;
GRANT INSERT ON contact_notes, messages TO authenticated;
GRANT UPDATE, DELETE ON messages TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
`

async function command(actor, id, action, data, account = a) {
  return db.query('SELECT crm_procurement_action($1,$2,$3,$4,$5) AS result', [account, actor, id, action, data])
}
async function role(name, actor) {
  await db.exec('RESET ROLE')
  if (actor) await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [actor])
  await db.exec(`SET ROLE ${name}`)
}

try {
  await db.exec(fixtures)
  for (const migration of ['076_conversation_workspace_integrity.sql', '077_procurement_workspace.sql', '078_inbound_and_order_integrity.sql']) {
    await db.exec(await readFile(new URL(`../migrations/${migration}`, import.meta.url), 'utf8'))
  }
  await db.exec(`
    INSERT INTO auth.users VALUES ('${owner}'),('${agent}'),('${outside}');
    INSERT INTO accounts VALUES ('${a}','${owner}'),('${b}','${outside}');
    INSERT INTO profiles VALUES ('${owner}','${a}','owner'),('${agent}','${a}','agent'),('${outside}','${b}','owner');
    INSERT INTO contacts VALUES ('${contact}','${a}'),('${other}','${b}');
    INSERT INTO conversations(id,account_id,contact_id) VALUES ('${thread}','${a}','${contact}'),('${otherThread}','${b}','${other}');
    INSERT INTO external_identity_links VALUES ('${a}','${contact}','firebase','project-a','customer-a','verified');
    INSERT INTO external_orders VALUES ('${order}','${a}','${contact}','firebase','project-a','customer-a','synced');
  `)
  await role('authenticated', agent)
  await db.query('SELECT save_conversation_enquiry($1,$2,$3)', [a, thread, { enquiry_type: 'delivery', linked_external_order_id: order, follow_up_note: 'Check latest dispatch.' }])
  assert.equal((await db.query('SELECT count(*)::int AS n FROM contact_notes')).rows[0].n, 1)
  await assert.rejects(db.query('SELECT save_conversation_enquiry($1,$2,$3)', [a, thread, {
    assigned_agent_id: outside, follow_up_note: 'must roll back',
  }]), { code: '23514' })
  assert.equal((await db.query('SELECT count(*)::int AS n FROM contact_notes')).rows[0].n, 1)
  await assert.rejects(db.query('SELECT save_conversation_enquiry($1,$2,$3)', [a, otherThread, { enquiry_type: 'delivery' }]), { code: 'P0002' })
  await assert.rejects(db.query('SELECT crm_procurement_action($1,$2,$3,$4,$5)', [a, agent, vendor, 'save_vendor', { name: 'Test' }]), { code: '42501' })
  await assert.rejects(db.query(`INSERT INTO messages VALUES ('${message}','${thread}','customer','forged','text','Confirm quote version 1',now(),now())`), { code: '42501' })

  await role('service_role')
  const item = { name: 'Board', quantity: 3, matchedProductId: 'board', sku: 'S-1' }
  await db.query('INSERT INTO conversation_ai_state(conversation_id,account_id,version,state) VALUES ($1,$2,1,$3)', [thread, a, { draftBomItems: [item] }])
  assert.equal((await db.query('SELECT count(*)::int AS n FROM crm_bom_revisions')).rows[0].n, 1)
  const quote = (await db.query("SELECT * FROM save_crm_quote($1,$2,1,$3,$4,now() + interval '1 hour')", [a, thread, request, { subtotal: 12 }])).rows[0]
  const retry = (await db.query("SELECT * FROM save_crm_quote($1,$2,1,$3,$4,now() + interval '1 hour')", [a, thread, request, { subtotal: 999 }])).rows[0]
  assert.equal(quote.id, retry.id)
  assert.equal(retry.quote_data.subtotal, 12)
  await assert.rejects(db.query("UPDATE crm_quotes SET status='confirmed' WHERE id=$1", [quote.id]), { code: '23514' })
  await db.exec(`
    INSERT INTO messages VALUES ('${message}','${thread}','customer','meta-id','text','Confirm quote version 1',clock_timestamp(),now())
      ON CONFLICT DO NOTHING;
    INSERT INTO messages VALUES ('${message}','${thread}','customer','meta-id','text','Confirm quote version 1',clock_timestamp(),now())
      ON CONFLICT DO NOTHING;
  `)
  assert.equal((await db.query('SELECT unread_count FROM conversations WHERE id=$1', [thread])).rows[0].unread_count, 1)
  await db.query("UPDATE crm_quotes SET status='confirmed' WHERE id=$1", [quote.id])
  assert.equal((await db.query('SELECT confirmation_message_id FROM crm_quotes WHERE id=$1', [quote.id])).rows[0].confirmation_message_id, message)
  await role('authenticated', agent)
  await assert.rejects(db.query("UPDATE messages SET content_text='changed' WHERE id=$1", [message]), { code: '42501' })

  await role('service_role')
  await assert.rejects(command(agent, vendor, 'save_vendor', { name: 'Test electronics supplier' }), { code: '42501' })
  await command(owner, vendor, 'save_vendor', { name: 'Test electronics supplier' })
  await command(agent, rfq, 'create_rfq', { title: 'Board RFQ', vendorId: vendor, conversationId: thread, bomVersion: 1 })
  await command(agent, rfq, 'create_rfq', { title: 'Retry', vendorId: vendor, conversationId: thread, bomVersion: 1 })
  const lines = [{ line: 0, availableQuantity: 15, unitPrice: 2 }]
  await assert.rejects(command(agent, response, 'record_response', { rfqId: rfq, version: 1, evidence: 'Supplier email', lines }), { code: '23514' })
  await command(agent, ids[17], 'record_sent', { rfqId: rfq, version: 1 })
  await command(agent, response, 'record_response', { rfqId: rfq, version: 1, evidence: 'Supplier email', lines })
  await command(agent, purchase, 'request_purchase', { responseId: response })
  assert.equal((await db.query('SELECT lines FROM crm_purchase_requests WHERE id=$1', [purchase])).rows[0].lines[0].quantity, 3)
  await assert.rejects(command(agent, ids[18], 'approve', { purchaseId: purchase }), { code: '42501' })
  await assert.rejects(command(owner, ids[18], 'record_order', { purchaseId: purchase, reference: 'External evidence' }), { code: '40001' })
  await command(owner, ids[18], 'approve', { purchaseId: purchase })
  await command(owner, ids[19], 'record_order', { purchaseId: purchase, reference: 'External evidence' })
  await command(agent, receipt, 'receive', { purchaseId: purchase, quantities: { 0: 2 } })
  await command(agent, receipt, 'receive', { purchaseId: purchase, quantities: { 0: 2 } })
  await assert.rejects(command(agent, ids[20], 'receive', { purchaseId: purchase, quantities: { 0: 2 } }), { code: '23514' })
  await command(agent, ids[20], 'receive', { purchaseId: purchase, quantities: { 0: 1 } })
  assert.equal((await db.query('SELECT status FROM crm_purchase_requests WHERE id=$1', [purchase])).rows[0].status, 'received')
  await role('authenticated', outside)
  assert.equal((await db.query('SELECT count(*)::int AS n FROM crm_rfqs')).rows[0].n, 0)
  await role('service_role')
  await assert.rejects(command(outside, ids[21], 'request_purchase', { responseId: response }, b), { code: 'P0002' })
  await db.query("UPDATE external_identity_links SET verification_status='unverified' WHERE account_id=$1", [a])
  assert.equal((await db.query('SELECT contact_id FROM external_orders WHERE id=$1', [order])).rows[0].contact_id, null)
  assert.equal((await db.query('SELECT linked_external_order_id FROM conversations WHERE id=$1', [thread])).rows[0].linked_external_order_id, null)
  await db.query("UPDATE external_identity_links SET verification_status='verified' WHERE account_id=$1", [a])
  assert.equal((await db.query('SELECT contact_id FROM external_orders WHERE id=$1', [order])).rows[0].contact_id, contact)
  console.log('Commerce and procurement migration tests passed against disposable PostgreSQL.')
} catch (error) {
  console.error(error.message, error.code ?? '', error.where ?? '', error.query ?? '')
  process.exitCode = 1
} finally {
  await db.close()
}
