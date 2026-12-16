// This fixture only runs in memory. Point ELECTRODY_PGLITE_MODULE to a local
// PGlite entry point. It never reads a database URL or connects to Supabase.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { isAbsolute } from 'node:path'

const modulePath = process.env.ELECTRODY_PGLITE_MODULE
if (!modulePath || !isAbsolute(modulePath)) throw new Error('Set ELECTRODY_PGLITE_MODULE to a local absolute file path.')
const { PGlite } = await import(pathToFileURL(modulePath).href)
const db = new PGlite()
const account = '10000000-0000-4000-8000-000000000001'
const other = '10000000-0000-4000-8000-000000000002'
const conversation = '20000000-0000-4000-8000-000000000001'
const otherConversation = '20000000-0000-4000-8000-000000000002'
const actor = '30000000-0000-4000-8000-000000000001'
const contact = '40000000-0000-4000-8000-000000000001'
const order = '50000000-0000-4000-8000-000000000001'
const draft = '60000000-0000-4000-8000-000000000001'
const otherOrder = '50000000-0000-4000-8000-000000000002'
const otherDraft = '60000000-0000-4000-8000-000000000002'
const revision = '60000000-0000-4000-8000-000000000003'

async function runMigration(prefix) {
  const files = {
    '062': '062_external_identity_links.sql',
    '063': '063_external_orders.sql',
    '066': '066_external_order_intelligence.sql',
    '067': '067_enquiry_workflows.sql',
    '069': '069_conversation_ai_state.sql',
    '072': '072_crm_quotes.sql',
    '073': '073_operational_message_drafts.sql',
    '076': '076_conversation_workspace_integrity.sql',
    '080': '080_crm_workspace_access.sql',
  }
  await db.exec(await readFile(new URL('../migrations/' + files[prefix], import.meta.url), 'utf8'))
}

