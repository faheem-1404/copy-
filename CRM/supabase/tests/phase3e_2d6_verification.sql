-- ============================================================================
-- Phase 3E.2D.6 Executable SQL Verification Suite
-- Target: PostgreSQL / Supabase (migrations 001..065 applied)
--
-- Rules:
--   - Valid UUIDs only
--   - IN parameters only in RPC calls
--   - Isolated inside BEGIN ... ROLLBACK
--   - Actual catalog checks (pg_trigger, pg_class.relrowsecurity, pg_policies)
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Catalog Verification: Tables, Triggers, RLS, Policies, Enum, Grants
-- ----------------------------------------------------------------------------
DO $test$
DECLARE
  v_rls_enabled BOOLEAN;
  v_has_delivered BOOLEAN;
  v_has_anon_or_auth_exec BOOLEAN;
  v_has_service_exec BOOLEAN;
  v_has_with_check_true BOOLEAN;
  v_audit_fk_deltype "char";
BEGIN
  -- T-CAT-01: Verify triggers are attached to external_identity_links & external_orders
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'external_identity_links'
      AND t.tgname = 'trg_verify_identity_link_contact_account'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'FAIL T-CAT-01: trg_verify_identity_link_contact_account is not attached';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'external_orders'
      AND t.tgname = 'trg_verify_external_order_contact_account'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'FAIL T-CAT-01: trg_verify_external_order_contact_account is not attached';
  END IF;

  -- T-CAT-02: Verify RLS enabled via pg_class.relrowsecurity
  FOR v_rls_enabled IN
    SELECT c.relrowsecurity
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname IN (
        'external_identity_links',
        'external_orders',
        'sync_audit',
        'account_firebase_projects'
      )
  LOOP
    IF NOT v_rls_enabled THEN
      RAISE EXCEPTION 'FAIL T-CAT-02: RLS is not enabled on one of the Phase 3E tables';
    END IF;
  END LOOP;

  -- T-CAT-03: Verify order_sync_status_enum excludes 'delivered'
  SELECT EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public'
      AND t.typname = 'order_sync_status_enum'
      AND e.enumlabel = 'delivered'
  ) INTO v_has_delivered;

  IF v_has_delivered THEN
    RAISE EXCEPTION 'FAIL T-CAT-03: order_sync_status_enum still contains delivered';
  END IF;

  -- T-CAT-04: Verify sync_audit has no WITH CHECK (true) policy for authenticated
  SELECT EXISTS (
    SELECT 1
    FROM pg_policies p
    WHERE p.schemaname = 'public'
      AND p.tablename = 'sync_audit'
      AND p.cmd = 'INSERT'
      AND (p.with_check = 'true' OR p.with_check IS NULL)
  ) INTO v_has_with_check_true;

  IF v_has_with_check_true THEN
    RAISE EXCEPTION 'FAIL T-CAT-04: sync_audit still has permissive INSERT policy';
  END IF;

  -- T-CAT-05: Verify sync_audit.account_id FK is ON DELETE RESTRICT ('r')
  SELECT c.confdeltype
  INTO v_audit_fk_deltype
  FROM pg_constraint c
  JOIN pg_class rel ON rel.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = rel.relnamespace
  WHERE n.nspname = 'public'
    AND rel.relname = 'sync_audit'
    AND c.contype = 'f'
    AND c.confrelid = 'public.accounts'::regclass;

  IF v_audit_fk_deltype <> 'r' THEN
    RAISE EXCEPTION 'FAIL T-CAT-05: sync_audit.account_id FK is not ON DELETE RESTRICT (got %)', v_audit_fk_deltype;
  END IF;

  -- T-CAT-06: Verify upsert_external_order execute grants (service_role only)
  SELECT has_function_privilege(
    'authenticated',
    'public.upsert_external_order(uuid,public.external_provider_enum,text,text,text,text,uuid,public.order_sync_status_enum,text,timestamptz,timestamptz,text)',
    'EXECUTE'
  ) INTO v_has_anon_or_auth_exec;

  IF v_has_anon_or_auth_exec THEN
    RAISE EXCEPTION 'FAIL T-CAT-06: authenticated role must NOT have EXECUTE on upsert_external_order';
  END IF;

  SELECT has_function_privilege(
    'service_role',
    'public.upsert_external_order(uuid,public.external_provider_enum,text,text,text,text,uuid,public.order_sync_status_enum,text,timestamptz,timestamptz,text)',
    'EXECUTE'
  ) INTO v_has_service_exec;

  IF NOT v_has_service_exec THEN
    RAISE EXCEPTION 'FAIL T-CAT-06: service_role must have EXECUTE on upsert_external_order';
  END IF;
