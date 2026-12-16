import { memo, useState, useMemo } from 'react';
import { 
  ShoppingBag, 
  Plus, 
  Minus, 
  Copy, 
  Check, 
  Sparkles, 
  Zap, 
  Eye, 
  MessageSquare, 
  ShieldCheck,
  Tag
} from 'lucide-react';
import { extractSpecs, formatSku, generateWhatsAppRfqUrl } from '../utils/specExtractor';
import CATEGORY_SHORT_NAMES from '../utils/categoryLabels';
import { isPreorderItem } from '../utils/bundleInventory';

/**
 * Compact the voltage range so the category label beside it stops truncating on
 * a narrow card: "3.3V - 5.0V" -> "3.3-5V", "5V - 24V DC" -> "5-24V DC".
 *
 * Strip every unit, then re-attach exactly one after the final digit. Earlier
 * attempts both failed in instructive ways: attaching per segment gave
 * "5-24V DCV" (the last segment ends in a qualifier), and a negative-lookahead
 * for "last digit" attached to the *first* number instead.
 */
function compactVoltage(v) {
  const text = String(v).replace(/\s*-\s*/g, '-');
  if (!/\d\s*V/i.test(text)) return text;
  const stripped = text.replace(/\s*V\b/gi, '');
  const lastDigit = stripped.search(/\d(?=[^\d]*$)/);
  if (lastDigit === -1) return stripped;
  return stripped.slice(0, lastDigit + 1) + 'V' + stripped.slice(lastDigit + 1);
}

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Number(amount).toLocaleString('en-IN');
}