try {
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role BYPASSRLS;
    CREATE TABLE public.accounts(id uuid PRIMARY KEY);
    CREATE TABLE auth.users(id uuid PRIMARY KEY);
    CREATE TABLE public.contacts(id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.accounts);
    CREATE TABLE public.conversations(
      id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.accounts,
      contact_id uuid REFERENCES public.contacts, status text DEFAULT 'open', assigned_agent_id uuid
    );
    CREATE TABLE public.messages(id uuid PRIMARY KEY, conversation_id uuid REFERENCES public.conversations,
      sender_type text, content_text text, created_at timestamptz DEFAULT now());
    CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.accounts, account_role text);
    CREATE TABLE public.contact_notes(account_id uuid, user_id uuid, contact_id uuid, note_text text);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('fixture.actor', true), '')::uuid $$;
    CREATE FUNCTION public.is_account_member(p_account uuid, p_role text DEFAULT 'viewer')
      RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.profiles
        WHERE user_id = auth.uid() AND account_id = p_account
          AND array_position(ARRAY['viewer','agent','admin','owner'], account_role) >=
              array_position(ARRAY['viewer','agent','admin','owner'], p_role))
      $$;
    CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN NEW.updated_at = now(); RETURN NEW; END $$;
    GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
    GRANT SELECT, UPDATE ON public.conversations TO authenticated, service_role;
    GRANT SELECT ON public.profiles TO authenticated;
    GRANT INSERT ON public.contact_notes TO authenticated;
    GRANT SELECT ON public.messages TO service_role;
    ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
    CREATE POLICY conversations_access ON public.conversations TO authenticated
      USING (public.is_account_member(account_id))
      WITH CHECK (public.is_account_member(account_id, 'agent'));
    INSERT INTO public.accounts VALUES ('${account}'), ('${other}');
    INSERT INTO auth.users VALUES ('${actor}');
    INSERT INTO public.profiles VALUES ('${actor}', '${account}', 'agent');
    INSERT INTO public.contacts VALUES ('${contact}', '${account}');
    INSERT INTO public.conversations (id, account_id, contact_id) VALUES
      ('${conversation}', '${account}', '${contact}'), ('${otherConversation}', '${other}', null);
  `)

  await assert.rejects(db.query('select * from public.external_orders'), { code: '42P01' })
  await assert.rejects(db.query('select enquiry_type from public.conversations'), { code: '42703' })
  await assert.rejects(db.query('select * from public.operational_templates_current'), { code: '42P01' })
  for (const prefix of ['062', '063', '066', '067', '069', '072', '073', '076']) await runMigration(prefix)

  await db.exec(`set fixture.actor = '${actor}'; set role authenticated`)
  for (const table of ['external_orders', 'external_order_requests', 'conversation_ai_state', 'crm_quotes']) {
    await assert.rejects(db.query('select * from public.' + table), { code: '42501' })
  }
  await db.exec('reset role')
  await runMigration('080')

  await db.exec(`
    SET ROLE service_role;
    INSERT INTO public.external_orders (id, account_id, source_provider, source_project_id, source_document_id, sync_status, source_updated_at)
      VALUES ('${order}', '${account}', 'firebase', 'fixture-project', 'core-a', 'synced', now()),
             ('${otherOrder}', '${other}', 'firebase', 'fixture-project', 'core-b', 'synced', now());
    INSERT INTO public.conversation_ai_state (conversation_id, account_id, state)
      VALUES ('${conversation}', '${account}', '{"draftBomItems":[{"name":"Fixture part","quantity":2}]}');
    INSERT INTO public.operational_template_versions (account_id, template_key, version, definition)
      VALUES ('${account}', 'fixture.draft', 1, '{}'), ('${account}', 'fixture.draft', 2, '{}'),
             ('${other}', 'fixture.draft', 3, '{}');
  `)
  const insertDraft = (tenant, thread, id, templateVersion = 1) => db.query(
    `INSERT INTO public.operational_message_drafts
       (account_id, request_id, conversation_id, template_key, template_version, event_key, audience, channel, language, body, created_by)
       VALUES ($1,$2,$3,'fixture.draft',$4,'customer.enquiry_received','customer','whatsapp','en','Fixture draft',$5)`,
    [tenant, id, thread, templateVersion, actor],
  )
  await insertDraft(account, conversation, draft)
  await insertDraft(other, otherConversation, otherDraft)
  await assert.rejects(insertDraft(account, otherConversation, revision), { code: '42501' })
  await assert.rejects(insertDraft(account, conversation, draft), { code: '23505' })
  await insertDraft(account, conversation, revision, 2)

  await db.exec('set role authenticated')
  assert.deepEqual((await db.query('select id::text from public.external_orders')).rows, [{ id: order }])
  assert.deepEqual((await db.query('select version from public.operational_templates_current')).rows, [{ version: 2 }])
  assert.deepEqual((await db.query('select template_version from public.operational_message_drafts order by template_version')).rows,
    [{ template_version: 1 }, { template_version: 2 }])
  assert.deepEqual((await db.query('select version from public.crm_bom_revisions')).rows, [{ version: 1 }])
  for (const statement of [
    "update public.external_orders set fulfillment_status = 'delivered'",
    "update public.operational_message_drafts set body = 'overwritten'",
    'delete from public.operational_message_drafts',
  ]) await assert.rejects(db.query(statement), { code: '42501' })
  const saved = await db.query('select public.save_conversation_enquiry($1,$2,$3) as result', [
    account, conversation, { enquiry_type: 'delivery', follow_up_note: 'Check progress' },
  ])
  assert.equal(saved.rows[0].result.enquiry_type, 'delivery')
  await assert.rejects(db.query('select public.save_conversation_enquiry($1,$2,$3)', [
    account, otherConversation, { enquiry_type: 'delivery' },
  ]), { code: 'P0002' })
  await db.exec('reset role; set role anon')
  await assert.rejects(db.query('select * from public.external_orders'), { code: '42501' })
  await assert.rejects(db.query('select * from public.operational_message_drafts'), { code: '42501' })
  console.log('PASS CRM workspace schema, draft snapshots, BOM revisions, role permissions and tenant boundaries')
} finally {
  await db.close()
}
