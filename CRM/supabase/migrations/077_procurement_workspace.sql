CREATE TABLE public.crm_vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 160),
  contact_name text,
  email text,
  phone text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id)
);
CREATE UNIQUE INDEX crm_vendors_account_name ON public.crm_vendors(account_id, lower(name));

CREATE TABLE public.crm_rfqs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  vendor_id uuid NOT NULL,
  conversation_id uuid REFERENCES public.conversations(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 160),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  FOREIGN KEY (account_id, vendor_id) REFERENCES public.crm_vendors(account_id, id) ON DELETE CASCADE
);

CREATE TABLE public.crm_rfq_revisions (
  account_id uuid NOT NULL,
  rfq_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  items jsonb NOT NULL CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) BETWEEN 1 AND 30),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  sent_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  PRIMARY KEY (account_id, rfq_id, version),
  FOREIGN KEY (account_id, rfq_id) REFERENCES public.crm_rfqs(account_id, id) ON DELETE CASCADE
);

CREATE TABLE public.crm_vendor_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  rfq_id uuid NOT NULL,
  version integer NOT NULL,
  evidence text NOT NULL CHECK (length(btrim(evidence)) BETWEEN 1 AND 4000),
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 30),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  FOREIGN KEY (account_id, rfq_id, version) REFERENCES public.crm_rfq_revisions(account_id, rfq_id, version) ON DELETE CASCADE
);

CREATE TABLE public.crm_purchase_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL,
  response_id uuid NOT NULL,
  lines jsonb NOT NULL CHECK (jsonb_typeof(lines) = 'array'),
  status text NOT NULL DEFAULT 'pending_approval'
    CHECK (status IN ('pending_approval', 'approved', 'rejected', 'ordered', 'partially_received', 'received')),
  requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  supplier_reference text,
  ordered_at timestamptz,
  ordered_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  UNIQUE (account_id, id),
  UNIQUE (account_id, response_id),
  FOREIGN KEY (account_id, response_id) REFERENCES public.crm_vendor_responses(account_id, id) ON DELETE CASCADE
);

