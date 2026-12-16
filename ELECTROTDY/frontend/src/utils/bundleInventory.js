/**
 * Bundle Inventory Governance & Preorder Helpers
 *
 * Safeguards implemented:
 * 1. Never treats static supplier stockQuantity as verified physical warehouse stock.
 * 2. Keeps preorder availability strictly separate from physical stock availability.
 * 3. Never deducts component inventory at preorder placement.
 * 4. At fulfilment, validates physical availability of EVERY BOM component.
 * 5. Blocks fulfilment if any required component is missing or short.
 * 6. Records exact component quantities consumed per fulfilled bundle order.
 * 7. Idempotency guard prevents duplicate stock deductions on repeated fulfilment events.
 */

import { STARTER_KIT_ID, STARTER_KIT_BOM } from '../config/starterKit';

export function isPreorderItem(item) {
  if (!item || typeof item !== 'object') return false;
  return Boolean(
    item.isPreorder === true ||
      item.preorder === true ||
      item.fulfilmentModel === 'preorder' ||
      item.id === STARTER_KIT_ID ||
      item.catalogId === STARTER_KIT_ID
  );
}

export function isBundleItem(item) {
  if (!item || typeof item !== 'object') return false;
  return Boolean(
    item.isBundle === true ||
      item.productType === 'Bundle / Learning Kit' ||
      Array.isArray(item.bom) ||
      item.id === STARTER_KIT_ID ||
      item.catalogId === STARTER_KIT_ID
  );
}

export function getBundleBomForItem(item) {
  if (!item) return [];
  if (Array.isArray(item.bom) && item.bom.length > 0) return item.bom;
  if (item.id === STARTER_KIT_ID || item.catalogId === STARTER_KIT_ID || item.sku === 'ETD-KIT001') {
    return STARTER_KIT_BOM;
  }
  return [];
}

export function orderHasPreorder(order) {
  if (!order) return false;
  if (order.isPreorder === true || order.orderType === 'bundle_preorder' || order.fulfilmentModel === 'preorder') {
    return true;
  }
  return Array.isArray(order.items) && order.items.some((it) => isPreorderItem(it));
}

export function orderHasBundle(order) {
  if (!order) return false;
  if (order.isBundleOrder === true || order.orderType === 'bundle_preorder') {
    return true;
  }
  return Array.isArray(order.items) && order.items.some((it) => isBundleItem(it));
}

/**
 * Aggregate total physical component quantities required across all bundle line items in an order.
 */
export function computeRequiredBundleComponents(order) {
  const aggregated = new Map();
  const items = Array.isArray(order?.items) ? order.items : [];

  for (const item of items) {
    const bom = getBundleBomForItem(item);
    if (!bom.length) continue;
    const bundleQty = Math.max(1, Math.floor(Number(item.qty) || 1));
    for (const line of bom) {
      const reqQty = Math.max(1, Math.floor(Number(line.qty) || 1)) * bundleQty;
      const existing = aggregated.get(line.componentId);
      if (existing) {
        existing.requiredQty += reqQty;
      } else {
        aggregated.set(line.componentId, {
          componentId: line.componentId,
          componentSku: line.componentSku,
          name: line.name,
          unit: line.unit || 'pc',
          requiredQty: reqQty,
        });
      }
    }
  }

  return Array.from(aggregated.values());
}

/**
 * Check whether component inventory was already deducted for this order.
 * Prevents duplicate deductions on repeated order-processing / status events.
 */
export function hasAlreadyDeductedBundleInventory(order) {
  return Boolean(
    order?.bundleFulfilment?.deducted === true ||
      (order?.bundleFulfilment?.fulfilmentEventId && order?.bundleFulfilment?.consumedComponents?.length > 0)
  );
}

/**
 * Validate physical component stock before allowing bundle fulfilment.
 *
 * @param {object} order - Firestore order document
 * @param {Record<string, number>} verifiedPhysicalStock - Map of componentId -> verified physical warehouse qty.
 *   MUST come from physical warehouse verification, NEVER from static supplier stockQuantity.
 * @returns {{
 *   ok: boolean,
 *   alreadyDeducted: boolean,
 *   reason?: string,
 *   requiredComponents: Array,
 *   shortages: Array<{ componentId: string, componentSku: string, name: string, requiredQty: number, verifiedAvailable: number | null }>
 * }}
 */
export function validateBundleFulfilment(order, verifiedPhysicalStock = {}) {
  const requiredComponents = computeRequiredBundleComponents(order);
  if (!requiredComponents.length) {
    return { ok: true, alreadyDeducted: false, requiredComponents: [], shortages: [] };
  }

  if (hasAlreadyDeductedBundleInventory(order)) {
    return {
      ok: false,
      alreadyDeducted: true,
      reason: 'Component inventory was already deducted for this order. Duplicate deduction blocked.',
      requiredComponents,
      shortages: [],
    };
  }

  const shortages = [];
  for (const req of requiredComponents) {
    const raw = verifiedPhysicalStock?.[req.componentId];
    const available = raw === undefined || raw === null || raw === '' ? null : Number(raw);
    if (available === null || !Number.isFinite(available) || available < req.requiredQty) {
      shortages.push({
        componentId: req.componentId,
        componentSku: req.componentSku,
        name: req.name,
        requiredQty: req.requiredQty,
        verifiedAvailable: available,
      });
    }
  }

  if (shortages.length > 0) {
    return {
      ok: false,
      alreadyDeducted: false,
      reason: `${shortages.length} required BOM component(s) lack verified physical stock.`,
      requiredComponents,
      shortages,
    };
  }

  return {
    ok: true,
    alreadyDeducted: false,
    requiredComponents,
    shortages: [],
  };
}

/**
 * Build an immutable, idempotent consumption record to attach to an order upon fulfilment.
 * Callers MUST run validateBundleFulfilment() first and refuse if !ok.
 */
export function buildBundleFulfilmentRecord(order, verifiedPhysicalStock, { verifiedBy = 'admin' } = {}) {
  const check = validateBundleFulfilment(order, verifiedPhysicalStock);
  if (!check.ok) {
    return { ok: false, error: check.reason, alreadyDeducted: check.alreadyDeducted, shortages: check.shortages };
  }

  const consumedComponents = check.requiredComponents.map((req) => ({
    componentId: req.componentId,
    componentSku: req.componentSku,
    name: req.name,
    consumedQty: req.requiredQty,
    verifiedPhysicalBefore: Number(verifiedPhysicalStock[req.componentId]),
    verifiedPhysicalAfter: Number(verifiedPhysicalStock[req.componentId]) - req.requiredQty,
  }));

  return {
    ok: true,
    record: {
      deducted: true,
      fulfilmentEventId: `fulfil-${order.id || 'order'}-v1`,
      verifiedAt: new Date().toISOString(),
      verifiedBy,
      consumedComponents,
      totalComponentLines: consumedComponents.length,
      totalPhysicalUnitsConsumed: consumedComponents.reduce((s, c) => s + c.consumedQty, 0),
    },
  };
}
