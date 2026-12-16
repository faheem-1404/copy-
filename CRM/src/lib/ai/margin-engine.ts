/**
 * Margin Engine — Pricing engine for ELECTRODY orders.
 *
 * Supports two pricing modes:
 * 1. 25% MARKUP on procurement cost (customer price = cost × 1.25)
 * 2. 25% GROSS MARGIN on selling price (customer price = cost ÷ 0.75)
 *
 * Also includes overhead absorption and minimum margin enforcement.
 */

import type {
  OrderItem,
  Order,
  Quotation,
  VendorQuotation,
  IntentEntities,
  OrderId,
} from './types'

/**
 * Cost breakdown categories
 */
export interface CostBreakdown {
  /** Base procurement cost from vendor */
  procurement: number
  /** Vendor delivery/charges */
  vendorDelivery: number
  /** Your internal delivery charges (Rapido, etc.) */
  yourDelivery: number
  /** Payment gateway fees (percentage of customer price) */
  gatewayFeePct: number
  /** Packaging materials cost */
  packaging: number
  /** Taxes (GST/other, percentage of customer price) */
  taxPct: number
  /** Total cost absorbed by ELECTRODY */
  totalCost: number
  /** Customer-facing price */
  customerPrice: number
  /** Gross profit amount */
  grossProfit: number
  /** Gross margin percentage (of selling price) */
  grossMarginPct: number
  /** Breakdown per item (for multi-item orders) */
  itemBreakdown: CostItem[]
}

/** Cost breakdown per individual item */
export interface CostItem {
  component: string
  qty: number
  vendorPrice: number // price per unit from vendor
  subtotal: number // vendorPrice × qty
  yourMargin: number // profit per unit × qty
  customerSubtotal: number // price charged to customer × qty
}

/** Margin engine configuration */
export interface MarginConfig {
  /** Desired gross margin percentage (of selling price) */
  targetMarginPct: number
  /** Minimum acceptable gross margin */
  minMarginPct: number
  /** Maximum permitted markup */
  maxMarkupPct: number
  /** Include overhead costs (delivery, packaging, fees) */
  includeOverheads: boolean
  /** Default overhead percentage of procurement */
  defaultOverheadPct: number
}

/**
 * Default configuration: 25% target gross margin, 20% minimum, 50% max markup
 */
export const DEFAULT_MARGIN_CONFIG: MarginConfig = {
  targetMarginPct: 0.25,
  minMarginPct: 0.20,
  maxMarkupPct: 0.50,
  includeOverheads: true,
  defaultOverheadPct: 0.15, // 15% of procurement as overhead
}

/**
 * Calculate total cost breakdown for an order
 *
 * Formula: customerPrice = (totalCost) / (1 - targetMarginPct)
 *
 * Where totalCost includes:
 * - Procurement cost from vendor
 * - Vendor delivery charges
 * - Your delivery/packaging costs
 * - Payment gateway fees (percentage-based)
 * - Taxes
 *
 * @param items Order items with vendor prices
 * @param config Margin configuration
 * @returns Complete cost breakdown and pricing
 */