END
$test$;

-- ----------------------------------------------------------------------------
-- 2. Fixture Setup (Valid UUIDs for Accounts A & B, Users, Contacts)
-- ----------------------------------------------------------------------------
DO $test$
DECLARE
  v_user_a UUID := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_user_b UUID := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
  v_acct_a UUID := '11111111-1111-4111-8111-111111111111';
  v_acct_b UUID := '22222222-2222-4222-8222-222222222222';
  v_contact_a UUID := '33333333-3333-4333-8333-333333333331';
  v_contact_b UUID := '44444444-4444-4444-8444-444444444442';
  v_res RECORD;
BEGIN
  -- Insert auth.users if needed by FK
  INSERT INTO auth.users (id, email)
  VALUES
    (v_user_a, 'usera@test.local'),
    (v_user_b, 'userb@test.local')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.accounts (id, name, owner_user_id)
  VALUES
    (v_acct_a, 'Account A', v_user_a),
    (v_acct_b, 'Account B', v_user_b)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.profiles (user_id, account_id, account_role)
  VALUES
    (v_user_a, v_acct_a, 'admin'),
    (v_user_b, v_acct_b, 'admin')
  ON CONFLICT (user_id) DO UPDATE
    SET account_id = EXCLUDED.account_id,
        account_role = EXCLUDED.account_role;

  INSERT INTO public.contacts (id, user_id, account_id, phone, name)
  VALUES
    (v_contact_a, v_user_a, v_acct_a, '+14155550101', 'Contact A'),
    (v_contact_b, v_user_b, v_acct_b, '+14155550102', 'Contact B')
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.account_firebase_projects (account_id, firebase_project_id, is_active)
  VALUES
    (v_acct_a, 'proj-authorized-a', TRUE)
  ON CONFLICT (account_id, firebase_project_id) DO UPDATE SET is_active = TRUE;

  -- T-TRG-01: Cross-account identity link MUST fail
  BEGIN
    INSERT INTO public.external_identity_links (
      account_id, contact_id, provider, external_project_id, external_uid
    ) VALUES (
      v_acct_a, v_contact_b, 'firebase', 'proj-authorized-a', 'uid-cross-1'
    );
    RAISE EXCEPTION 'FAIL T-TRG-01: Cross-account identity link should have failed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- Expected
  END;

  -- T-TRG-02: Same-account identity link succeeds, UPDATE to cross-account fails
  INSERT INTO public.external_identity_links (
    account_id, contact_id, provider, external_project_id, external_uid
  ) VALUES (
    v_acct_a, v_contact_a, 'firebase', 'proj-authorized-a', 'uid-valid-1'
  );

  BEGIN
    UPDATE public.external_identity_links
    SET contact_id = v_contact_b
    WHERE account_id = v_acct_a AND external_uid = 'uid-valid-1';
    RAISE EXCEPTION 'FAIL T-TRG-02: Cross-account UPDATE on identity link should have failed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- Expected
  END;

  -- T-TRG-03: Cross-account external_orders contact_id MUST fail
  BEGIN
    INSERT INTO public.external_orders (
      account_id, source_provider, source_project_id, source_document_id, contact_id
    ) VALUES (
      v_acct_a, 'firebase', 'proj-authorized-a', 'doc-cross-1', v_contact_b
    );
    RAISE EXCEPTION 'FAIL T-TRG-03: Cross-account order contact should have failed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- Expected
  END;

  -- T-RPC-01: Unauthorized Firebase project MUST fail
  BEGIN
    PERFORM * FROM public.upsert_external_order(
      p_account_id => v_acct_a,
      p_source_provider => 'firebase'::public.external_provider_enum,
      p_source_project_id => 'proj-unauthorized',
      p_source_document_id => 'doc-1',
      p_source_updated_at => '2026-12-08T10:00:00Z'::timestamptz
    );
    RAISE EXCEPTION 'FAIL T-RPC-01: Unauthorized project should have failed';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- Expected
  END;

  -- T-RPC-02: NULL source_updated_at MUST fail
  BEGIN
    PERFORM * FROM public.upsert_external_order(
      p_account_id => v_acct_a,
      p_source_provider => 'firebase'::public.external_provider_enum,
      p_source_project_id => 'proj-authorized-a',
      p_source_document_id => 'doc-null-ts',
      p_source_updated_at => NULL
    );
    RAISE EXCEPTION 'FAIL T-RPC-02: NULL source_updated_at should have failed';
  EXCEPTION
    WHEN null_value_not_allowed THEN
      NULL; -- Expected
  END;

  -- T-RPC-03: First insertion returns 'inserted' and preserves NULL source_created_at
  SELECT * INTO v_res FROM public.upsert_external_order(
    p_account_id => v_acct_a,
    p_source_provider => 'firebase'::public.external_provider_enum,
    p_source_project_id => 'proj-authorized-a',
    p_source_document_id => 'doc-order-1',
    p_contact_id => v_contact_a,
    p_sync_status => 'synced'::public.order_sync_status_enum,
    p_fulfillment_status => 'delivered',
    p_source_created_at => NULL,
    p_source_updated_at => '2026-12-08T10:00:00Z'::timestamptz
  );
  IF v_res.result_action <> 'inserted' THEN
    RAISE EXCEPTION 'FAIL T-RPC-03: Expected inserted, got %', v_res.result_action;
  END IF;

  -- T-RPC-04: Repeated identical event returns 'stale_ignored'
  SELECT * INTO v_res FROM public.upsert_external_order(
    p_account_id => v_acct_a,
    p_source_provider => 'firebase'::public.external_provider_enum,
    p_source_project_id => 'proj-authorized-a',
    p_source_document_id => 'doc-order-1',
    p_source_updated_at => '2026-12-08T10:00:00Z'::timestamptz
  );
  IF v_res.result_action <> 'stale_ignored' THEN
    RAISE EXCEPTION 'FAIL T-RPC-04: Expected stale_ignored, got %', v_res.result_action;
  END IF;

  -- T-RPC-05: Newer event returns 'updated'
  SELECT * INTO v_res FROM public.upsert_external_order(
    p_account_id => v_acct_a,
    p_source_provider => 'firebase'::public.external_provider_enum,
    p_source_project_id => 'proj-authorized-a',
    p_source_document_id => 'doc-order-1',
    p_source_updated_at => '2026-12-08T11:00:00Z'::timestamptz
  );
  IF v_res.result_action <> 'updated' THEN
    RAISE EXCEPTION 'FAIL T-RPC-05: Expected updated, got %', v_res.result_action;
  END IF;

  -- T-RPC-06: Older stale event returns 'stale_ignored' and preserves newer timestamp
  SELECT * INTO v_res FROM public.upsert_external_order(
    p_account_id => v_acct_a,
    p_source_provider => 'firebase'::public.external_provider_enum,
    p_source_project_id => 'proj-authorized-a',
    p_source_document_id => 'doc-order-1',
    p_source_updated_at => '2026-12-08T09:00:00Z'::timestamptz
  );
  IF v_res.result_action <> 'stale_ignored'
     OR v_res.source_updated_at <> '2026-12-08T11:00:00Z'::timestamptz THEN
    RAISE EXCEPTION 'FAIL T-RPC-06: Stale event overwrote newer data';
  END IF;
