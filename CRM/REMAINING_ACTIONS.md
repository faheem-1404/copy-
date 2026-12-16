# ELECTRODY CRM — REMAINING ACTIONS FOR OWNER

## 1. Vercel Environment Variables
**Go to**: Vercel Dashboard → rchelectrody-crm → Settings → Environment Variables

Set these in "Production" scope:
- `NEXT_PUBLIC_SUPABASE_URL` = `https://rzulpmqjbkwzsbnxlwet.supabase.co`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` = [correct anon key from Supabase Dashboard → Settings → API]

Click **Save** and **Redeploy**.

## 2. Supabase Dashboard URL Configuration
**Go to**: https://supabase.com/dashboard → rzulpmqjbkwzsbnxlwet → Authentication → URL Configuration

Add these redirect origins:
- `https://richelectrody-crm.vercel.app/auth/callback`
- `https://richelectrody-crm.vercel.app/reset-password`

Save changes.

## 3. Run Database Repair SQL
**Go to**: Supabase Dashboard → rzulpmqjbkwzsbnxlwet → SQL Editor

Run the following SQL (idempotent, safe, will not create duplicates):

```sql
-- Step 1: Find or create the account linked to this owner
INSERT INTO public.accounts (name, owner_user_id)
SELECT COALESCE(
         (SELECT name FROM public.accounts WHERE owner_user_id = '1c9f7da4-0720-409d-bd84-1427e8f85f57'::uuid),
         'My account'
       )::text,
       '1c9f7da4-0720-409d-bd84-1427e8f85f57'::uuid
ON CONFLICT (owner_user_id) DO NOTHING;

-- Step 2: Insert missing profile only if one does not already exist
INSERT INTO public.profiles (user_id, full_name, email, account_id, account_role)
SELECT '1c9f7da4-0720-409d-bd84-1427e8f85f57'::uuid::uuid,
       'Owner',
       'faheemabd1404@gmail.com',
       accounts.id,
       'owner'
FROM accounts
WHERE accounts.owner_user_id = '1c9f7da4-0720-409d-bd84-1427e8f85f57'::uuid
  AND NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE user_id = '1c9f7da4-0720-409d-bd84-1427e8f85f57'::uuid
 );

-- Verification (run separately)
SELECT 
    p.id AS profile_id,
    p.account_id,
    p.account_role,
    p.full_name,
    p.email
FROM public.profiles p
WHERE p.user_id = '1c9f7da4-0720-409d-bd84-1427e8f85f57'::uuid;
```

## 4. Test the Complete Authentication Flow

### A. Login Flow
1. Go to `https://richelectrody-crm.vercel.app/login`
2. Enter email `faheemabd1404@gmail.com` and password
3. ✅ Successful login → redirected to `/dashboard`
4. ✅ Session persists across page reloads
5. ✅ Logout works → redirected to `/login`

### B. Forgot Password Flow
1. On login page, click "Forgot Password?"
2. Enter email `faheemabd1404@gmail.com`
3. ✅ Check email for reset link (note: do not send real emails without approval)
4. Click the reset link → should redirect to `/reset-password` via the app
5. Enter new password → redirected to `/dashboard`
6. ✅ Login with new password works

### C. Session Verification
1. Refresh the page → user remains logged in
2. Navigate to protected routes (/dashboard, /inbox, /orders, /procurement, /pipelines)
3. ✅ All sections load without "Could not load your permissions" error
4. ✅ CRM data (contacts, orders, procurement records, pipelines) accessible

## 5. Password Security
- The temporary password `123456` is **weak** and must be changed immediately
- After login, instruct the user to set a strong, unique password via:
  - Supabase Dashboard → Authentication → Change password
  - Or the application's password change flow

## 6. What NOT to Do
❌ Do NOT create a duplicate owner account
❌ Do NOT modify production database records beyond the profile repair
❌ Do NOT disable RLS globally
❌ Do NOT grant unrestricted access to anon or authenticated users
❌ Do NOT bypass tenant isolation
❌ Do NOT overwrite existing CRM user records, roles, or permissions

## 7. Success Criteria
After completing all actions above, verify:
1. ✅ Owner can sign in using existing account `faheemabd1404@gmail.com`
2. ✅ Owner profile loads successfully
3. ✅ Owner role and permissions load correctly (`account_role = 'owner'`)
4. ✅ Dashboard no longer displays the permissions error
5. ✅ Existing contacts, orders, procurement, pipelines and other CRM data remain accessible
6. ✅ Existing records retain their original ownership and tenant associations
7. ✅ Weak password `123456` changed to strong unique password

**All code changes are complete and pushed. All that remains is owner-side environment configuration, database repair, and flow testing.**