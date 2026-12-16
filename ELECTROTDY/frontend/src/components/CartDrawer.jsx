import { memo } from 'react';
import { 
  X, 
  Trash2, 
  Plus, 
  Minus, 
  ShoppingBag, 
  ArrowRight,
  Truck,
  CheckCircle2
} from 'lucide-react';
import { formatSku } from '../utils/specExtractor';
import { isPreorderItem } from '../utils/bundleInventory';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0.00';
  return '₹' + Number(amount).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function CartDrawer({ isOpen, onClose, items = [], onRemove, onUpdateQty, total = 0, onOpenCheckout, totalProducts = 0 }) {
  if (!isOpen) return null;

  const FREE_SHIPPING_THRESHOLD = 4000;
  const isFreeShipping = total >= FREE_SHIPPING_THRESHOLD;
  const progressPct = Math.min(100, Math.round((total / FREE_SHIPPING_THRESHOLD) * 100));
  const amountNeeded = Math.max(0, FREE_SHIPPING_THRESHOLD - total);

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <div className="cart-slide-panel" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="cart-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShoppingBag size={20} color="var(--emerald-light)" />
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>Shopping Cart</h3>
            <span className="brand-badge">{items.length} {items.length === 1 ? 'part' : 'parts'}</span>
          </div>
          <button className="drawer-close-btn" onClick={onClose} style={{ position: 'static' }}>
            <X size={18} />
          </button>
        </div>

        {/* ── Free Express Shipping Meter (Robocraze Style) ── */}
        <div className="cart-shipping-meter">
          <div className="shipping-meter-header">
            <Truck size={15} className="text-emerald" />
            {isFreeShipping ? (
              <span style={{ color: 'var(--emerald-light)', fontWeight: 800 }}>
                🎉 You've unlocked FREE Express Shipping across India!
              </span>
            ) : (
              <span>
                Add <strong style={{ color: 'var(--text-primary)' }}>₹{amountNeeded.toLocaleString('en-IN')}</strong> more for <strong>FREE Express Shipping</strong>
              </span>
            )}
          </div>
          <div className="shipping-meter-bar-wrap">
            <div className="shipping-meter-bar-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        {/* Item List */}
        <div className="cart-items-list">
          {items.length === 0 ? (
            <div className="cart-empty-box">
              <ShoppingBag size={48} strokeWidth={1} style={{ opacity: 0.3, marginBottom: '1rem' }} />
              <p style={{ fontWeight: 700, fontSize: '0.95rem' }}>Your shopping cart is empty.</p>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>Explore over {(totalProducts || 0).toLocaleString('en-IN')}+ electronics components & add items to your cart.</span>
            </div>
          ) : (
            items.map((item) => (
              <div key={item.id} className="cart-item-card">
                <img
                  src={item.image}
                  alt={item.name}
                  className="cart-item-img"
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    if (item.image && (item.image.includes('gorobo.amazecc') || item.image.includes('/images/products/')) && !e.target.dataset.triedGithub) {
                      e.target.dataset.triedGithub = 'true';
                      const fname = item.image.split('/').pop();
                      e.target.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
                    }
                  }}
                />

                <div className="cart-item-details">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                    <div>
                      <span className="cart-item-sku">{formatSku(item.id)}</span>
                      {isPreorderItem(item) && (
                        <span
                          style={{
                            display: 'inline-block',
                            marginLeft: '6px',
                            padding: '1px 7px',
                            borderRadius: '999px',
                            fontSize: '0.68rem',
                            fontWeight: 700,
                            background: 'rgba(245, 158, 11, 0.16)',
                            color: '#b45309',
                            border: '1px solid rgba(245, 158, 11, 0.35)',
                          }}
                        >
                          Available for Pre-order
                        </span>
                      )}
                      <div className="cart-item-title" title={item.name}>{item.name}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemove(item.id)}
                      className="cart-remove-btn"
                      title="Remove item"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                    <div className="cart-item-price">{formatINR(item.price * item.qty)}</div>

                    <div className="qty-stepper">
                      <button
                        type="button"
                        className="qty-step-btn"
                        onClick={() => onUpdateQty(item.id, item.qty - 1)}
                      >
                        <Minus size={12} />
                      </button>
                      <span className="qty-val-num">{item.qty}</span>
                      <button
                        type="button"
                        className="qty-step-btn"
                        onClick={() => onUpdateQty(item.id, item.qty + 1)}
                      >
                        <Plus size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer & Order Actions */}
        {items.length > 0 && (
          <div className="cart-footer">
            <div className="cart-summary-lines">
              <div className="summary-line">
                <span>Subtotal</span>
                <span>{formatINR(total)}</span>
              </div>
              <div className="summary-line total">
                <span>Total</span>
                <span className="total-val">{formatINR(total)}</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {/* Checkout is an in-app view, so this just switches views.
                  No document load, so nothing to wait for and no curtain to
                  dismiss — navigation is immediate.

                  This must NOT also call onClose(). That is the drawer's
                  dismiss handler, which runs history.back() so a plain Back
                  returns to where the drawer was opened from. Firing it here
                  traversed back in the same tick as the navigation, and the
                  resulting popstate overwrote the checkout entry - traced as
                  BACK {"modal":"cart"} -> REPLACE {"view":"checkout"} ->
                  POP -> null. Checkout then had no history entry of its own,
                  Back exited the site, and the view reverted to whatever was
                  behind it. onOpenCheckout closes the drawer itself by
                  switching the view, which unmounts this component. */}
              <button
                type="button"
                className="btn-checkout-primary"
                onClick={() => { onOpenCheckout?.(); }}
              >
                <span>Proceed to Secure Checkout</span>
                <ArrowRight size={16} />
              </button>
            </div>

            {items.some((it) => isPreorderItem(it)) && (
              <div
                style={{
                  fontSize: '0.75rem',
                  lineHeight: 1.4,
                  padding: '8px 10px',
                  borderRadius: '8px',
                  marginBottom: '10px',
                  background: 'rgba(245, 158, 11, 0.1)',
                  border: '1px solid rgba(245, 158, 11, 0.3)',
                  color: 'var(--text-primary)',
                }}
              >
                <strong>Pre-order item in cart:</strong> Our team will confirm availability and dispatch details before fulfilment.
              </div>
            )}

            <div className="cart-trust-footer">
              <CheckCircle2 size={12} className="text-emerald" />
              <span>Your cart is saved · Order confirmed on WhatsApp</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default memo(CartDrawer);
