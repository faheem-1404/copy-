/**
 * Shared paid-state vocabulary for the Desk and the Coordinator Hub.
 *
 * The Desk historically wrote `paid` while the Hub wrote `paid_verified`,
 * and each UI only recognised its own marker — so an order paid in one app
 * looked unpaid in the other (and could not be revoked from the app that
 * showed it unpaid). Every reader/writer of payment state goes through
 * these helpers so the two apps can never disagree again.
 */

/** True when the order has been paid under either marker. */
export function isPaid(order) {
  const s = String(order?.paymentStatus || '');
  return s === 'paid' || s === 'paid_verified';
}

/** Patch that marks an order paid (records when + who; syncs customer copy). */
export function paidPatch(order, email) {
  return {
    paymentStatus: 'paid_verified',
    paidAt: new Date().toISOString(),
    paymentVerifiedBy: String(email || 'desk'),
    ...(order?.customerUid ? { customerUid: order.customerUid } : {}),
  };
}

/** Patch that revokes payment back to due (clears the audit fields). */
export function unpaidPatch(order) {
  return {
    paymentStatus: 'due',
    paidAt: null,
    paymentVerifiedBy: null,
    ...(order?.customerUid ? { customerUid: order.customerUid } : {}),
  };
}
