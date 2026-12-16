import { memo, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ShoppingBag,
  Plus,
  Minus,
  CheckCircle2,
  Cpu,
  Radio,
  Wifi,
  Layers,
  Clock,
  ShieldCheck,
  Sparkles,
  Copy,
  Check,
  ChevronDown,
  Package,
} from 'lucide-react';
import {
  STARTER_KIT_SKU,
  STARTER_KIT_PREORDER,
  STARTER_KIT_PRICING,
  STARTER_KIT_BOM,
  LEARNING_PHASES,
  BUILDABLE_PROJECTS,
  STARTER_KIT_FALLBACK_PRODUCT,
} from '../config/starterKit';
import StarterKitExplodedView from './StarterKitExplodedView';
import '../styles/starterKit.css';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Number(amount).toLocaleString('en-IN');
}

const PHASE_ICONS = [Cpu, Radio, Wifi];

function StarterKitPage({
  product,
  onBackToCatalog,
  onAddToCart,
  onUpdateQty,
  cartQty = 0,
  initialSection = null,
}) {
  const kit = product || STARTER_KIT_FALLBACK_PRODUCT;
  const [qty, setQty] = useState(cartQty > 0 ? cartQty : 1);
  const [copiedSku, setCopiedSku] = useState(false);

  useEffect(() => {
    if (initialSection === 'whats-inside') {
      const timer = setTimeout(() => {
        const el = document.getElementById('starter-kit-contents');
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return () => clearTimeout(timer);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [initialSection]);

  const handleCopySku = () => {
    navigator.clipboard?.writeText(STARTER_KIT_SKU);
    setCopiedSku(true);
    setTimeout(() => setCopiedSku(false), 1800);
  };

  const handlePreorderAdd = () => {
    onAddToCart?.(kit, qty);
  };

  const scrollToContents = () => {
    const el = document.getElementById('starter-kit-contents');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="sk-page">
      <div className="store-container">
        {/* Top Back Navigation */}
        <div className="sk-breadcrumb-row">
          <button type="button" className="sk-back-btn" onClick={onBackToCatalog}>
            <ArrowLeft size={15} />
            <span>Back to Catalogue</span>
          </button>
          <span className="sk-breadcrumb-cat">Electronics Starter Kits</span>
        </div>

        {/* ── Hero Product Fold ── */}
        <section className="sk-hero-grid">
          <div className="sk-media-card">
            <div className="sk-media-badges">
              <span className="sk-preorder-pill">
                <Clock size={13} />
                <span>{STARTER_KIT_PREORDER.badge}</span>
              </span>
              <button
                type="button"
                className="sk-sku-pill"
                onClick={handleCopySku}
                title="Copy bundle SKU"
              >
                {copiedSku ? <Check size={12} /> : <Copy size={12} />}
                <span>{STARTER_KIT_SKU}</span>
              </button>
            </div>
            <StarterKitExplodedView variant="page" />
            <p className="sk-img-caption">
              Interactive exploded view of all 21 isolated component groups: Arduino Uno R3 DIP, ESP32 DevKit CP2102, 2×18650 battery pack, 120 jumper wires, 2 USB data cables, sensors, motor driver, OLED &amp; RFID.
            </p>
          </div>

          <div className="sk-buy-card">
            <span className="sk-kicker">ELECTRODY ULTIMATE ELECTRONICS STARTER KIT</span>
            <h1 className="sk-headline">Your Entire Electronics Journey. In One Box.</h1>
            <p className="sk-subtitle">From Your First LED Blink to Your First IoT Project.</p>
            <p className="sk-description">
              Start with simple LED circuits. Move to sensors and motor control. Finish with ESP32, OLED displays and RFID. Everything in one carefully curated beginner electronics kit.
            </p>

            {/* Pricing Block */}
            <div className="sk-price-box">
              <div className="sk-price-row">
                <span className="sk-price-current">{formatINR(STARTER_KIT_PRICING.sellingPrice)}</span>
                <span className="sk-price-regular">{formatINR(STARTER_KIT_PRICING.regularPrice)}</span>
                <span className="sk-price-save">Save ₹{STARTER_KIT_PRICING.regularPrice - STARTER_KIT_PRICING.sellingPrice}</span>
              </div>
              <div className="sk-preorder-callout">
                <div className="sk-preorder-callout-title">
                  <Clock size={15} />
                  <strong>{STARTER_KIT_PREORDER.badge}</strong>
                </div>
                <p>{STARTER_KIT_PREORDER.notice}</p>
              </div>
            </div>

            {/* Cart / Preorder Action */}
            <div className="sk-cta-row">
              {cartQty > 0 ? (
                <div className="sk-in-cart-stepper">
                  <button
                    type="button"
                    className="sk-step-btn"
                    onClick={() => onUpdateQty?.(kit.id, cartQty - 1)}
                    aria-label="Decrease kit quantity"
                  >
                    <Minus size={15} />
                  </button>
                  <div className="sk-step-label">
                    <strong>{cartQty}</strong>
                    <span>reserved in cart</span>
                  </div>
                  <button
                    type="button"
                    className="sk-step-btn"
                    onClick={() => onUpdateQty?.(kit.id, cartQty + 1)}
                    aria-label="Increase kit quantity"
                  >
                    <Plus size={15} />
                  </button>
                </div>
              ) : (
                <>
                  <div className="sk-qty-picker">
                    <button
                      type="button"
                      onClick={() => setQty((q) => Math.max(1, q - 1))}
                      disabled={qty <= 1}
                      aria-label="Decrease quantity"
                    >
                      <Minus size={14} />
                    </button>
                    <span>{qty}</span>
                    <button
                      type="button"
                      onClick={() => setQty((q) => q + 1)}
                      aria-label="Increase quantity"
                    >
                      <Plus size={14} />
                    </button>
                  </div>
                  <button type="button" className="sk-btn-primary" onClick={handlePreorderAdd}>
                    <ShoppingBag size={17} />
                    <span>Pre-order Starter Kit</span>
                  </button>
                </>
              )}

              <button type="button" className="sk-btn-secondary" onClick={scrollToContents}>
                <span>View What&apos;s Inside</span>
                <ChevronDown size={16} />
              </button>
            </div>

            {/* Honest Highlights */}
            <div className="sk-trust-row">
              <span>
                <Layers size={14} /> 20 Curated Component Lines
              </span>
              <span>
                <ShieldCheck size={14} /> Verified Arduino DIP + ESP32 CP2102
              </span>
              <span>
                <Package size={14} /> 120 Jumper Wires Included
              </span>
            </div>
          </div>
        </section>

        {/* ── Three Visual Learning Phases ── */}
        <section className="sk-section">
          <div className="sk-section-header">
            <span className="sk-section-eyebrow">STRUCTURED LEARNING PATH</span>
            <h2>Three Phases From Beginner to Builder</h2>
            <p>Every component in the kit maps directly to a hands-on progression — no filler parts, no dead-end boards.</p>
          </div>

          <div className="sk-phases-grid">
            {LEARNING_PHASES.map((phase, idx) => {
              const Icon = PHASE_ICONS[idx] || Sparkles;
              return (
                <article key={phase.code} className={`sk-phase-card sk-phase-${idx + 1}`}>
                  <div className="sk-phase-top">
                    <span className="sk-phase-num">{phase.number}</span>
                    <div className="sk-phase-icon">
                      <Icon size={20} />
                    </div>
                  </div>
                  <div className="sk-phase-code">{phase.code}</div>
                  <h3 className="sk-phase-title">{phase.title}</h3>
                  <p className="sk-phase-summary">{phase.summary}</p>
                  <div className="sk-phase-chips">
                    {phase.parts.map((part) => (
                      <span key={part} className="sk-part-chip">
                        {part}
                      </span>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* ── Complete Contents (BOM) Section ── */}
        <section id="starter-kit-contents" className="sk-section">
          <div className="sk-section-header">
            <span className="sk-section-eyebrow">COMPLETE BILL OF MATERIALS</span>
            <h2>What&apos;s Inside the Kit</h2>
            <p>Every single component is mapped to its exact ELECTRODY SKU with verified quantities.</p>
          </div>

          {/* Prominent 120 Jumper Wires Callout */}
          <div className="sk-jumper-highlight">
            <div className="sk-jumper-stat">
              <strong>120</strong>
              <span>Jumper Wires Included</span>
            </div>
            <div className="sk-jumper-breakdown">
              <div className="sk-jumper-pill">
                <CheckCircle2 size={15} />
                <span><strong>40</strong> Male-to-Male</span>
              </div>
              <div className="sk-jumper-pill">
                <CheckCircle2 size={15} />
                <span><strong>40</strong> Male-to-Female</span>
              </div>
              <div className="sk-jumper-pill">
                <CheckCircle2 size={15} />
                <span><strong>40</strong> Female-to-Female</span>
              </div>
            </div>
          </div>

          <div className="sk-bom-table-wrap">
            <table className="sk-bom-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Component</th>
                  <th>Phase</th>
                  <th>ELECTRODY SKU</th>
                  <th className="sk-num">Qty</th>
                </tr>
              </thead>
              <tbody>
                {STARTER_KIT_BOM.map((item) => (
                  <tr key={item.componentId}>
                    <td className="sk-idx">{item.line}</td>
                    <td className="sk-comp-name">{item.name}</td>
                    <td>
                      <span className={`sk-phase-tag p${item.phase}`}>
                        Phase {item.phase}
                      </span>
                    </td>
                    <td>
                      <code className="sk-code-sku">{item.componentSku}</code>
                    </td>
                    <td className="sk-num">
                      <strong>{item.qty}</strong> <span className="sk-unit">{item.unit}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* ── What Can You Build? ── */}
        <section className="sk-section">
          <div className="sk-section-header">
            <span className="sk-section-eyebrow">HANDS-ON PROJECTS</span>
            <h2>What Can You Build?</h2>
            <p>Build real working prototypes across embedded logic, sensing, motor control, displays, RFID, and Wi-Fi IoT.</p>
          </div>

          <div className="sk-projects-grid">
            {BUILDABLE_PROJECTS.map((proj) => (
              <article key={proj.title} className="sk-project-card">
                <span className="sk-project-phase">{proj.phase}</span>
                <h3>{proj.title}</h3>
                <p>{proj.description}</p>
                <div className="sk-project-parts">{proj.parts}</div>
              </article>
            ))}
          </div>
        </section>

        {/* ── Bottom Preorder Bar ── */}
        <section className="sk-bottom-cta">
          <div>
            <span className="sk-preorder-pill">
              <Clock size={13} />
              <span>{STARTER_KIT_PREORDER.badge}</span>
            </span>
            <h3>Ready to reserve the ELECTRODY Ultimate Electronics Starter Kit?</h3>
            <p>{STARTER_KIT_PREORDER.notice}</p>
          </div>
          <div className="sk-bottom-actions">
            <div className="sk-bottom-price">
              <span className="sk-price-current">{formatINR(STARTER_KIT_PRICING.sellingPrice)}</span>
              <span className="sk-price-regular">{formatINR(STARTER_KIT_PRICING.regularPrice)}</span>
            </div>
            <button type="button" className="sk-btn-primary" onClick={handlePreorderAdd}>
              <ShoppingBag size={17} />
              <span>{cartQty > 0 ? `Add Another (${cartQty} in Cart)` : 'Pre-order Now'}</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}

export default memo(StarterKitPage);