END
$test$;

-- ----------------------------------------------------------------------------
-- 3. Behavioral RLS Tests (Supabase JWT claims)
-- ----------------------------------------------------------------------------
DO $test$
DECLARE
  v_count INTEGER;
BEGIN
  PERFORM set_config(
    'request.jwt.claims',
    json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'role', 'authenticated')::text,
    TRUE
  );
  SET LOCAL ROLE authenticated;

  -- Account A sees its own order
  SELECT COUNT(*) INTO v_count
  FROM public.external_orders
  WHERE account_id = '11111111-1111-4111-8111-111111111111';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FAIL T-RLS-01: Account A expected 1 order, got %', v_count;
  END IF;

  -- Account A cannot see Account B
  SELECT COUNT(*) INTO v_count
  FROM public.external_orders
  WHERE account_id = '22222222-2222-4222-8222-222222222222';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FAIL T-RLS-02: Account A saw Account B orders (%)', v_count;
  END IF;

  -- Authenticated user cannot INSERT into sync_audit
  BEGIN
    INSERT INTO public.sync_audit (
      account_id, source_provider, source_project_id, entity_type, action, status
    ) VALUES (
      '11111111-1111-4111-8111-111111111111', 'firebase', 'proj-authorized-a', 'order', 'sync', 'success'
    );
    RAISE EXCEPTION 'FAIL T-RLS-03: authenticated user should not be able to insert into sync_audit';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- Expected
  END;

  RESET ROLE;
END
$test$;

ROLLBACK;
