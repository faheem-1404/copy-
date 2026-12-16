// In-memory PostgreSQL only. No database URL or production connection is used.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { pathToFileURL } from 'node:url'

const modulePath = process.env.ELECTRODY_PGLITE_MODULE
if (!modulePath || !isAbsolute(modulePath)) throw new Error('Set ELECTRODY_PGLITE_MODULE to a local absolute PGlite entry point')
const { PGlite } = await import(pathToFileURL(modulePath).href)
const db = new PGlite()
const account = '10000000-0000-4000-8000-000000000001'
const otherAccount = '10000000-0000-4000-8000-000000000002'
const thread = '20000000-0000-4000-8000-000000000001'
const otherThread = '20000000-0000-4000-8000-000000000002'
const parallelThread = '20000000-0000-4000-8000-000000000003'
const owner = '30000000-0000-4000-8000-000000000001'
const agent = '30000000-0000-4000-8000-000000000002'
const otherOwner = '30000000-0000-4000-8000-000000000003'

async function apply(name) {
  await db.exec(await readFile(new URL(`../migrations/${name}`, import.meta.url), 'utf8'))
}
async function callHandoff(conversation = thread, tenant = account) {
  const result = await db.query('SELECT public.electrody_handle_customer_message_handoff($1, $2) AS result', [conversation, tenant])
  return result.rows[0].result
}
async function resume(conversation = thread, tenant = account) {
  const result = await db.query('SELECT public.electrody_resume_ai_after_handoff($1, $2) AS result', [conversation, tenant])
  return result.rows[0].result
}
async function actor(id) {
  await db.exec(`SET fixture.actor = '${id}'`)
}
async function customerMessages(count, conversation = thread) {
  for (let i = 0; i < count; i++) {
    await db.query('INSERT INTO public.messages(conversation_id, sender_type) VALUES ($1, $2)', [conversation, 'customer'])
  }
}

try {
  // Relevant columns and checks mirror migrations 001, 017, 029, and 033.
  await db.exec(`
    CREATE SCHEMA auth;
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE TABLE public.accounts(id uuid PRIMARY KEY);
    CREATE TABLE public.profiles(user_id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.accounts,
      account_role text NOT NULL CHECK (account_role IN ('viewer','agent','admin','owner')));
    CREATE TABLE public.conversations(id uuid PRIMARY KEY, account_id uuid NOT NULL REFERENCES public.accounts,
      status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','closed')),
      assigned_agent_id uuid, ai_autoreply_disabled boolean NOT NULL DEFAULT false,
      ai_handoff_summary text, ai_reply_count integer NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now());
    CREATE TABLE public.messages(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id uuid NOT NULL REFERENCES public.conversations,
      sender_type text NOT NULL CHECK (sender_type IN ('customer','agent','bot')));
    CREATE TABLE public.ai_configs(account_id uuid PRIMARY KEY REFERENCES public.accounts,
      handoff_agent_id uuid);
    CREATE TABLE public.external_orders(id uuid);
    CREATE TABLE public.external_order_requests(id uuid);
    CREATE TABLE public.conversation_ai_state(id uuid);
    CREATE TABLE public.crm_quotes(id uuid);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('fixture.actor', true), '')::uuid $$;
    GRANT USAGE ON SCHEMA public, auth TO authenticated, service_role;
    GRANT SELECT, INSERT ON public.messages TO service_role;
    GRANT SELECT, UPDATE ON public.conversations TO authenticated, service_role;
    INSERT INTO public.accounts VALUES ('${account}'), ('${otherAccount}');
    INSERT INTO public.profiles VALUES
      ('${owner}', '${account}', 'owner'),
      ('${agent}', '${account}', 'agent'),
      ('${otherOwner}', '${otherAccount}', 'owner');
    INSERT INTO public.conversations(id, account_id) VALUES
      ('${thread}', '${account}'), ('${otherThread}', '${otherAccount}'),
      ('${parallelThread}', '${account}');
    INSERT INTO public.ai_configs VALUES ('${account}', '${agent}');
  `)

  await apply('079_electrody_customer_message_handoff.sql')
  await apply('080_crm_workspace_access.sql')
  await apply('081_electrody_resume_ai_after_handoff.sql')
  console.log('PASS: migrations 079, 080, 081 apply in order to representative schema')

  await assert.rejects(db.query(`UPDATE public.conversations SET status = 'handing_off' WHERE id = $1`, [thread]), { code: '23514' })
  console.log('PASS: invalid conversation status remains rejected')

  await db.exec('SET ROLE service_role')
  await customerMessages(9)
  assert.equal((await callHandoff()).handoff_triggered, false)
  await customerMessages(1)
  assert.equal((await callHandoff()).customer_message_count, 10)
  assert.equal((await callHandoff()).handoff_triggered, false)
  await db.query('INSERT INTO public.messages(conversation_id, sender_type) VALUES ($1, $2), ($1, $3)', [thread, 'agent', 'bot'])
  assert.equal((await callHandoff()).customer_message_count, 10)
  await customerMessages(1)
  assert.equal((await callHandoff()).handoff_triggered, true)
  assert.equal((await callHandoff()).handoff_triggered, false)
  const state = (await db.query('SELECT status, ai_autoreply_disabled, assigned_agent_id, ai_handoff_summary FROM public.conversations WHERE id = $1', [thread])).rows[0]
  assert.equal(state.status, 'open')
  assert.equal(state.ai_autoreply_disabled, true)
  assert.equal(state.assigned_agent_id, agent)
  assert.match(state.ai_handoff_summary, /11 customer messages/)
  assert.equal((await callHandoff(otherThread, account)).error, 'conversation_not_found')
  console.log('PASS: 10/11 threshold, sender filtering, duplicate and cross-account handoff')

  await customerMessages(9, parallelThread)
  const deliveries = await Promise.all([1, 2].map(async () => {
    await customerMessages(1, parallelThread)
    return callHandoff(parallelThread)
  }))
  assert.equal(deliveries.filter((result) => result.handoff_triggered).length, 1)
  console.log('PASS: two concurrent distinct deliveries produce one handoff')

  await db.exec('RESET ROLE')
  await db.exec('SET ROLE authenticated')
  assert.equal((await resume()).error, 'unauthenticated')
  await actor(agent)
  assert.equal((await resume()).error, 'owner_required')
  await assert.rejects(db.query('UPDATE public.conversations SET ai_autoreply_disabled = false WHERE id = $1', [thread]), { code: '42501' })
  await actor(otherOwner)
  assert.equal((await resume(thread, account)).error, 'owner_required')
  await actor(owner)
  assert.equal((await resume(otherThread, account)).error, 'conversation_not_found')
  assert.equal((await resume()).resumed, true)
  assert.equal((await resume()).error, 'not_handed_off')
  const resumed = (await db.query('SELECT ai_autoreply_disabled, assigned_agent_id, ai_handoff_summary, ai_reply_count FROM public.conversations WHERE id = $1', [thread])).rows[0]
  assert.equal(resumed.ai_autoreply_disabled, false)
  assert.equal(resumed.assigned_agent_id, null)
  assert.equal(resumed.ai_handoff_summary, null)
  assert.equal(resumed.ai_reply_count, 0)
  console.log('PASS: unauthenticated, non-owner, cross-account, owner resume and repeat guard')
} finally {
  await db.close()
}