function ProductCard({ 
  product, 
  onAddToCart, 
  onUpdateQty, 
  onViewDetails, 
  cartQty = 0,
  viewMode = 'grid'
}) {
  const { id, name, category, image, inStock = true, price = 0, regularPrice } = product;
  const preorder = isPreorderItem(product);
  const effectiveInStock = preorder ? false : inStock;
  const droneGroup = product._droneCategory;
  const [imgError, setImgError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [cardQty, setCardQty] = useState(cartQty > 0 ? cartQty : 1);

  const sku = useMemo(() => formatSku(id), [id]);
  const specs = useMemo(() => extractSpecs(product), [product]);

  const basePrice = Number(price) || 0;
  // No strike-through price or discount badge.
  //
  // These were showing `price * 1.28` struck through with a "22% OFF" ribbon on
  // every one of 3,669 products. The catalog carries no mrp / originalPrice /
  // salePrice field at all (verified across every record), so that comparison
  // was invented - a fabricated markdown on the entire catalogue, which is
  // misleading to customers and a consumer-protection problem, not a design
  // flourish. Prices are shown on their own until real sale data exists.

  // A "bulk tier" price of displayPrice * 0.88 used to be computed here. It was
  // never rendered, but it was the same fabrication as the removed markdown: the
  // catalog has no bulk pricing data, so any derived discount is invented.

  const showImage = image && !imgError;

  const handleCopySku = (e) => {
    e.stopPropagation();
    navigator.clipboard?.writeText(sku);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleWhatsAppRfq = (e) => {
    e.stopPropagation();
    const url = generateWhatsAppRfqUrl({
      sku,
      mpn: specs.mpn,
      name,
      price: basePrice,
      qty: cardQty
    });
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleQuickAdd = (e) => {
    e.stopPropagation();
    onAddToCart(product, cardQty);
  };

  const handleIncrement = (e) => {
    e.stopPropagation();
    if (cartQty > 0) {
      const next = cartQty + 1;
      setCardQty(next);
      onUpdateQty(id, next);
    } else {
      const next = cardQty + 1;
      setCardQty(next);
    }
  };

  const handleDecrement = (e) => {
    e.stopPropagation();
    if (cartQty > 0) {
      const next = cartQty - 1;
      setCardQty(Math.max(1, next));
      onUpdateQty(id, next);
    } else {
      const next = Math.max(1, cardQty - 1);
      setCardQty(next);
    }
  };

  return (
    <article 
      className={`pro-card dev-card robocraze-card ${viewMode === 'compact' ? 'compact-mode' : ''}`}
      onClick={() => onViewDetails(product)}
    >
      {/* ── Top Header Strip: SKU + Stock Status ── */}
      <div className="dev-card-header" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          onClick={handleCopySku}
          className={`dev-sku-pill ${copied ? 'copied' : ''}`}
          title="Click to copy SKU Part Code"
        >
          {copied ? <Check size={11} className="text-emerald" /> : <Copy size={11} />}
          <span>{sku}</span>
        </button>

        {/* The word is dropped below 520px (see surfaces.css): two cards fit
            across a phone, leaving ~129px for this row, and the badge was
            squeezing the SKU pill down to "ETD-". The dot keeps its colour and
            the full label stays on the element for screen readers and hover. */}
        <span
          className={`dev-stock-badge ${effectiveInStock ? 'in-stock' : 'out-stock'}${preorder ? ' preorder-badge' : ''}`}
          title={preorder ? 'Available for Pre-order' : effectiveInStock ? 'In Stock' : 'Pre-Order'}
          aria-label={preorder ? 'Available for Pre-order' : effectiveInStock ? 'In Stock' : 'Pre-Order'}
        >
          <span className="stock-dot" />
          <span className="dev-stock-text">{preorder ? 'Pre-order' : effectiveInStock ? 'In Stock' : 'Pre-Order'}</span>
        </span>
      </div>

      {/* ── Card Media Box with Hover Actions ── */}
      <div className="pro-card-media dev-media-box">
        {showImage ? (
          <img
            src={image && image.includes('gorobo.amazecc') ? `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${image.split('/').pop()}` : image}
            alt={name}
            className="pro-card-img"
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={(e) => {
              if (image && image.includes('/images/products/') && !e.target.dataset.triedGithub) {
                e.target.dataset.triedGithub = 'true';
                const fname = image.split('/').pop();
                e.target.src = `https://raw.githubusercontent.com/AmazeContinuityProjects/GoRoboOld/main/public/images/products/${fname}`;
              } else {
                setImgError(true);
              }
            }}
          />
        ) : (
          <div className="dev-img-placeholder">
            <Sparkles size={28} opacity={0.3} />
          </div>
        )}

        {/* Hover Peek Quick-Inspect Overlay */}
        <div className="dev-media-overlay" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="dev-quick-btn"
            onClick={() => onViewDetails(product)}
            title="Inspect Full Specifications"
          >
            <Eye size={15} />
            <span>View Specs</span>
          </button>
        </div>
      </div>

      {/* ── Product Details & Titles ── */}
      <div className="pro-card-body">
        <div className="dev-category-row">
          <span className="dev-category-tag" title={category || undefined}>
            {CATEGORY_SHORT_NAMES[category] || category}
          </span>
          {/* Drone parts all share one category, so the component group is what
              actually distinguishes them on the card. */}
          {droneGroup && (
            <span className="dev-drone-group-tag">{droneGroup}</span>
          )}
          {specs.voltage && specs.voltage !== 'Generic' && (
            <span className="dev-spec-chip-subtle" title={specs.voltage}>
              {compactVoltage(specs.voltage)}
            </span>
          )}
        </div>

        <h3 className="pro-card-title dev-title" title={name}>
          {name}
        </h3>

        {/* ── Pricing Block ── */}
        <div className="dev-pricing-block">
          <div className="price-row-main">
            <span className="pro-price-current">
              {formatINR(basePrice)}
            </span>
            {Number(regularPrice) > basePrice && (
              <span className="pro-price-mrp" style={{ textDecoration: 'line-through', color: 'var(--text-muted)', fontSize: '0.8rem', marginLeft: '6px' }}>
                {formatINR(regularPrice)}
              </span>
            )}
          </div>
        </div>

        {/* ── Inline Quantity Adjuster & Add-to-Cart ── */}
        <div className="card-action-bar" onClick={(e) => e.stopPropagation()}>
          {cartQty > 0 ? (
            <div className="dev-card-qty-stepper in-cart">
              <button 
                type="button" 
                className="dev-card-qty-btn minus" 
                onClick={handleDecrement}
                title="Decrease quantity in cart"
                aria-label="Decrease quantity"
              >
                <Minus size={13} />
              </button>
              <div className="dev-card-qty-label" title={`In Cart: ${cartQty}`}>
                <span className="dev-card-qty-count">{cartQty}</span>
                <span className="dev-card-qty-subtext">in cart</span>
              </div>
              <button 
                type="button" 
                className="dev-card-qty-btn plus" 
                onClick={handleIncrement}
                title="Increase quantity in cart"
                aria-label="Increase quantity"
              >
                <Plus size={14} />
              </button>
            </div>
          ) : (
            <>
              <div className="qty-stepper-compact">
                <button 
                  type="button" 
                  className="qty-btn" 
                  onClick={handleDecrement}
                  disabled={cardQty <= 1}
                  title="Decrease quantity"
                >
                  <Minus size={12} />
                </button>
                <span className="qty-val">{cardQty}</span>
                <button 
                  type="button" 
                  className="qty-btn" 
                  onClick={handleIncrement}
                  title="Increase quantity"
                >
                  <Plus size={12} />
                </button>
              </div>

              <button
                type="button"
                className="btn-add-cart dev-card-btn"
                onClick={handleQuickAdd}
              >
                <ShoppingBag size={14} />
                <span>{preorder ? 'Pre-order' : 'Add to Cart'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </article>
  );
}

export default memo(ProductCard);
