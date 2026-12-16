/**
 * Admin allowlist, shared by the app shell and the Cleanup panel.
 *
 * The list itself lives in `public/data/admin_emails.json` so the same file can
 * be read by the browser AND by the dev server, which re-reads it per request.
 *
 * IMPORTANT: this check is UI sugar, not security. Anyone can bypass a
 * client-side check by editing their own browser. The actual enforcement is in
 * `frontend/admin-auth.js`, where the dev server verifies the Firebase ID token
 * signature and rejects writes from any account not on the list. Treat this file
 * as "what the button should say", never as the boundary.
 */

let cached = null;

export async function getAllowedAdminEmails() {
  if (cached) return cached;
  try {
    const resp = await fetch('/data/admin_emails.json', { cache: 'no-store' });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    cached = (data.emails || []).map((e) => String(e).trim().toLowerCase()).filter(Boolean);
  } catch {
    // Fail closed - an unreachable list must not unlock the panel.
    cached = [];
  }
  return cached;
}

/** Exact, case-insensitive match. No domain wildcards on purpose. */
export function isAdminEmail(email, allowed) {
  if (!email || !Array.isArray(allowed) || !allowed.length) return false;
  return allowed.includes(String(email).trim().toLowerCase());
}