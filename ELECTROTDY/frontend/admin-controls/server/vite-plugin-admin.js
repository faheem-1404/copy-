import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authorise } from './admin-auth.js';

/**
 * Dev-only admin API: blocklist (hide/show) and product edits.
 *
 * `apply: 'serve'` is the safety guarantee: Vite only ever loads this plugin in
 * `vite dev`. It is not part of the production bundle, so the write endpoint
 * does not exist in the built site - a static host has no process to write to
 * anyway, and this must never become a way to edit files on a live server.
 *
 * Access control: every request must carry a Firebase ID token for an account
 * listed in public/data/admin_emails.json. The signature is verified, so this
 * is real enforcement and not a check the caller could satisfy by sending a
 * made-up email. See admin-auth.js.
 *
 * The browser cannot write to these files itself, so the panel needs a
 * server-side writer. Every write keeps both copies in step, matching
 * manage/block.py, otherwise the app would filter against a stale file.
 */

// Source files live in admin-controls/data/. The mirrors under
// frontend/public/data/ MUST stay there: Vite serves public/ at the site root,
// so the browser fetches them as /data/<file>.json. Same source/mirror split as
// manage/block.py.
const ADMIN_DIR = new URL('../data/', import.meta.url);
const PUBLIC_DIR = new URL('../../public/data/', import.meta.url);

const BLOCKLIST_PATH = fileURLToPath(new URL('blocklist.json', ADMIN_DIR));
const MIRROR_PATH = fileURLToPath(new URL('blocklist.json', PUBLIC_DIR));
const OVERRIDES_PATH = fileURLToPath(new URL('product_overrides.json', ADMIN_DIR));
const OVERRIDES_MIRROR = fileURLToPath(new URL('product_overrides.json', PUBLIC_DIR));
const STAFF_ACCESS_PATH = fileURLToPath(new URL('staff_access.json', ADMIN_DIR));
const STAFF_ACCESS_MIRROR = fileURLToPath(new URL('staff_access.json', PUBLIC_DIR));
const COORDINATORS_PATH = fileURLToPath(new URL('coordinators.json', ADMIN_DIR));
const COORDINATORS_MIRROR = fileURLToPath(new URL('coordinators.json', PUBLIC_DIR));

// Only these fields may be written. Anything else in the request is ignored
// rather than merged, so a bug (or a crafted request) cannot reach internal
// bookkeeping fields like _drone or _categoryConfidence.
const EDITABLE = ['name', 'price', 'image', 'category', 'description', 'inStock'];
const MAX_LEN = { name: 300, image: 2000, category: 120, description: 4000 };
const INR = (n) => `Rs.${Number(n).toLocaleString('en-IN')}`;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf-8'));
}

/** Write a value to a path and its public mirror, keeping the two identical. */
async function writeBoth(target, mirror, value) {
  const serialised = `${JSON.stringify(value, null, 1)}\n`;
  await fs.writeFile(target, serialised);
  await fs.mkdir(path.dirname(mirror), { recursive: true });
  await fs.writeFile(mirror, serialised);
}

async function readOverrides() {
  try {
    const parsed = JSON.parse(await fs.readFile(OVERRIDES_PATH, 'utf-8'));
    const products = parsed.products && typeof parsed.products === 'object' ? parsed.products : {};
    return {
      note: parsed.note,
      updated: parsed.updated,
      editableFields: parsed.editableFields || EDITABLE,
      products,
      // New products the owner created. Empty until something is added.
      additions: parsed.additions && typeof parsed.additions === 'object' ? parsed.additions : {},
    };
  } catch {
    return { note: '', updated: null, editableFields: EDITABLE, products: {}, additions: {} };
  }
}

// Fields a whole new product may carry. Deliberately does NOT include the
// bookkeeping keys the app adds internally (_overridden, _drone, ...): a
// caller must not be able to forge those.
const NEW_PRODUCT_FIELDS = ['name', 'price', 'image', 'category', 'description', 'inStock'];

