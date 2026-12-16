/**
 * Catalog matching for Desk line items — name → canonical image URL.
 *
 * Lighter than searchIndex.js: Desk only needs the best image link under a
 * component name, not a ranked result page. Token overlap with a small
 * exact/prefix bonus is enough to pin "LiPo battery cell" onto the catalog
 * listing, and a miss simply leaves the image blank rather than guessing.
 */

import { normalizeText } from './searchIndex';

function tokens(text) {
  return normalizeText(text).split(' ').filter((t) => t.length > 1);
}

/**
 * Score one catalog product against a line-item name.
 * Returns 0 when there is no credible match.
 */
function scoreProduct(nameNorm, nameTokens, product) {
  const pName = normalizeText(product.name);
  if (!pName) return 0;

  if (pName === nameNorm) return 100;
  if (pName.startsWith(nameNorm) || nameNorm.startsWith(pName)) return 80;

  const pTokens = new Set(tokens(pName).concat(tokens(product.category || '')));
  let hits = 0;
  for (const t of nameTokens) {
    if (pTokens.has(t)) hits += 1;
    else if ([...pTokens].some((pt) => pt.includes(t) && t.length >= 4)) hits += 0.5;
  }
  if (!nameTokens.length || !hits) return 0;
  const ratio = hits / nameTokens.length;
  if (ratio < 0.5) return 0;
  return Math.round(ratio * 60);
}

/**
 * @param {string} name line-item name
 * @param {Array} products catalog array (allProducts)
 * @returns {{ product: object|null, score: number }}
 */
export function matchCatalogProduct(name, products) {
  if (!name || !Array.isArray(products) || !products.length) {
    return { product: null, score: 0 };
  }
  const nameNorm = normalizeText(name);
  const nameTokens = tokens(name);
  if (!nameNorm) return { product: null, score: 0 };

  let best = null;
  let bestScore = 0;
  for (const p of products) {
    const s = scoreProduct(nameNorm, nameTokens, p);
    if (s > bestScore) {
      bestScore = s;
      best = p;
      if (s >= 100) break;
    }
  }
  return { product: bestScore >= 40 ? best : null, score: bestScore };
}

/** Attach catalogId + image onto analysis items before save. */
export function enrichItemsWithCatalog(items, products) {
  return (items || []).map((it) => {
    const { product } = matchCatalogProduct(it.name, products);
    return {
      ...it,
      catalogId: product?.id || '',
      image: product?.image || '',
    };
  });
}
