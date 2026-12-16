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

-- CRM actors can record or review an order request. Only a future trusted
-- Core reconciliation path may write a confirmed_by_firebase outcome.
DROP POLICY IF EXISTS external_order_requests_insert ON public.external_order_requests;
CREATE POLICY external_order_requests_insert ON public.external_order_requests FOR INSERT
  TO authenticated WITH CHECK (
    public.is_account_member(account_id, 'agent') AND request_status = 'pending_review'
  );
DROP POLICY IF EXISTS external_order_requests_update ON public.external_order_requests;
CREATE POLICY external_order_requests_update ON public.external_order_requests FOR UPDATE
  TO authenticated USING (public.is_account_member(account_id, 'admin') AND request_status = 'pending_review')
  WITH CHECK (
    public.is_account_member(account_id, 'admin') AND request_status IN ('approved_for_firebase', 'rejected')
  );