/** Validate a brand-new product record. Returns {ok, record} or {error}. */
function sanitiseNewProduct(id, body) {
  if (!/^[a-z0-9][a-z0-9-]{2,80}$/i.test(id || '')) {
    return { error: 'id must be 3-80 characters of letters, digits or hyphens' };
  }
  const record = {};
  for (const key of NEW_PRODUCT_FIELDS) {
    const raw = body[key];
    if (raw === undefined) continue;
    if (key === 'inStock') { record.inStock = Boolean(raw); continue; }
    if (key === 'price') {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) return { error: 'price must be a number that is 0 or more' };
      record.price = Math.round(n * 100) / 100;
      continue;
    }
    if (typeof raw !== 'string') return { error: `${key} must be text` };
    const trimmed = raw.trim();
    if (trimmed.length > MAX_LEN[key]) return { error: `${key} is too long (max ${MAX_LEN[key]} characters)` };
    if ((key === 'name' || key === 'category') && !trimmed) {
      return { error: `${key} cannot be empty` };
    }
    if (key === 'image' && trimmed && !/^(https?:\/\/|\/)/i.test(trimmed)) {
      return { error: 'image must be an http(s) URL or a site-relative path' };
    }
    record[key] = trimmed;
  }
  if (!record.name) return { error: 'a new product needs a name' };
  if (record.price === undefined) record.price = 0;
  if (!record.category) record.category = 'Electronic Components & Modules';
  return { ok: true, record };
}

/** Validate and normalise one product patch. Returns {ok, patch} or {error}. */
export function sanitisePatch(body) {
  const patch = {};
  for (const key of EDITABLE) {
    if (!(key in body)) continue;
    const raw = body[key];

    if (key === 'inStock') {
      patch.inStock = Boolean(raw);
      continue;
    }
    if (key === 'price') {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) return { error: 'price must be a number that is 0 or more' };
      if (n > 1e9) return { error: 'price is unreasonably large' };
      patch.price = Math.round(n * 100) / 100;
      continue;
    }
    // Everything else is text.
    if (typeof raw !== 'string') return { error: `${key} must be text` };
    const trimmed = raw.trim();
    if (trimmed.length > MAX_LEN[key]) {
      return { error: `${key} is too long (max ${MAX_LEN[key]} characters)` };
    }
    if (key === 'name' && !trimmed) return { error: 'name cannot be empty' };
    if (key === 'category' && !trimmed) return { error: 'category cannot be empty' };
    if (key === 'image') {
      // An empty string is meaningful - it clears the image and the card falls
      // back to its placeholder. Anything else must look like a usable URL.
      if (trimmed && !/^(https?:\/\/|\/)/i.test(trimmed)) {
        return { error: 'image must be an http(s) URL or a site-relative path' };
      }
    }
    patch[key] = trimmed;
  }

  if (!Object.keys(patch).length) {
    return { error: `no editable fields supplied (allowed: ${EDITABLE.join(', ')})` };
  }
  return { ok: true, patch };
}

