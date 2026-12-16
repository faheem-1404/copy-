import { memo, useState, useEffect, useMemo } from 'react';
import { 
  X, 
  ShoppingBag, 
  Plus, 
  Minus, 
  Zap, 
  ShieldCheck, 
  Truck, 
  FileText,
  Copy,
  Check,
  Cpu,
  Layers,
  ExternalLink,
  MessageSquare
} from 'lucide-react';
import { extractSpecs, formatSku, generateWhatsAppRfqUrl } from '../utils/specExtractor';
import { Pencil, EyeOff, RotateCcw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import ProductEditor from '../../admin-controls/ui/ProductEditor';
import {
  loadBlocklist as loadBlocklistFromCloud,
  saveBlocklist as saveBlocklistToCloud,
} from '../utils/catalogControls';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Math.round(Number(amount)).toLocaleString('en-IN');
}

function ProductModal({
  product,
  isOpen,
  onClose,
  onAddToCart,
  cartQty = 0,
  onCatalogChanged,
  showToast
}) {
  const [qty, setQty] = useState(1);
  const [copiedSku, setCopiedSku] = useState(false);
  const [editing, setEditing] = useState(false);
  // Editing is owner-only. The save endpoint re-checks the same allowlist
  // against a verified token, so this gate is presentation, not security.
  const { isAdmin, user } = useAuth();

  // Hide from the storefront, and whether it is currently hidden.
  //
  // Two-step: the first click arms, the second commits. Hiding is reversible
  // from the admin panel's Hidden items tab, but this button sits directly
  // beside "Edit product" on a popup that opens with one click from a product
  // card, so a stray click should not pull a live product off the storefront.
  const [hiding, setHiding] = useState(false);
  const [isHidden, setIsHidden] = useState(false);
  const [hideBusy, setHideBusy] = useState(false);
  const [hideArmed, setHideArmed] = useState(false);

  // Re-check hidden state each time the popup opens for a product. A blocklist
  // entry can be added or removed from the admin panel while this modal stays
  // mounted, so reading it once on mount would go stale.
  useEffect(() => {
    if (!isOpen || !isAdmin || !product?.id) {
      setIsHidden(false);
      return;
    }
    let cancelled = false;
    loadBlocklistFromCloud()
      .then((b) => {
        if (!cancelled) setIsHidden((b?.items || []).some((i) => i.id === product.id));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, isAdmin, product?.id]);

  const toggleHidden = async () => {
    if (!user) {
      showToast?.('Sign in with an authorised account first', '⚠️');
      return;
    }
    if (!hideArmed) {
      setHideArmed(true);
      return;
    }
    setHideBusy(true);
    try {
      // Same read-modify-write the admin panel uses: Firestore has no atomic
      // append here and the list is small enough that one document is the
      // simplest thing that cannot half-apply.
      const current = await loadBlocklistFromCloud();
      const items = [...(current.items || [])];
      const at = items.findIndex((i) => i.id === product.id);

      if (at === -1) {
        items.push({
          id: product.id,
          reason: `hidden by owner: ${product.name}`,
          date: new Date().toISOString().slice(0, 10),
          auto: false,
        });
      } else {
        items.splice(at, 1);
      }

      await saveBlocklistToCloud(items);
      const hiding_ = at === -1;
      setIsHidden(hiding_);
      onCatalogChanged?.();
      showToast?.(hiding_ ? `Hidden: ${product.name}` : `Restored: ${product.name}`, '✓');
      // A hidden product is filtered out of the list this popup is showing over,
      // so leaving it open would strand a popup for something no longer listed.
      if (hiding_) onClose?.();
    } catch (err) {
      showToast?.(`Failed: ${err.message}`, '⚠️');
    } finally {
      setHideBusy(false);
      setHideArmed(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setQty(cartQty > 0 ? cartQty : 1);
      // Disarm. This component instance is reused as the popup moves between
      // products, so an armed "Confirm hide" would otherwise still be armed
      // over a different product, and the owner's second click - meant to
      // confirm - would hide that one instead.
      setHideArmed(false);
    }
  }, [isOpen, cartQty, product?.id]);

  // Keyboard shortcut: Escape closes this popup.
  //
  // Skipped while the product editor is open. The editor is a layer on top of
  // this modal and has its own close button, but Escape is handled on `window`,
  // so without this guard pressing Escape inside an open editor closed the popup
  // *underneath* it instead. That read as "Escape does nothing" while silently
  // dismissing the product.
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape' && isOpen && !editing) {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, editing]);

  const sku = useMemo(() => formatSku(product?.id), [product]);
  const specs = useMemo(() => extractSpecs(product), [product]);

  if (!isOpen || !product) return null;

  const unitPrice = Number(product.price) || 0;
  // See ProductCard: the catalog has no real MRP/sale field, so no
  // struck-through comparison price is shown.
  const lineTotal = unitPrice * qty;

  const handleCopySku = () => {
    navigator.clipboard?.writeText(sku);
    setCopiedSku(true);
    setTimeout(() => setCopiedSku(false), 2000);
  };

  const handleWhatsAppRfq = () => {
    const url = generateWhatsAppRfqUrl({
      sku,
      mpn: specs.mpn,
      name: product.name,
      price: unitPrice,
      qty
    });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <>
    <div className="drawer-backdrop dev-modal-backdrop" onClick={onClose}>
      <div className="dev-modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        {/* Close Button */}
        <button className="drawer-close-btn" onClick={onClose} title="Close (Esc)">
          <X size={18} />
        </button>

        <div className="drawer-grid">
          {/* Left Media Column */}
          <div className="drawer-media-col">
            <div className="dev-modal-media-wrap">
              {product.image ? (
                <img
                  src={product.image && product.image.includes('gorobo.amazecc') ? `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${product.image.split('/').pop()}` : product.image}
                  alt={product.name}
                  className="drawer-img-main"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    if (product.image && product.image.includes('/images/products/') && !e.target.dataset.triedGithub) {
                      e.target.dataset.triedGithub = 'true';
                      const fname = product.image.split('/').pop();
                      e.target.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
                    }
                  }}
                />
              ) : (
                <div className="dev-img-placeholder large">
                  <Cpu size={48} opacity={0.3} />
                </div>
              )}
            </div>
          </div>

          {/* Right Content Column */}
          <div className="drawer-info-col">
            {/* Header: Category & Stock Status */}
            <div className="dev-modal-header-row">
              <span className="pro-cat-pill">{product.category || 'Electronic Component'}</span>
              <span className={`dev-stock-badge dev-modal-stock-badge ${product.inStock ? 'in-stock' : 'out-stock'}`}>
                <span className="stock-dot" />
                {product.inStock ? 'In Stock' : 'Pre-Order / RFQ'}
              </span>
            </div>

            {/* Product Title */}
            <h2 className="drawer-title">{product.name}</h2>

            {/* SKU Copy Strip */}
            <div className="dev-sku-copy-strip">
              <span className="sku-label">SKU:</span>
              <button
                type="button"
                onClick={handleCopySku}
                className="sku-copy-btn"
                title="Click to copy SKU"
              >
                <strong>{sku}</strong>
                {copiedSku ? <Check size={12} className="text-emerald" /> : <Copy size={12} />}
              </button>
            </div>

            {/* Owner-only edit affordance. Deliberately prominent: the first
                version was a faint dashed outline that was easy to miss, and an
                owner control that cannot be found does not exist. */}
            {isAdmin && (
              <div className="dev-modal-admin-row">
                <button
                  type="button"
                  className="dev-modal-edit-btn"
                  onClick={() => setEditing(true)}
                >
                  <Pencil size={15} />
                  Edit product
                </button>
                <button
                  type="button"
                  className={`dev-modal-hide-btn ${isHidden ? 'is-restore' : ''} ${
                    hideArmed ? 'is-armed' : ''
                  }`}
                  onClick={toggleHidden}
                  disabled={hideBusy}
                  title={
                    isHidden
                      ? 'Put this product back on the storefront'
                      : hideArmed
                        ? 'Click again to confirm'
                        : 'Hide this product from the storefront'
                  }
                >
                  {isHidden ? <RotateCcw size={15} /> : <EyeOff size={15} />}
                  {hideBusy
                    ? 'Working…'
                    : isHidden
                      ? 'Restore'
                      : hideArmed
                        ? 'Confirm hide'
                        : 'Hide'}
                </button>
                {product._overridden?.length > 0 && (
                  <span className="dev-modal-edited-tag">
                    edited: {product._overridden.join(', ')}
                  </span>
                )}
              </div>
            )}

            {/* Price Block */}
            <div className="dev-modal-price-box">
              <div className="modal-price-main-row">
                <span className="modal-price-val">{formatINR(unitPrice)}</span>
              </div>
              {qty > 1 && (
                <div className="modal-subtotal-hint">
                  Total: <strong>{formatINR(lineTotal)}</strong> for {qty} units
                </div>
              )}
            </div>

            {/* Essential Technical Parameters */}
            {(specs.voltage !== 'Generic' || specs.protocol !== 'Standard IO') && (
              <div className="modal-essential-specs">
                {specs.voltage && specs.voltage !== 'Generic' && (
                  <div className="spec-badge-pill">
                    <span className="spec-badge-k">Voltage:</span>
                    <span className="spec-badge-v">{specs.voltage}</span>
                  </div>
                )}
                {specs.protocol && specs.protocol !== 'Standard IO' && (
                  <div className="spec-badge-pill">
                    <span className="spec-badge-k">Bus:</span>
                    <span className="spec-badge-v">{specs.protocol}</span>
                  </div>
                )}
                <div className="spec-badge-pill">
                  <span className="spec-badge-v">100% Tested QA</span>
                </div>
              </div>
            )}

            {/* Action Buttons: Quantity Stepper & Add to Cart & WhatsApp RFQ */}
            <div className="dev-modal-actions-grid">
              <div className="dev-modal-cart-row">
                <div className="qty-stepper-compact modal-stepper">
                  <button
                    type="button"
                    className="qty-btn"
                    onClick={() => setQty(Math.max(1, qty - 1))}
                    disabled={qty <= 1}
                  >
                    <Minus size={14} />
                  </button>
                  <span className="qty-val">{qty}</span>
                  <button
                    type="button"
                    className="qty-btn"
                    onClick={() => setQty(qty + 1)}
                  >
                    <Plus size={14} />
                  </button>
                </div>

                <button
                  type="button"
                  className="btn-add-cart dev-btn-add-lg"
                  onClick={() => {
                    onAddToCart(product, qty);
                    onClose();
                  }}
                >
                  <ShoppingBag size={16} />
                  <span>Add {qty > 1 ? `(${qty})` : ''} to Cart</span>
                </button>
              </div>

              {/* Instant WhatsApp RFQ Action */}
              <button
                type="button"
                onClick={handleWhatsAppRfq}
                className="btn-whatsapp-rfq dev-rfq-btn"
              >
                <MessageSquare size={15} />
                <span>Instant WhatsApp Inquiry / RFQ</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
    {/* The editor is a layer ON TOP of this modal, so it must be rendered after
        it in the DOM as well as sitting above it in z-order. It used to be
        rendered first, which put it underneath .drawer-backdrop
        (z-index: 2000 !important) while its own backdrop was z-index: 1200.
        The result was that clicking "Edit product" appeared to do nothing at
        all: the panel existed in the DOM but was completely covered by the
        still-open product popup. */}
    {editing && (
      <ProductEditor
        product={product}
        onClose={() => setEditing(false)}
        onSaved={onCatalogChanged}
        showToast={showToast}
      />
    )}
    </>
  );
}

export default memo(ProductModal);