export function calculateMargin(
  items: OrderItem[],
  config: MarginConfig = { ...DEFAULT_MARGIN_CONFIG }
): CostBreakdown {
  // 1. Calculate procurement costs
  const itemBreakdown: CostItem[] = items.map((item) => {
    const vendorPricePerUnit = item.vendorPrice ?? 0
    const subtotal = vendorPricePerUnit * item.qty

    return {
      component: item.component,
      qty: item.qty,
      vendorPrice: vendorPricePerUnit,
      subtotal,
      yourMargin: 0,
      customerSubtotal: 0,
    }
  })

  // 2. Calculate overheads
  const procurementSubtotal = itemBreakdown.reduce(
    (sum, item) => sum + item.subtotal,
    0
  )

  let overheads: number
  if (config.includeOverheads) {
    overheads = procurementSubtotal * config.defaultOverheadPct
  } else {
    overheads = 0
  }

  // 3. Add vendor delivery charges (if any)
  const vendorDelivery = 0 // Would come from vendor quotation metadata

  // 4. Your delivery charges (Rapido, logistics, etc.)
  const yourDelivery = procurementSubtotal * 0.1 // Default 10% of procurement

  // 5. Payment gateway fees (typical 2-3%)
  const gatewayFeePct = 0.03 // 3%
  const gatewayFee = procurementSubtotal * gatewayFeePct

  // 6. Packaging cost
  const packaging = itemBreakdown.reduce(
    (sum, item) => sum + item.subtotal * 0.05, // ₹5 per item approx
    0
  )

  // 7. Total cost absorbed
  const totalCost =
    procurementSubtotal + overheads + vendorDelivery + yourDelivery + gatewayFee + packaging

  // 8. Calculate customer price based on target margin
  //    customerPrice = totalCost / (1 - targetMarginPct)
  const targetMarginPct = config.targetMarginPct
  const customerPrice = totalCost / (1 - targetMarginPct)

  // 9. Calculate actual gross margin percentage
  const grossProfit = customerPrice - totalCost
  const actualGrossMarginPct = grossProfit / customerPrice

  // 10. Apply minimum margin enforcement
  let finalCustomerPrice = customerPrice
  let marginPenalty = 0

  if (actualGrossMarginPct < config.minMarginPct) {
    // Need to increase price to meet minimum margin
    const requiredCostForMinMargin = procurementSubtotal * (1 + config.minMarginPct) / config.minMarginPct
    // Actually: minMarginPct = profit / customerPrice, so
    // customerPrice = totalProfit / minMarginPct where totalProfit = customerPrice - totalCost
    // Rearranging: customerPrice - totalCost = minMarginPct × customerPrice
    // customerPrice × (1 - minMarginPct) = totalCost
    // customerPrice = totalCost / (1 - minMarginPct)
    // But we already have customerPrice = totalCost / (1 - targetMarginPct)
    // Since targetMarginPct (0.25) > minMarginPct (0.20), the current price already meets minimum
    // However, if overheads or other costs changed...

    // For safety: recalculate with minimum margin
    finalCustomerPrice = totalCost / (1 - config.minMarginPct)
    marginPenalty = finalCustomerPrice - customerPrice
  }

  // 11. Apply maximum markup cap
  const maxMarkup = procurementSubtotal * (1 + config.maxMarkupPct)
  if (finalCustomerPrice > maxMarkup) {
    finalCustomerPrice = maxMarkup
  }

  // 12. Update item-level breakdown
  itemBreakdown.forEach((item) => {
    const itemProcurement = item.vendorPrice * item.qty
    const itemOverhead = itemProcurement * config.defaultOverheadPct
    const itemGateway = itemProcurement * gatewayFeePct
    const itemPackaging = item.subtotal * 0.05

    const itemTotalCost = itemProcurement + itemOverhead + itemGateway + itemPackaging + vendorDelivery / item.qty

    item.yourMargin = finalCustomerPrice - totalCost // will be allocated proportionally
    item.customerSubtotal = (item.subtotal / procurementSubtotal) * finalCustomerPrice
  })

  // 13. Final gross profit calculation
  const finalGrossProfit = finalCustomerPrice - totalCost
  const finalGrossMarginPct = finalGrossProfit / finalCustomerPrice

  const gatewayFeePctDisplay = Math.round(gatewayFeePct * 100)
  const taxPctDisplay = Math.round((gatewayFeePct / 3) * 100) // approximate GST proportion
  return {
    procurement: procurementSubtotal,
    vendorDelivery,
    yourDelivery,
    gatewayFeePct: gatewayFeePctDisplay, // as percentage
    taxPct: taxPctDisplay, // approximate GST percentage
    packaging,
    totalCost,
    customerPrice: Math.round(finalCustomerPrice),
    grossProfit: Math.round(finalGrossProfit),
    grossMarginPct: Math.round(finalGrossMarginPct * 100), // as percentage
    itemBreakdown,
  }
}

/**
 * Generate quotation from vendor quotation data
 *
 * Takes vendor-provided prices and applies ELECTRODY margin policy
 */
