/**
 * Client for /api/translate (Vercel fn on the storefront project).
 *
 * API base resolution:
 *   VITE_API_BASE        — explicit override (production portal → storefront
 *                           ORIGIN, e.g. "https://electrotdy.vercel.app";
 *                           "/api/translate" is appended automatically)
 *   dev + portal (:4001) — default to the local storefront dev server
 *   otherwise            — same origin (storefront itself)
 *
 * `translateText` throws on any failure; callers MUST fall back to sending
 * the raw text with needsTranslation — never block the chat on this.
 */
const DEV_PORTAL_API = 'http://localhost:3000';
const explicit = import.meta.env.VITE_API_BASE;
const API_BASE =
  explicit !== undefined && explicit !== null && explicit !== ''
    ? explicit
    : import.meta.env.DEV && window.location.port === '4001'
      ? DEV_PORTAL_API
      : '';

export const TRANSLATE_ENDPOINT = `${API_BASE}/api/translate`;

/**
 * @param {string} text     raw message (≤ 1000 chars)
 * @param {string[]} targets language codes to produce (['en'], ['en','ta']…)
 * @param {string} idToken  Firebase ID token of the sender
 * @returns {Promise<{lang:string, en:string, target:string}>}
 */
export async function translateText(text, targets, idToken) {
  const body = {
    text: String(text || '').slice(0, 1000),
    targets: [...new Set((targets || ['en']).filter(Boolean))].slice(0, 2),
  };
  const res = await fetch(TRANSLATE_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`translate ${res.status}`);
  const data = await res.json();
  if (!data || !data.ok || !data.translations) throw new Error('translate bad payload');
  return {
    lang: data.lang || 'unknown',
    en: data.translations.en || body.text,
    target:
      data.translations[body.targets[body.targets.length - 1]] ||
      data.translations.en ||
      body.text,
  };
}

export default translateText;
