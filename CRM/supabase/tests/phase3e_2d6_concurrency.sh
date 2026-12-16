#!/usr/bin/env bash
# ============================================================================
# Two-session PostgreSQL concurrency test for upsert_external_order
# Requires DATABASE_URL pointing to a disposable local PostgreSQL database
# with migrations 001..065 applied.
# ============================================================================
set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL is not set. Point it to a disposable local database."
  exit 1
fi

ACCT_ID="11111111-1111-4111-8111-111111111111"
PROJ_ID="proj-concurrency-test"
DOC_ID="doc-concurrent-$(date +%s)"

psql "$DATABASE_URL" -v ON_ERROR_STOP=1 <<SQL
INSERT INTO public.account_firebase_projects (account_id, firebase_project_id, is_active)
VALUES ('$ACCT_ID', '$PROJ_ID', TRUE)
ON CONFLICT (account_id, firebase_project_id) DO UPDATE SET is_active = TRUE;
SQL

# Launch two genuinely independent database sessions concurrently
psql "$DATABASE_URL" -t -A -c "
  SELECT result_action, order_id, source_updated_at
  FROM public.upsert_external_order(
    p_account_id => '$ACCT_ID'::uuid,
    p_source_provider => 'firebase'::public.external_provider_enum,
    p_source_project_id => '$PROJ_ID',
    p_source_document_id => '$DOC_ID',
    p_source_updated_at => '2026-12-08T10:00:00Z'::timestamptz
  );
" > /tmp/conc_s1.out &
PID1=$!

psql "$DATABASE_URL" -t -A -c "
  SELECT result_action, order_id, source_updated_at
  FROM public.upsert_external_order(
    p_account_id => '$ACCT_ID'::uuid,
    p_source_provider => 'firebase'::public.external_provider_enum,
    p_source_project_id => '$PROJ_ID',
    p_source_document_id => '$DOC_ID',
    p_source_updated_at => '2026-12-08T10:05:00Z'::timestamptz
  );
" > /tmp/conc_s2.out &
PID2=$!

wait "$PID1" "$PID2"

echo "Session 1: $(cat /tmp/conc_s1.out)"
echo "Session 2: $(cat /tmp/conc_s2.out)"

psql "$DATABASE_URL" -t -A -c "
  SELECT COUNT(*), MAX(source_updated_at)
  FROM public.external_orders
  WHERE account_id = '$ACCT_ID'::uuid
    AND source_provider = 'firebase'
    AND source_project_id = '$PROJ_ID'
    AND source_document_id = '$DOC_ID';
"