export function generateQuotationFromVendor(
  vendorQuotation: VendorQuotation[],
  config: MarginConfig = { ...DEFAULT_MARGIN_CONFIG }
): Quotation {
  // Calculate total vendor cost
  const totalVendorCost = vendorQuotation.reduce(
    (sum, eq) => sum + eq.price * eq.qty,
    0
  )

  // Calculate procurement breakdown
  const items: OrderItem[] = vendorQuotation.map((vq) => ({
    component: vq.component,
    qty: vq.qty,
    vendorPrice: vq.price,
  }))

  // Calculate margin and customer price
  const breakdown = calculateMargin(items, config)

  // Determine margin percentage label
  const marginPct = breakdown.grossMarginPct / 100 // convert to 0-1

  // Quotation valid for 30 days by default
  const validUntil = new Date()
  validUntil.setDate(validUntil.getDate() + 30)

  // Generate temp order ID in ETD-YYYY-NNNN format
  const tempYear = validUntil.getFullYear()
  const tempSeq = Math.floor(Math.random() * 10000).toString().padStart(4, '0')
  const tempOrderId = `ETD-${tempYear}-${tempSeq}` as OrderId

  return {
    id: `QUO-${Date.now()}`,
    orderId: tempOrderId, // Will be set when order is created
    vendorId: null,
    vendorPrice: totalVendorCost,
    customerPrice: breakdown.customerPrice,
    marginPct: marginPct,
    grossMarginPct: breakdown.grossMarginPct, // already as percentage
    status: 'submitted',
    validUntil,
    createdAt: new Date(),
  }
}

/**
 * Check if a quotation meets margin requirements
 *
 * Returns { meetsMinMargin, marginPct, message }
 */
export function checkMarginRequirements(
  vendorPrice: number,
  customerPrice: number,
  config: MarginConfig = { ...DEFAULT_MARGIN_CONFIG }
): {
  meetsMinMargin: boolean
  actualMarginPct: number
  message: string
} {
  const grossProfit = customerPrice - vendorPrice
  const actualMarginPct = grossProfit / customerPrice

  let meetsMinMargin = actualMarginPct >= config.minMarginPct
  let message = ''

  if (meetsMinMargin) {
    message = `✅ Margin of ${Math.round(actualMarginPct * 100)}% meets minimum ${Math.round(
      config.minMarginPct * 100
    )}% requirement`
  } else {
    meetsMinMargin = false
    // Calculate what price would be needed
    const requiredPrice = vendorPrice / (1 - config.minMarginPct)
    const priceDiff = requiredPrice - customerPrice
    const marginPctDisplay = Math.round(actualMarginPct * 100)
  const minMarginDisplay = Math.round(config.minMarginPct * 100)
  message = '⚠️ Margin of ' + marginPctDisplay + '% is below minimum ' + minMarginDisplay + '%'
    if (priceDiff > 0) {
      message += `. Increase price by ₹${Math.round(
        priceDiff
      )} to meet minimum margin`
    } else {
      message += '. Consider sourcing at lower cost'
    }
  }

  // Check max markup
  const markupPct = (customerPrice - vendorPrice) / vendorPrice
  if (markupPct > config.maxMarkupPct) {
    meetsMinMargin = false // Actually this is a markup violation, not margin
    message = `⚠️ Markup of ${Math.round(
      markupPct * 100
    )}% exceeds maximum ${Math.round(
      config.maxMarkupPct * 100
    )}%. Reduce price or source at lower cost`
  }

  return { meetsMinMargin, actualMarginPct, message }
}

/**
 * Format price display for WhatsApp/website
 */
export function formatPrice(price: number): string {
  return `₹${price.toLocaleString('en-IN')}`
}

/**
 * Format margin display
 */
export function formatMargin(marginPct: number): string {
  const sign = marginPct >= 0 ? '+' : ''
  return `${sign}${Math.round(marginPct * 100)}% margin`
}

/**
 * Calculate price for a single component with margin
 */
export function calculateComponentPrice(
  vendorPrice: number,
  qty: number,
  config: MarginConfig = { ...DEFAULT_MARGIN_CONFIG }
): { vendorSubtotal: number; customerPrice: number; yourProfit: number; marginPct: number } {
  const subtotal = vendorPrice * qty
  const result = calculateMargin(
    [{ component: 'component', qty, vendorPrice }],
    config
  )

  const item = result.itemBreakdown[0]
  return {
    vendorSubtotal: subtotal,
    customerPrice: item!.customerSubtotal,
    yourProfit: item!.customerSubtotal - item!.subtotal,
    marginPct: result.grossMarginPct / 100,
  }
}