CREATE TABLE public.crm_purchase_receipts (
  account_id uuid NOT NULL,
  purchase_id uuid NOT NULL,
  request_id uuid NOT NULL,
  quantities jsonb NOT NULL CHECK (jsonb_typeof(quantities) = 'object'),
  recorded_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, purchase_id, request_id),
  FOREIGN KEY (account_id, purchase_id) REFERENCES public.crm_purchase_requests(account_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['crm_vendors','crm_rfqs','crm_rfq_revisions','crm_vendor_responses','crm_purchase_requests','crm_purchase_receipts']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON public.%I TO service_role', t);
    EXECUTE format('CREATE POLICY read_account ON public.%I FOR SELECT TO authenticated USING (public.is_account_member(account_id))', t);
  END LOOP;
END;
$$;

-- The app authenticates the actor, and this RPC rechecks their current role.
-- A request records internal decisions and evidence only.
CREATE FUNCTION public.crm_procurement_action(p_account uuid, p_actor uuid, p_request uuid, p_action text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_role public.account_role_enum;
  v_rfq public.crm_rfqs%ROWTYPE;
  v_revision public.crm_rfq_revisions%ROWTYPE;
  v_purchase public.crm_purchase_requests%ROWTYPE;
  v_response public.crm_vendor_responses%ROWTYPE;
  v_id uuid;
  v_version integer;
  v_items jsonb;
  v_item jsonb;
  v_qty integer;
  v_total integer;
  v_complete boolean := true;
BEGIN
  SELECT account_role INTO v_role FROM public.profiles WHERE account_id = p_account AND user_id = p_actor FOR SHARE;
  IF v_role IS NULL OR v_role = 'viewer' OR
     (p_action IN ('save_vendor','approve','reject','record_order') AND v_role NOT IN ('admin','owner')) THEN
    RAISE EXCEPTION 'Insufficient role' USING ERRCODE = '42501';
  END IF;

  -- Request UUIDs make creates safe to retry after a lost HTTP response.
  CASE p_action
  WHEN 'save_vendor' THEN
    v_id := COALESCE((p_data->>'id')::uuid, p_request);
    INSERT INTO public.crm_vendors AS v (id, account_id, name, contact_name, email, phone, created_by)
    VALUES (v_id, p_account, btrim(p_data->>'name'), p_data->>'contactName', p_data->>'email', p_data->>'phone', p_actor)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, contact_name = EXCLUDED.contact_name,
      email = EXCLUDED.email, phone = EXCLUDED.phone WHERE v.account_id = p_account
    RETURNING v.id INTO v_id;
  WHEN 'create_rfq', 'revise_rfq' THEN
    IF p_action = 'create_rfq' THEN
      IF p_data ? 'conversationId' AND NOT EXISTS (
        SELECT 1 FROM public.conversations WHERE account_id = p_account AND id = (p_data->>'conversationId')::uuid
      ) THEN RAISE NO_DATA_FOUND; END IF;
      INSERT INTO public.crm_rfqs (id, account_id, vendor_id, conversation_id, title, created_by)
      VALUES (p_request, p_account, (p_data->>'vendorId')::uuid, (p_data->>'conversationId')::uuid, btrim(p_data->>'title'), p_actor)
      ON CONFLICT (id) DO NOTHING;
    END IF;
    SELECT * INTO STRICT v_rfq FROM public.crm_rfqs
    WHERE account_id = p_account AND id = CASE WHEN p_action = 'create_rfq' THEN p_request ELSE (p_data->>'rfqId')::uuid END FOR UPDATE;
    v_id := v_rfq.id;
    IF p_action = 'create_rfq' AND EXISTS (SELECT 1 FROM public.crm_rfq_revisions WHERE account_id = p_account AND rfq_id = v_id) THEN
      RETURN jsonb_build_object('id', v_id);
    END IF;
    SELECT COALESCE(MAX(version), 0) INTO v_version FROM public.crm_rfq_revisions WHERE account_id = p_account AND rfq_id = v_id;
    IF p_action = 'revise_rfq' AND v_version IS DISTINCT FROM (p_data->>'expectedVersion')::integer THEN
      RAISE EXCEPTION 'RFQ version changed' USING ERRCODE = '40001';
    END IF;
    v_items := p_data->'items';
    IF p_action = 'create_rfq' AND v_rfq.conversation_id IS NOT NULL THEN
      SELECT state->'draftBomItems' INTO v_items FROM public.conversation_ai_state
      WHERE account_id = p_account AND conversation_id = v_rfq.conversation_id
        AND version = (p_data->>'bomVersion')::integer;
      IF v_items IS NULL THEN RAISE EXCEPTION 'BOM changed or does not exist' USING ERRCODE = '40001'; END IF;
      SELECT jsonb_agg(jsonb_build_object('name', COALESCE(NULLIF(i->>'name',''), i->>'query'),
        'sku', i->>'sku', 'masterProductId', i->>'matchedProductId', 'websiteProductId', i->>'websiteProductId', 'quantity', i->'quantity'))
      INTO v_items FROM jsonb_array_elements(v_items) AS i;
    END IF;
    INSERT INTO public.crm_rfq_revisions (account_id, rfq_id, version, items, created_by)
    VALUES (p_account, v_id, v_version + 1, v_items, p_actor);
  WHEN 'record_sent', 'record_response' THEN
    SELECT * INTO STRICT v_revision FROM public.crm_rfq_revisions
    WHERE account_id = p_account AND rfq_id = (p_data->>'rfqId')::uuid AND version = (p_data->>'version')::integer FOR UPDATE;
    IF p_action = 'record_sent' THEN
      UPDATE public.crm_rfq_revisions SET sent_at = now(), sent_by = p_actor
      WHERE account_id = p_account AND rfq_id = v_revision.rfq_id AND version = v_revision.version AND sent_at IS NULL;
      v_id := v_revision.rfq_id;
    ELSE
      IF v_revision.sent_at IS NULL THEN RAISE EXCEPTION 'RFQ was not marked as sent' USING ERRCODE = '23514'; END IF;
      FOR v_item IN SELECT value FROM jsonb_array_elements(p_data->'lines') LOOP
        IF (v_item->>'line')::integer < 0 OR (v_item->>'line')::integer >= jsonb_array_length(v_revision.items) THEN
          RAISE EXCEPTION 'Invalid RFQ line' USING ERRCODE = '23514';
        END IF;
      END LOOP;
      INSERT INTO public.crm_vendor_responses (id, account_id, rfq_id, version, evidence, lines, recorded_by)
      VALUES (p_request, p_account, v_revision.rfq_id, v_revision.version, p_data->>'evidence', p_data->'lines', p_actor)
      ON CONFLICT (id) DO NOTHING;
      SELECT id INTO STRICT v_id FROM public.crm_vendor_responses WHERE account_id = p_account AND id = p_request;
    END IF;
  WHEN 'request_purchase' THEN
    SELECT * INTO STRICT v_response FROM public.crm_vendor_responses WHERE account_id = p_account AND id = (p_data->>'responseId')::uuid;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_response.lines) AS l
      WHERE l->>'unitPrice' IS NULL OR COALESCE((l->>'availableQuantity')::integer, 0) < 1) THEN
      RAISE EXCEPTION 'Purchase requires priced and available response lines' USING ERRCODE = '23514';
    END IF;
    SELECT * INTO STRICT v_revision FROM public.crm_rfq_revisions
    WHERE account_id = p_account AND rfq_id = v_response.rfq_id AND version = v_response.version;
    SELECT jsonb_agg(l || jsonb_build_object(
      'quantity', LEAST((l->>'availableQuantity')::integer, ((v_revision.items->((l->>'line')::integer))->>'quantity')::integer),
      'part', v_revision.items->((l->>'line')::integer)
    )) INTO v_items FROM jsonb_array_elements(v_response.lines) AS l;
    INSERT INTO public.crm_purchase_requests (id, account_id, response_id, requested_by, lines)
    VALUES (p_request, p_account, v_response.id, p_actor, v_items) ON CONFLICT (account_id, response_id) DO NOTHING;
    SELECT id INTO STRICT v_id FROM public.crm_purchase_requests WHERE account_id = p_account AND response_id = v_response.id;
  ELSE
    SELECT * INTO STRICT v_purchase FROM public.crm_purchase_requests
    WHERE account_id = p_account AND id = (p_data->>'purchaseId')::uuid FOR UPDATE;
    v_id := v_purchase.id;
    IF p_action IN ('approve', 'reject') AND v_purchase.status = 'pending_approval' THEN
      UPDATE public.crm_purchase_requests SET status = CASE WHEN p_action = 'approve' THEN 'approved' ELSE 'rejected' END,
        reviewed_by = p_actor, reviewed_at = now() WHERE account_id = p_account AND id = v_id;
    ELSIF p_action = 'record_order' AND v_purchase.status = 'approved' THEN
      UPDATE public.crm_purchase_requests SET status = 'ordered', supplier_reference = p_data->>'reference', ordered_at = now(),
        ordered_by = p_actor WHERE account_id = p_account AND id = v_id;
    ELSIF p_action = 'receive' AND EXISTS (
      SELECT 1 FROM public.crm_purchase_receipts WHERE account_id = p_account AND purchase_id = v_id AND request_id = p_request
    ) THEN
      RETURN jsonb_build_object('id', v_id);
    ELSIF p_action = 'receive' AND v_purchase.status IN ('ordered', 'partially_received') THEN
      IF EXISTS (
        SELECT 1 FROM jsonb_object_keys(p_data->'quantities') AS keys(k)
        WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_purchase.lines) AS l WHERE l->>'line' = keys.k)
      ) THEN RAISE EXCEPTION 'Receipt does not match the approved lines' USING ERRCODE = '23514'; END IF;
      FOR v_item IN SELECT value FROM jsonb_array_elements(v_purchase.lines) LOOP
        SELECT COALESCE(SUM((quantities->>(v_item->>'line'))::integer), 0) INTO v_total FROM public.crm_purchase_receipts
        WHERE account_id = p_account AND purchase_id = v_id;
        v_qty := v_total + COALESCE((p_data->'quantities'->>(v_item->>'line'))::integer, 0);
        IF v_qty > (v_item->>'quantity')::integer THEN
          RAISE EXCEPTION 'Receipt exceeds approved quantity' USING ERRCODE = '23514';
        END IF;
        v_complete := v_complete AND (v_qty = (v_item->>'quantity')::integer);
      END LOOP;
      INSERT INTO public.crm_purchase_receipts (account_id, purchase_id, request_id, quantities, recorded_by)
      VALUES (p_account, v_id, p_request, p_data->'quantities', p_actor);
      UPDATE public.crm_purchase_requests SET status = CASE WHEN v_complete THEN 'received' ELSE 'partially_received' END
      WHERE account_id = p_account AND id = v_id;
    ELSE
      RAISE EXCEPTION 'Invalid purchase state for this action' USING ERRCODE = '40001';
    END IF;
  END CASE;
  IF v_id IS NULL THEN RAISE NO_DATA_FOUND; END IF;
  RETURN jsonb_build_object('id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.crm_procurement_action(uuid, uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_procurement_action(uuid, uuid, uuid, text, jsonb) TO service_role;

-- Preserve the new CRM draft/history tables when accepting invitations.
CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv FROM account_invitations WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023'; END IF;
  IF v_inv.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'Invitation has already been redeemed' USING ERRCODE = '22023'; END IF;
  IF v_inv.expires_at <= NOW() THEN RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023'; END IF;

  SELECT p.account_id, a.owner_user_id INTO v_old_account_id, v_old_account_owner
  FROM profiles p JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id FOR UPDATE OF p, a;
  IF v_old_account_id IS NULL THEN RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501'; END IF;
  IF v_old_account_id = v_inv.account_id THEN RAISE EXCEPTION 'You are already a member of this account' USING ERRCODE = '23505'; END IF;
  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one' USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (SELECT 1 FROM profiles WHERE account_id = v_old_account_id AND user_id <> v_caller_id)
  INTO v_has_other_members;
  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account' USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM crm_vendors WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM external_identity_links WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM external_orders WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM sync_audit WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM account_firebase_projects WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM external_order_requests WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversation_ai_state WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM crm_master_products WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM crm_website_product_mappings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM crm_product_sku_mappings WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM crm_product_variants WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM crm_quotes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM operational_template_versions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM operational_message_drafts WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;
  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one' USING ERRCODE = '23505';
  END IF;

  UPDATE profiles SET account_id = v_inv.account_id, account_role = v_inv.role WHERE user_id = v_caller_id;
  UPDATE account_invitations SET accepted_at = NOW(), accepted_by_user_id = v_caller_id WHERE id = v_inv.id;
  DELETE FROM accounts WHERE id = v_old_account_id;
  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