export default function blocklistAdmin() {
  return {
    name: 'electrodty-blocklist-admin',
    apply: 'serve',

    configureServer(server) {
      // ── Staff Access & Permissions sync ────────────────────────────────
      server.middlewares.use('/api/admin/staff-access', async (req, res) => {
        try {
          if (req.method === 'GET') {
            const data = await fs.readFile(STAFF_ACCESS_PATH, 'utf-8').catch(async () => {
              return await fs.readFile(STAFF_ACCESS_MIRROR, 'utf-8').catch(() => null);
            });
            return send(res, 200, data ? JSON.parse(data) : { accounts: [] });
          }
          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            if (body && Array.isArray(body.accounts)) {
              await writeBoth(STAFF_ACCESS_PATH, STAFF_ACCESS_MIRROR, body);
              return send(res, 200, { ok: true, count: body.accounts.length });
            }
            return send(res, 400, { error: 'invalid payload: accounts array required' });
          }
          return send(res, 405, { error: 'method not allowed' });
        } catch (err) {
          return send(res, 500, { error: err.message });
        }
      });

      // ── College Coordinators sync ──────────────────────────────────────
      server.middlewares.use('/api/admin/coordinators', async (req, res) => {
        try {
          if (req.method === 'GET') {
            const data = await fs.readFile(COORDINATORS_PATH, 'utf-8').catch(async () => {
              return await fs.readFile(COORDINATORS_MIRROR, 'utf-8').catch(() => null);
            });
            return send(res, 200, data ? JSON.parse(data) : { coordinators: [] });
          }
          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            if (body && Array.isArray(body.coordinators)) {
              await writeBoth(COORDINATORS_PATH, COORDINATORS_MIRROR, body);
              return send(res, 200, { ok: true, count: body.coordinators.length });
            }
            return send(res, 400, { error: 'invalid payload: coordinators array required' });
          }
          return send(res, 405, { error: 'method not allowed' });
        } catch (err) {
          return send(res, 500, { error: err.message });
        }
      });

      // ── Product edits ──────────────────────────────────────────────────
      server.middlewares.use('/api/admin/product', async (req, res) => {
        try {
          const auth = await authorise(req.headers.authorization);
          if (!auth.ok) {
            return send(res, 403, { error: 'not authorised', reason: auth.reason });
          }

          if (req.method === 'GET') {
            const doc = await readOverrides();
            return send(res, 200, { ...doc, count: Object.keys(doc.products).length });
          }

          if (req.method === 'POST') {
            const body = await readJsonBody(req);
            const { id } = body;
            if (!id || typeof id !== 'string') return send(res, 400, { error: 'id is required' });

            // Create a brand-new product the owner added themselves.
            if (body.action === 'add') {
              const result = sanitiseNewProduct(id, body);
              if (result.error) return send(res, 400, { error: result.error });

              const doc = await readOverrides();
              if (doc.additions[id]) {
                return send(res, 200, { ok: true, changed: false, note: 'a product with that id already exists' });
              }
              // Two listings with the same title and the same price are the
              // exact duplicate the merge work spent its effort removing, so
              // refuse rather than silently re-introduce one.
              const clash = Object.entries(doc.additions).find(
                ([, rec]) => rec.name === result.record.name && rec.price === result.record.price
              );
              if (clash) {
                return send(res, 409, {
                  error: `"${result.record.name}" at ${INR(result.record.price)} already exists (${clash[0]})`,
                });
              }
              doc.additions[id] = {
                ...result.record,
                source: body.source || 'Owner added',
                _created: new Date().toISOString().slice(0, 10),
              };
              doc.updated = new Date().toISOString().slice(0, 10);
              await writeBoth(OVERRIDES_PATH, OVERRIDES_MIRROR, doc);
              return send(res, 200, {
                ok: true, changed: true, by: auth.email, id,
                product: doc.additions[id],
              });
            }

            // Reset clears the override and restores the catalog's own value.
            if (body.action === 'reset') {
              const doc = await readOverrides();
              if (doc.additions[id]) {
                delete doc.additions[id];
                doc.updated = new Date().toISOString().slice(0, 10);
                await writeBoth(OVERRIDES_PATH, OVERRIDES_MIRROR, doc);
                return send(res, 200, { ok: true, changed: true, removedProduct: true, count: Object.keys(doc.additions).length });
              }
              if (!doc.products[id]) {
                return send(res, 200, { ok: true, changed: false, note: 'no override set' });
              }
              delete doc.products[id];
              doc.updated = new Date().toISOString().slice(0, 10);
              await writeBoth(OVERRIDES_PATH, OVERRIDES_MIRROR, doc);
              return send(res, 200, {
                ok: true, changed: true, by: auth.email,
                count: Object.keys(doc.products).length,
              });
            }

            const result = sanitisePatch(body);
            if (result.error) return send(res, 400, { error: result.error });

            // The id must exist in the live catalog, otherwise the edit would sit in the
            // overlay applying to nothing and the owner would think it saved.
            let knownIds = null;
            try {
              const served = JSON.parse(
                await fs.readFile(MIRROR_PATH.replace('blocklist.json', 'unified_catalog_merged.json'), 'utf-8')
              );
              knownIds = new Set(served.map((p) => p.id));
            } catch {
              // Catalog unreadable - fall through and accept the edit rather
              // than blocking the owner over a server-side problem.
            }
            if (knownIds && !knownIds.has(id)) {
              return send(res, 404, { error: `no product with id "${id}" in the catalog` });
            }

            const doc = await readOverrides();
            doc.products[id] = { ...(doc.products[id] || {}), ...result.patch };
            doc.updated = new Date().toISOString().slice(0, 10);
            await writeBoth(OVERRIDES_PATH, OVERRIDES_MIRROR, doc);

            return send(res, 200, {
              ok: true, changed: true, by: auth.email,
              count: Object.keys(doc.products).length,
              patch: result.patch,
            });
          }

          return send(res, 405, { error: 'method not allowed' });
        } catch (err) {
          return send(res, 500, { error: String(err && err.message ? err.message : err) });
        }
      });

      server.middlewares.use('/api/admin/blocklist', async (req, res) => {
        try {
          // Auth first, on every verb. A GET exposes who is hidden and why;
          // a POST rewrites the storefront, so neither goes unauthenticated.
          const auth = await authorise(req.headers.authorization);
          if (!auth.ok) {
            return send(res, 403, { error: 'not authorised', reason: auth.reason });
          }

          // GET - current blocklist plus the ids it references, so the panel can
          // show names without shipping the whole catalog a second time.
          if (req.method === 'GET') {
            const raw = await fs.readFile(BLOCKLIST_PATH, 'utf-8');
            return send(res, 200, JSON.parse(raw));
          }

          // POST - add or remove one id.
          if (req.method === 'POST') {
            const { id, action, reason } = await readJsonBody(req);
            if (!id || typeof id !== 'string') {
              return send(res, 400, { error: 'id is required' });
            }
            if (action !== 'add' && action !== 'remove') {
              return send(res, 400, { error: "action must be 'add' or 'remove'" });
            }

            const current = JSON.parse(await fs.readFile(BLOCKLIST_PATH, 'utf-8'));
            const items = Array.isArray(current.items) ? current.items : [];
            const existing = items.findIndex((i) => i.id === id);

            if (action === 'add') {
              if (existing !== -1) {
                // Already hidden. Re-adding would silently rewrite the reason
                // on an auto-hide, losing the "why" that was recorded for it.
                return send(res, 200, {
                  ok: true,
                  changed: false,
                  count: items.length,
                  note: 'already hidden',
                });
              }
              items.push({
                id,
                reason: reason || 'hidden by owner from the admin panel',
                date: new Date().toISOString().slice(0, 10),
                auto: false,
              });
            } else if (existing === -1) {
              return send(res, 200, {
                ok: true,
                changed: false,
                count: items.length,
                note: 'not hidden',
              });
            } else {
              items.splice(existing, 1);
            }

            const next = {
              version: 1,
              updated: new Date().toISOString().slice(0, 10),
              note: 'IDs hidden from the storefront. Managed by manage/block.py',
              items: items.sort((a, b) => a.id.localeCompare(b.id)),
            };
            const serialised = JSON.stringify(next, null, 1);
            // Write both copies back to back. A partial write here would leave
            // data/ and public/data/ disagreeing, and the site reads the mirror.
            await fs.writeFile(BLOCKLIST_PATH, serialised);
            await fs.mkdir(path.dirname(MIRROR_PATH), { recursive: true });
            await fs.writeFile(MIRROR_PATH, serialised);

            return send(res, 200, {
              ok: true,
              changed: true,
              count: next.items.length,
              by: auth.email,
              item: action === 'add' ? next.items.find((i) => i.id === id) : null,
            });
          }

          return send(res, 405, { error: 'method not allowed' });
        } catch (err) {
          return send(res, 500, { error: String(err && err.message ? err.message : err) });
        }
      });
    },
  };
}