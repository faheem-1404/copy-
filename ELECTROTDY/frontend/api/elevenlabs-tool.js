/**
 * Vercel serverless: /api/elevenlabs-tool — Server Tool endpoint giving the
 * ElevenLabs Operations Co-Pilot live read/write access to ELECTRODY's
 * Firebase Firestore orders and product catalog during voice calls.
 *
 * Auth:
 *   Requires header `x-elevenlabs-secret` matching `ELEVENLABS_TOOL_SECRET`.
 *   Firestore read/write uses `FIREBASE_SERVICE_ACCOUNT_JSON` (Service Account JSON).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || '';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

let saTokenCache = { token: '', exp: 0 };
let catalogCache = null;

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function getServiceAccount() {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '';
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function getFirestoreAccessToken() {
  if (saTokenCache.token && saTokenCache.exp > Date.now()) {
    return saTokenCache.token;
  }
  const sa = getServiceAccount();
  if (!sa?.client_email || !sa?.private_key) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing or invalid in Vercel env.');
  }
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claim}`);
  signer.end();
  const sig = signer.sign(sa.private_key).toString('base64url');
  const assertion = `${header}.${claim}.${sig}`;

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(8000),
  });
  const data = await resp.json();
  if (!resp.ok || !data?.access_token) {
    throw new Error(`Google OAuth failed: ${data?.error_description || resp.status}`);
  }
  saTokenCache = {
    token: data.access_token,
    exp: Date.now() + 50 * 60 * 1000,
  };
  return data.access_token;
}

function decodeValue(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields || {});
  return null;
}

function decodeFields(fields = {}) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeValue(v);
  }
  return out;
}

function encodeValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const [k, v] of Object.entries(val)) fields[k] = encodeValue(v);
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function listCollection(colName, token, pageSize = 100) {
  const resp = await fetch(`${FIRESTORE_BASE}/${colName}?pageSize=${pageSize}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) throw new Error(`Firestore list ${colName} failed (${resp.status})`);
  const data = await resp.json();
  return (data.documents || []).map((doc) => {
    const id = doc.name.split('/').pop();
    return { id, collection: colName, ...decodeFields(doc.fields || {}) };
  });
}

async function patchDocument(path, fieldsObj, token) {
  const maskParams = Object.keys(fieldsObj)
    .map((k) => `updateMask.fieldPaths=${encodeURIComponent(k)}`)
    .join('&');
  const fields = {};
  for (const [k, v] of Object.entries(fieldsObj)) fields[k] = encodeValue(v);
  const resp = await fetch(`${FIRESTORE_BASE}/${path}?${maskParams}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore patch ${path} failed (${resp.status}): ${txt.slice(0, 180)}`);
  }
  return resp.json();
}

async function createDocument(colName, fieldsObj, token) {
  const fields = {};
  for (const [k, v] of Object.entries(fieldsObj)) fields[k] = encodeValue(v);
  const resp = await fetch(`${FIRESTORE_BASE}/${colName}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore create ${colName} failed (${resp.status}): ${txt.slice(0, 180)}`);
  }
  const doc = await resp.json();
  return { id: doc.name.split('/').pop(), ...fieldsObj };
}

async function deleteDocument(path, token) {
  const resp = await fetch(`${FIRESTORE_BASE}/${path}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Firestore delete ${path} failed (${resp.status}): ${txt.slice(0, 180)}`);
  }
  return true;
}

function resolveItemsFromCatalog(rawItems) {
  const catalog = loadCatalog();
  const list = Array.isArray(rawItems)
    ? rawItems
    : String(rawItems || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  return list.map((entry) => {
    if (entry && typeof entry === 'object') {
      const qty = Math.max(1, Number(entry.qty) || 1);
      const q = String(entry.sku || entry.name || '').toLowerCase();
      const hit = catalog.find(
        (p) => String(p.id || '').toLowerCase() === q || String(p.name || '').toLowerCase().includes(q)
      );
      const price = Number(entry.price) || Number(hit?.price) || 0;
      return {
        name: entry.name || hit?.name || 'Component',
        sku: entry.sku || hit?.id || '',
        qty,
        price,
        unitPrice: price,
        websitePrice: price,
        image: hit?.image || '',
      };
    }
    const text = String(entry || '').trim();
    const qtyMatch = text.match(/(?:x|\*)\s*(\d+)\s*$/i) || text.match(/^(\d+)\s*(?:x|\*)\s+/i);
    const qty = qtyMatch ? Math.max(1, Number(qtyMatch[1])) : 1;
    const cleanName = text.replace(/(?:x|\*)\s*\d+\s*$/i, '').replace(/^\d+\s*(?:x|\*)\s+/i, '').trim();
    const q = cleanName.toLowerCase();
    const hit = catalog.find(
      (p) => String(p.id || '').toLowerCase() === q || String(p.name || '').toLowerCase().includes(q)
    );
    const price = Number(hit?.price) || 0;
    return {
      name: hit?.name || cleanName || 'Component',
      sku: hit?.id || '',
      qty,
      price,
      unitPrice: price,
      websitePrice: price,
      image: hit?.image || '',
    };
  });
}

function summarizeOrder(o) {
  const items = Array.isArray(o.items) ? o.items : [];
  return {
    orderId: o.id,
    collection: o.collection,
    reference: o.reference || o.invoiceNo || o.id,
    status: o.status || 'pending_whatsapp',
    paymentStatus: o.paymentStatus || 'pending',
    customerName: o.customerName || 'Customer',
    customerCollege: o.customerCollege || '',
    customerMobile: o.customerMobile || '',
    grandTotal: Number(o.grandTotal) || 0,
    discount: Number(o.discount) || 0,
    itemsCount: items.length,
    items: items.slice(0, 8).map((it) => `${it.name} x${it.qty || 1}`).join(', '),
    createdAt: o.createdAt || null,
    aiLastDecision: o.aiLastDecision || null,
  };
}

async function fetchAllOrders(token) {
  const [checkoutOrders, deskOrders] = await Promise.all([
    listCollection('orders', token, 120),
    listCollection('deskOrders', token, 80),
  ]);
  const combined = [...checkoutOrders, ...deskOrders];
  combined.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return combined;
}

function loadCatalog() {
  if (catalogCache) return catalogCache;
  try {
    const raw = fs.readFileSync(new URL('./../public/data/catalog_slim.json', import.meta.url), 'utf8');
    const parsed = JSON.parse(raw);
    catalogCache = Array.isArray(parsed) ? parsed : parsed?.products || [];
  } catch {
    catalogCache = [];
  }
  return catalogCache;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    send(res, 405, { error: 'Method not allowed' });
    return;
  }

  const expectedSecret = process.env.ELEVENLABS_TOOL_SECRET || '';
  if (!expectedSecret) {
    send(res, 500, { error: 'ELEVENLABS_TOOL_SECRET is not configured in Vercel env.' });
    return;
  }
  if (!PROJECT_ID) {
    send(res, 503, { error: 'FIREBASE_PROJECT_ID is not configured.' });
    return;
  }
  const providedSecret = String(req.headers['x-elevenlabs-secret'] || '').trim();
  if (providedSecret !== expectedSecret) {
    send(res, 403, { error: 'Forbidden: invalid x-elevenlabs-secret.' });
    return;
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};
  const action = String(body.action || '').trim();

  try {
    if (action === 'check_catalog_stock') {
      const q = String(body.query || '').trim().toLowerCase();
      if (!q) {
        send(res, 400, { error: 'Provide a search query.' });
        return;
      }
      const catalog = loadCatalog();
      const terms = q.split(/\s+/).filter(Boolean);
      const matches = catalog
        .filter((p) => {
          const hay = `${p.id || ''} ${p.name || ''} ${p.category || ''}`.toLowerCase();
          return terms.every((t) => hay.includes(t));
        })
        .slice(0, 6)
        .map((p) => ({
          sku: p.id,
          name: p.name,
          price: Number(p.price) || 0,
          inStock: p.inStock !== false,
          stockQuantity: p.stockQuantity ?? null,
          category: p.category || '',
        }));
      send(res, 200, { ok: true, count: matches.length, matches });
      return;
    }

    const token = await getFirestoreAccessToken();
    const allOrders = await fetchAllOrders(token);

    if (action === 'get_store_summary') {
      const live = allOrders.filter((o) => o.status !== 'cancelled');
      const pending = live.filter((o) => !o.status || String(o.status).startsWith('pending'));
      const totalBooked = live.reduce((s, o) => s + (Number(o.grandTotal) || 0), 0);
      send(res, 200, {
        ok: true,
        totalOrders: allOrders.length,
        pendingOrdersCount: pending.length,
        totalBookedInr: Math.round(totalBooked),
        latestPending: pending.slice(0, 5).map(summarizeOrder),
      });
      return;
    }

    if (action === 'list_pending_orders') {
      const limitN = Math.min(10, Math.max(1, Number(body.limit) || 5));
      const pending = allOrders
        .filter((o) => !o.status || String(o.status).startsWith('pending'))
        .slice(0, limitN)
        .map(summarizeOrder);
      send(res, 200, { ok: true, count: pending.length, orders: pending });
      return;
    }

    if (action === 'lookup_order') {
      const q = String(body.order_id || body.reference || body.query || '').trim().toLowerCase();
      if (!q) {
        send(res, 400, { error: 'Provide order_id, reference, or query.' });
        return;
      }
      const matches = allOrders
        .filter((o) => {
          const hay = `${o.id} ${o.reference || ''} ${o.invoiceNo || ''} ${o.customerName || ''} ${o.customerMobile || ''}`.toLowerCase();
          return hay.includes(q);
        })
        .slice(0, 5)
        .map(summarizeOrder);
      send(res, 200, { ok: true, count: matches.length, orders: matches });
      return;
    }

    if (action === 'update_order_decision') {
      const targetKey = String(body.order_id || body.reference || '').trim().toLowerCase();
      if (!targetKey) {
        send(res, 400, { error: 'order_id or reference is required.' });
        return;
      }
      const order = allOrders.find(
        (o) =>
          o.id.toLowerCase() === targetKey ||
          String(o.reference || '').toLowerCase() === targetKey ||
          String(o.invoiceNo || '').toLowerCase() === targetKey
      );
      if (!order) {
        send(res, 404, { error: `Order "${body.order_id || body.reference}" not found.` });
        return;
      }

      const patch = {
        aiLastDecision: String(body.decision || body.status || 'updated_by_ai'),
        aiLastUpdatedAt: new Date().toISOString(),
      };
      const allowedStatuses = new Set(['confirmed', 'packed', 'dispatched', 'delivered', 'cancelled', 'pending_whatsapp']);
      if (body.status && allowedStatuses.has(String(body.status).toLowerCase())) {
        patch.status = String(body.status).toLowerCase();
      }
      if (typeof body.hold === 'boolean') {
        patch.onHold = body.hold;
      }
      if (Number(body.discount_percent) > 0 && Number(body.discount_percent) <= 50) {
        const pct = Number(body.discount_percent);
        const base = Number(order.subtotal) || Number(order.grandTotal) || 0;
        const disc = Math.round(base * (pct / 100));
        patch.discount = disc;
        patch.grandTotal = Math.max(0, base - disc + (Number(order.deliveryFee) || 0));
      }
      if (body.note) {
        const prev = Array.isArray(order.aiCallNotes) ? order.aiCallNotes : [];
        patch.aiCallNotes = [...prev, `${new Date().toISOString()}: ${String(body.note).slice(0, 300)}`];
      }

      await patchDocument(`${order.collection}/${order.id}`, patch, token);
      if (order.collection === 'orders' && order.customerUid) {
        await patchDocument(`customers/${order.customerUid}/orders/${order.id}`, patch, token).catch(() => {});
      }

      send(res, 200, {
        ok: true,
        orderId: order.id,
        reference: order.reference || order.id,
        appliedPatch: patch,
      });
      return;
    }

    if (action === 'create_order') {
      const items = resolveItemsFromCatalog(body.items || body.query || []);
      const subtotal = items.reduce((s, it) => s + (Number(it.qty) || 1) * (Number(it.price) || 0), 0);
      const pct = Number(body.discount_percent) > 0 && Number(body.discount_percent) <= 50 ? Number(body.discount_percent) : 0;
      const discount = Math.round(subtotal * (pct / 100));
      const grandTotal = Math.max(0, subtotal - discount);
      const randCode = crypto.randomBytes(3).toString('hex').toUpperCase();
      const reference = `ETD-${randCode}`;
      const nowIso = new Date().toISOString();

      const created = await createDocument(
        'deskOrders',
        {
          reference,
          status: 'confirmed',
          paymentStatus: 'due',
          customerName: String(body.customer_name || 'Walk-in / Voice Order').trim(),
          customerMobile: String(body.customer_mobile || '').trim(),
          customerCollege: String(body.college || '').trim(),
          items,
          subtotal,
          discount,
          grandTotal,
          createdAt: nowIso,
          createdBy: 'elevenlabs_copilot',
          aiLastDecision: body.decision || 'Created via Voice Co-Pilot',
          aiCallNotes: body.note ? [`${nowIso}: ${String(body.note).slice(0, 300)}`] : [],
        },
        token
      );

      send(res, 200, {
        ok: true,
        orderId: created.id,
        reference,
        subtotal,
        discount,
        grandTotal,
        itemsCount: items.length,
      });
      return;
    }

    if (action === 'delete_order') {
      const targetKey = String(body.order_id || body.reference || '').trim().toLowerCase();
      if (!targetKey) {
        send(res, 400, { error: 'order_id or reference is required.' });
        return;
      }
      const order = allOrders.find(
        (o) =>
          o.id.toLowerCase() === targetKey ||
          String(o.reference || '').toLowerCase() === targetKey ||
          String(o.invoiceNo || '').toLowerCase() === targetKey
      );
      if (!order) {
        send(res, 404, { error: `Order "${body.order_id || body.reference}" not found.` });
        return;
      }
      await deleteDocument(`${order.collection}/${order.id}`, token);
      if (order.collection === 'orders' && order.customerUid) {
        await deleteDocument(`customers/${order.customerUid}/orders/${order.id}`, token).catch(() => {});
      }
      send(res, 200, {
        ok: true,
        deletedOrderId: order.id,
        reference: order.reference || order.id,
        collection: order.collection,
      });
      return;
    }

    if (action === 'make_bill') {
      const targetKey = String(body.order_id || body.reference || '').trim().toLowerCase();
      if (!targetKey) {
        send(res, 400, { error: 'order_id or reference is required.' });
        return;
      }
      const order = allOrders.find(
        (o) =>
          o.id.toLowerCase() === targetKey ||
          String(o.reference || '').toLowerCase() === targetKey ||
          String(o.invoiceNo || '').toLowerCase() === targetKey
      );
      if (!order) {
        send(res, 404, { error: `Order "${body.order_id || body.reference}" not found.` });
        return;
      }
      const nowIso = new Date().toISOString();
      const dateTag = nowIso.slice(0, 10).replace(/-/g, '');
      const invoiceNo = order.invoiceNo || `ETDY-${dateTag}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const patch = {
        invoiceNo,
        billedAt: nowIso,
        paymentStatus: body.payment_status || order.paymentStatus || 'due',
        status: !order.status || String(order.status).startsWith('pending') ? 'confirmed' : order.status,
        aiLastDecision: `Bill ${invoiceNo} generated via Voice Co-Pilot`,
        aiLastUpdatedAt: nowIso,
      };
      await patchDocument(`${order.collection}/${order.id}`, patch, token);
      if (order.collection === 'orders' && order.customerUid) {
        await patchDocument(`customers/${order.customerUid}/orders/${order.id}`, patch, token).catch(() => {});
      }
      send(res, 200, {
        ok: true,
        orderId: order.id,
        reference: order.reference || order.id,
        invoiceNo,
        grandTotal: Number(order.grandTotal) || 0,
        customerName: order.customerName || 'Customer',
      });
      return;
    }

    if (action === 'update_product') {
      const sku = String(body.sku || body.query || '').trim();
      if (!sku) {
        send(res, 400, { error: 'sku is required.' });
        return;
      }
      const override = {};
      if (Number(body.price) > 0) override.price = Number(body.price);
      if (typeof body.in_stock === 'boolean') override.inStock = body.in_stock;
      if (Object.keys(override).length === 0) {
        send(res, 400, { error: 'Provide price or in_stock to update.' });
        return;
      }
      await patchDocument('catalogControls/overrides', { [sku]: override, updatedAt: new Date().toISOString() }, token);
      send(res, 200, { ok: true, sku, override });
      return;
    }

    send(res, 400, {
      error: `Unknown action "${action}". Supported: get_store_summary, list_pending_orders, lookup_order, update_order_decision, create_order, delete_order, make_bill, check_catalog_stock, update_product.`,
    });
  } catch (err) {
    console.error('elevenlabs-tool error:', err);
    send(res, 500, { error: err?.message || 'Internal tool error' });
  }
}
