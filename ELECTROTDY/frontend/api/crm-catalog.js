import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_IDS = 50;
const RATE_LIMIT = 60;
const RATE_WINDOW_MS = 60_000;
const rateBuckets = new Map();

function consumeRateLimit(key, now = Date.now()) {
  const previous = rateBuckets.get(key);
  const bucket = !previous || now - previous.startedAt >= RATE_WINDOW_MS ? { startedAt: now, count: 0 } : previous;
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  if (rateBuckets.size > 5000) {
    for (const [ip, value] of rateBuckets) if (now - value.startedAt >= RATE_WINDOW_MS) rateBuckets.delete(ip);
  }
  return bucket.count <= RATE_LIMIT;
}

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
}

function decodeValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in value) return decodeFields(value.mapValue.fields || {});
  return null;
}

function decodeFields(fields) {
  return Object.fromEntries(Object.entries(fields || {}).map(([key, value]) => [key, decodeValue(value)]));
}

function readBundledJson(name) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return JSON.parse(fs.readFileSync(path.join(here, '../public/data', name), 'utf8'));
}

export function createCrmCatalogHandler({ env = process.env, fetchImpl = fetch, readJson = readBundledJson } = {}) {
  return async function crmCatalog(req, res) {
    if (req.method !== 'POST') return send(res, 405, { error: { code: 'method_not_allowed' } });
    const secret = String(env.CRM_CATALOG_API_SECRET || '');
    const projectId = String(env.CRM_CATALOG_FIREBASE_PROJECT_ID || env.FIREBASE_PROJECT_ID || '');
    const provided = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '');
    if (!secret) return send(res, 503, { error: { code: 'integration_not_configured' } });
    if (!safeEqual(provided, secret)) return send(res, 401, { error: { code: 'unauthorized' } });
    if (!projectId) return send(res, 503, { error: { code: 'integration_not_configured' } });
    const clientIp = String(req.headers?.['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
    if (!consumeRateLimit(clientIp)) {
      res.setHeader('Retry-After', '60');
      return send(res, 429, { error: { code: 'rate_limited' } });
    }

    let body = req.body;
    if (typeof body === 'string') {
      try { body = JSON.parse(body); } catch { return send(res, 400, { error: { code: 'invalid_json' } }); }
    }
    const productIds = Array.isArray(body?.websiteProductIds) ? body.websiteProductIds : [];
    const skus = Array.isArray(body?.skus) ? body.skus : [];
    if (productIds.length + skus.length < 1 || productIds.length + skus.length > MAX_IDS || [...productIds, ...skus].some((v) => typeof v !== 'string' || v.length > 120)) {
      return send(res, 400, { error: { code: 'invalid_request', message: 'Provide 1 to 50 product IDs or SKUs.' } });
    }

    try {
      const projectPath = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/catalogControls`;
      const [base, bundledOverrides, bundledBlocklist, cloudResponse, blocklistResponse] = await Promise.all([
        Promise.resolve().then(() => readJson('catalog_slim.json')),
        Promise.resolve().then(() => readJson('product_overrides.json')),
        Promise.resolve().then(() => readJson('blocklist.json')),
        fetchImpl(`${projectPath}/overrides`, { signal: AbortSignal.timeout(3500) }),
        fetchImpl(`${projectPath}/blocklist`, { signal: AbortSignal.timeout(3500) }),
      ]);
      if (!cloudResponse.ok || !blocklistResponse.ok) throw new Error(`Firestore controls unavailable (${cloudResponse.status}/${blocklistResponse.status})`);
      const cloudDoc = decodeFields((await cloudResponse.json()).fields || {});
      const cloudBlocklist = decodeFields((await blocklistResponse.json()).fields || {});
      const products = Array.isArray(base) ? base : base?.products || [];
      const blocked = new Set([...(bundledBlocklist?.items || []), ...(cloudBlocklist.items || [])].map((item) => String(item.id)));
      const overrides = { ...(bundledOverrides?.products || bundledOverrides?.edits || {}), ...(cloudDoc.products || {}) };
      const additions = { ...(bundledOverrides?.additions || {}), ...(cloudDoc.additions || {}) };
      const all = new Map(products.map((item) => [String(item.id), item]));
      for (const [id, item] of Object.entries(additions)) all.set(String(id), { ...item, id });
      for (const [id, item] of all) if (overrides[id]) all.set(id, { ...item, ...overrides[id], id });

      const wantedIds = new Set(productIds.map(String));
      const wantedSkus = new Set(skus.map((sku) => String(sku).toLowerCase()));
      const now = new Date().toISOString();
      const matches = [...all.values()].filter((item) => wantedIds.has(String(item.id)) || wantedSkus.has(String(item.sku || item.id).toLowerCase())).map((item) => {
        const enabled = !blocked.has(String(item.id)) && item.enabled !== false && item.hidden !== true;
        const numeric = (value) => typeof value === 'number' || (typeof value === 'string' && value.trim())
          ? Number(value) : NaN;
        const price = numeric(item.price);
        const quantity = numeric(item.stockQuantity);
        return {
          websiteProductId: String(item.id),
          sku: String(item.sku || item.id),
          name: String(item.name || ''),
          enabled,
          price: enabled && Number.isFinite(price) && price >= 0 ? price : null,
          stockStatus: item.inStock === false || quantity === 0 ? 'out_of_stock'
            : item.inStock === true ? 'in_stock' : 'unknown',
          stockQuantity: Number.isSafeInteger(quantity) && quantity >= 0 ? quantity : null,
          retrievedAt: now,
          source: 'electrody_core_catalog',
        };
      });
      return send(res, 200, { ok: true, correlationId: String(req.headers?.['x-correlation-id'] || ''), matches });
    } catch {
      return send(res, 503, { error: { code: 'catalog_unavailable', message: 'Live Core catalog controls could not be verified.' } });
    }
  };
}

export default createCrmCatalogHandler();
