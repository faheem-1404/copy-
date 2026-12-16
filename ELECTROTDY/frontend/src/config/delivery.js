/**
 * Delivery options and their charges.
 *
 * WHY THIS IS ITS OWN FILE, AND WHY THE CHARGE IS -1
 *
 * Delivery pricing is not fixed. The courier prices by PIN code, so two
 * orders leaving the same shop on the same day can differ, and a published
 * flat rate is a guess that is wrong often enough to cause arguments. The
 * charge used to be hardcoded in CheckoutNewPage.jsx, which meant every
 * repricing was a component edit plus a rebuild plus a deploy.
 *
 * So the charge lives here, and its default is -1: quoted per order.
 *
 *   fee: -1   quote it. The speed is still offered and chosen, but no amount
 *             is published and none is added to the total. The customer is
 *             told the delivery charge is confirmed when they are contacted -
 *             which is also what the WhatsApp order hand-off is for.
 *   fee: 60   publish a flat Rs.60. Only sensible for a courier that really
 *             does charge one price everywhere.
 *   fee: 0    delivery is free.
 *
 * To publish a flat rate later, set `fee` to that number. Nothing else in the
 * app needs editing.
 */

export const DELIVERY_OPTIONS = [
  {
    key: 'standard',
    label: 'Standard',
    note: 'Next day delivery',
    // -1 = quoted per order. See the note at the top of this file.
    fee: -1,
  },
  {
    key: 'express',
    label: 'Express',
    note: 'Same day within Chennai, 5-7 hours',
    fee: -1,
  },
];

/** Offered first on a fresh checkout. */
export const DEFAULT_DELIVERY = 'standard';

/**
 * Order subtotal at or above which a published delivery fee is waived.
 * Ignored while the fee is -1, since there is nothing to waive.
 * Set to 0 to charge delivery on every order.
 */
export const FREE_SHIPPING_THRESHOLD = 4000;

const option = (key) =>
  DELIVERY_OPTIONS.find((d) => d.key === key) ?? DELIVERY_OPTIONS[0];

export const deliveryLabel = (key) => option(key).label;

/** What the option itself costs. -1 means "confirmed per order". */
export const deliveryBaseFee = (key) => option(key).fee;

export const isFeeQuoted = (fee) => fee < 0;