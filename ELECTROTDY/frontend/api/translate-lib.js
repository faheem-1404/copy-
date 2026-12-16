/**
 * Pure translation core for /api/translate — shared between the Vercel
 * function (translate.js) and the local `vite dev` middleware, so both use
 * the exact same prompt, model chain and response shape.
 *
 * The caller injects `callGemini` (imported from analyze.js in production,
 * mirrored in the dev plugin) to keep this file runtime-agnostic.
 */

const TARGET_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;

export function normaliseTargets(targets) {
  const list = (Array.isArray(targets) ? targets : ['en'])
    .map((t) => String(t || '').trim())
    .filter((t) => TARGET_RE.test(t));
  const uniq = [...new Set(list.length ? list : ['en'])];
  return uniq.slice(0, 2);
}

export function extractJson(text) {
  if (!text) return null;
  let t = String(text).trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    return null;
  }
}

function buildPrompt(text, targets) {
  return `You are the translation engine for an order chat between an Indian electronics store (ELECTRODY), its customers and its suppliers.

Translate the message below.
Requested target languages (JSON keys): ${targets.join(', ')}.

Return ONLY minified JSON, no markdown fences:
{"lang":"<code for the INPUT language, e.g. en, hi, ta, te, ml, kn, fr>","translations":{"<target>":"<translation>", ...}}

Rules:
- "translations" MUST contain every requested target key, exactly.
- If the input is already in a target language, copy it verbatim into that key.
- Preserve part numbers, SKUs, order references and amounts EXACTLY (e.g. ESP32, L293D, HC-SR04, ETD-1A2B3C, ₹499, 10 pcs).
- Natural, concise, friendly tone — chat message, not a formal letter. Never add explanations or quotes around the result.
- Romanised Indian text (Hinglish etc.) stays in the input's own style; only translate when the target language differs.

Message:
"""${text}"""`;
}

/**
 * @param {{text:string, targets:string[], key:string, callGemini:Function}} p
 * @returns {Promise<{ok:true, lang:string, translations:Record<string,string>}>}
 */
export async function translateWithGemini({ text, targets, key, callGemini }) {
  const clean = String(text || '').slice(0, 1000);
  if (!clean.trim()) throw Object.assign(new Error('Empty text'), { status: 400 });
  const wants = normaliseTargets(targets);

  const generationConfig = {
    temperature: 0.1,
    maxOutputTokens: 1024,
    responseMimeType: 'application/json',
  };
  const { raw } = await callGemini(key, [{ text: buildPrompt(clean, wants) }], generationConfig);

  const envelope = JSON.parse(raw);
  const answer =
    envelope?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
  const parsed = extractJson(answer);
  if (!parsed || !parsed.translations || typeof parsed.translations !== 'object') {
    throw Object.assign(new Error('Unparseable translation'), { status: 502 });
  }

  const translations = {};
  for (const t of wants) {
    const v = parsed.translations[t];
    translations[t] = typeof v === 'string' && v.trim() ? v.trim().slice(0, 4000) : clean;
  }
  // English is the common medium — always present even if not requested.
  if (!translations.en) translations.en = clean;
  return {
    ok: true,
    lang: String(parsed.lang || 'unknown').slice(0, 12),
    translations,
  };
}
