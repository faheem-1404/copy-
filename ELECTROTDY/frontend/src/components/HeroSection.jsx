import { memo, useState } from 'react';
import {
  STARTER_KIT_SKU,
  STARTER_KIT_PREORDER,
  STARTER_KIT_PRICING,
} from '../config/starterKit';
import StarterKitExplodedView from './StarterKitExplodedView';

/* College-reach badge artwork. The file lives in frontend/public/images/ so
   Vite serves it at this path; anything outside public/ 404s and the block
   hides itself rather than showing a broken image. */
const HERO_SPREAD_IMAGE = '/images/hero-spread.png';

function formatINR(amount) {
  if (amount === undefined || amount === null || isNaN(amount)) return '₹0';
  return '₹' + Number(amount).toLocaleString('en-IN');
}

import {
  Cpu,
  Radio,
  BatteryCharging,
  Cog,
  Wifi,
  Wrench,
  ShieldCheck,
  Truck,
  Zap,
  Monitor,
  ArrowRight,
  ShoppingBag,
  Clock,
  Users,
  Grid2X2,
  FileSpreadsheet,
} from 'lucide-react';

const FEATURED_CATEGORIES = [
  {
    name: 'Development Boards & Microcontrollers',
    shortName: 'Dev Boards & MCUs',
    sub: 'ESP32, STM32, Pico, Arduino',
    count: '240+ Parts',
    icon: Cpu,
    color: '#6d28d9',
    gradient: 'linear-gradient(135deg, rgba(16,185,129,0.18), rgba(6,182,212,0.06))'
  },
  {
    name: 'Sensors & Transducers',
    shortName: 'Sensors & Transducers',
    sub: 'IMU, Gas, Distance, NPK, Baro',
    count: '310+ Parts',
    icon: Radio,
    color: '#7c3aed',
    gradient: 'linear-gradient(135deg, rgba(6,182,212,0.18), rgba(59,130,246,0.06))'
  },
  {
    name: 'Motors, Drivers & Robotics',
    shortName: 'Motors & Actuators',
    sub: 'Steppers, Servos, L298N, TB6600',
    count: '180+ Parts',
    icon: Cog,
    color: '#8b5cf6',
    gradient: 'linear-gradient(135deg, rgba(245,158,11,0.18), rgba(239,68,68,0.06))'
  },
  {
    name: 'Power Supplies & Batteries',
    shortName: 'Power & Battery Suites',
    sub: '18650, BMS, XL6009, Buck/Boost',
    count: '190+ Parts',
    icon: BatteryCharging,
    color: '#8b5cf6',
    gradient: 'linear-gradient(135deg, rgba(139,92,246,0.18), rgba(236,72,153,0.06))'
  },
  {
    name: 'Wireless & Communication',
    shortName: 'Wireless & IoT Nodes',
    sub: 'NRF24, LoRa Ra-02, SIM800, GPS',
    count: '130+ Parts',
    icon: Wifi,
    color: '#7c3aed',
    gradient: 'linear-gradient(135deg, rgba(236,72,153,0.18), rgba(139,92,246,0.06))'
  },
  {
    name: 'Displays & Indicators',
    shortName: 'Displays & Optoelectronics',
    sub: '0.96 OLED, 16x2 LCD, Matrix',
    count: '95+ Parts',
    icon: Monitor,
    color: '#5b21b6',
    gradient: 'linear-gradient(135deg, rgba(59,130,246,0.18), rgba(6,182,212,0.06))'
  },
  {
    name: 'Prototyping, Tools & Hardware',
    shortName: 'Lab Tools & Connectors',
    sub: 'Soldering, Jumper Wires, Sockets',
    count: '115+ Parts',
    icon: Wrench,
    color: '#8b5cf6',
    gradient: 'linear-gradient(135deg, rgba(20,184,166,0.18), rgba(16,185,129,0.06))'
  },
];

function HeroSection({
  selectedCategory,
  onSelectCategory,
  onOpenBOMMatcher,
  onOpenStarterKit,
  totalProducts = 0,
}) {
  // Marketing copy used to hard-code "1,200+" in five places and went stale the
  // moment the catalog grew. It now reads from the live catalog, so it cannot
  // drift again.
  const stockCount = (totalProducts || 0).toLocaleString('en-IN');

  const [spreadImageOk, setSpreadImageOk] = useState(true);

  return (
    <>
      <section className="hero-section">
        <div className="store-container">
          {/* ── Top Announcement Ticker ── */}
          <div className="hero-ticker-bar">
            <div className="ticker-item">
              <span className="ticker-dot" />
              <strong>{stockCount}+ Stocked Hardware SKUs</strong>
            </div>
            <span className="ticker-sep">•</span>
            <div className="ticker-item">
              <Clock size={13} className="text-emerald" />
              <span>Same-Day Dispatch on Orders Before 4 PM</span>
            </div>
            <span className="ticker-sep">•</span>
            <div className="ticker-item">
              <Truck size={13} className="text-cyan" />
              <span>Bulk &amp; Project Quotes on Request</span>
            </div>
          </div>

          {/* ── Main Hero Showcase Grid ── */}
          <div className="hero-banner-grid">
{/* Left Hero Card: Centered Clean Value Proposition & Dual CTAs */}
          <div className="hero-main-card centered">
            <div className="hero-badge-pill">
              <span className="hero-live-dot" />
              <span>Same-Day Dispatch · Place Order Before 4 PM</span>
            </div>

            {/* The reach claim breaks the headline in two, so the module reads
                as the proof sitting between the promise and the audience. */}
            <h1 className="hero-headline">
              <span className="hero-headline-line">Precision Electronics</span>
              <span className="hero-spread" hidden={!spreadImageOk}>
                <img
                  className="hero-spread-img"
                  src={HERO_SPREAD_IMAGE}
                  alt="OLED module on screen: spread across 10+ colleges"
                  onError={() => setSpreadImageOk(false)}
                />
              </span>
              <span className="hero-headline-line">&amp; Robotics Hardware</span>
            </h1>

              {/* Centered High-Converting Action Buttons */}
              <div className="hero-actions-row">
                <a
                  href="#catalog-section"
                  className="btn-hero-explore"
                  onClick={(e) => {
                    e.preventDefault();
                    const el = document.getElementById('catalog-section') || document.querySelector('.catalog-toolbar');
                    if (el) {
                      const header = document.querySelector('.site-header');
                      const headerH = header ? header.offsetHeight : 64;
                      const y = el.getBoundingClientRect().top + window.pageYOffset - headerH - 8;
                      window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
                    }
                  }}
                >
                  <ShoppingBag size={16} />
                  <span>Explore {stockCount}+ Components</span>
                  <ArrowRight size={15} />
                </a>

                <button type="button" className="btn-hero-bom" onClick={onOpenBOMMatcher}>
                  <FileSpreadsheet size={16} className="text-emerald" />
                  <span>Launch BOM Matcher</span>
                </button>
              </div>

              {/* Balanced bottom strip — fills lower card space with useful trust signals */}
              <div className="hero-card-meta-strip">
                <span className="hero-meta-chip">
                  <Zap size={13} /> Zero MOQ · Buy 1 Piece
                </span>
                <span className="hero-meta-chip">
                  <ShieldCheck size={13} /> Lab-Verified Pinouts
                </span>
                <span className="hero-meta-chip">
                  <Truck size={13} /> Bulk Quotes Ready
                </span>
              </div>
            </div>

            {/* Right Hero Card: Minimal Premium Starter Kit Showcase */}
            <div className="hero-spotlight-card hero-starter-card">
              <div className="hero-starter-visual">
                <StarterKitExplodedView variant="hero" />
              </div>

              <div className="hero-starter-content">
                <div className="hero-starter-meta-row">
                  <span className="hero-starter-eyebrow">ELECTRODY · STUDENT EDITION</span>
                  <span className="hero-starter-preorder">{STARTER_KIT_PREORDER.badge}</span>
                </div>

                <h2 className="hero-starter-headline">
                  Build Your First Project. Then Build Something Bigger.
                </h2>

                <p className="hero-starter-desc">
                  Everything you need to explore electronics, experiment with hardware and start building your own projects.
                </p>

                <p className="hero-starter-specs">
                  150+ components and accessories · 3 learning phases · 120 jumper wires.
                </p>

                <div className="hero-starter-footer">
                  <div className="hero-starter-pricing">
                    <span className="hero-starter-price">
                      {formatINR(STARTER_KIT_PRICING.sellingPrice)}
                    </span>
                    <span className="hero-starter-mrp">
                      {formatINR(STARTER_KIT_PRICING.regularPrice)}
                    </span>
                    <span className="hero-starter-sku">{STARTER_KIT_SKU}</span>
                  </div>

                  <div className="hero-starter-actions">
                    <button
                      type="button"
                      className="hero-starter-btn-primary"
                      onClick={() => onOpenStarterKit?.()}
                    >
                      <span>Explore Starter Kit</span>
                      <ArrowRight size={14} />
                    </button>
                    <button
                      type="button"
                      className="hero-starter-btn-secondary"
                      onClick={() => onOpenStarterKit?.('whats-inside')}
                    >
                      <span>View What&apos;s Inside</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Everything below the hero sits on the soft-white shopping ground. The
        violet band is the signature statement, not the page background: letting
        it run on through the category grid pushed violet well past its share of
        the composition and flattened the light/dark rhythm. */}
      <section className="discovery-section">
        <div className="store-container">

          {/* ── Category Quick Navigator Grid (Explore by Hardware Domain) ── */}
          <div className="category-strip-wrapper">
            <div className="category-strip-title">
              <div>
                <span className="strip-heading">Explore by Hardware Domain</span>
                <p className="strip-subheading">Select a category to filter live technical specifications & pricing</p>
              </div>

              {selectedCategory && (
                <button
                  type="button"
                  className="clear-cat-btn"
                  onClick={() => onSelectCategory(null)}
                  title="Clear the category filter and show every component"
                >
                  <Grid2X2 size={14} />
                  Show all categories
                  <span className="clear-cat-count">{totalProducts}</span>
                </button>
              )}
            </div>

            <div className="category-cards-grid">
              {FEATURED_CATEGORIES.map((cat) => {
                const Icon = cat.icon;
                const isActive = selectedCategory === cat.name;
                return (
                  <button
                    key={cat.name}
                    type="button"
                    className={`category-feature-card ${isActive ? 'active' : ''}`}
                    onClick={() => onSelectCategory(isActive ? null : cat.name, true)}
                    style={{ '--cat-color': cat.color, '--cat-bg': cat.gradient }}
                  >
                    <div className="cat-card-top">
                      <div className="cat-card-icon" style={{ color: cat.color }}>
                        <Icon size={20} strokeWidth={2.2} />
                      </div>
                      <span className="cat-card-count">{cat.count}</span>
                    </div>

                    <div className="cat-card-content">
                      <h4 className="cat-card-name">{cat.shortName}</h4>
                      <p className="cat-card-sub">{cat.sub}</p>
                    </div>

                    <div className="cat-card-indicator" />
                  </button>
                );
              })}
            </div>
          </div>

          {/* ── Trust Pillars Strip (4 Key Guarantees) ── */}
          <div className="trust-strip">
            <div className="trust-strip-item">
              <Truck size={20} className="text-emerald" />
              <div>
                <strong>Same-Day Dispatch Cut-Off 4 PM</strong>
                <span>Place your order before 4 PM and it ships today</span>
              </div>
            </div>

            <div className="trust-strip-item">
              <ShieldCheck size={20} className="text-cyan" />
              <div>
                <strong>100% Tested QA Tolerances</strong>
                <span>Pre-checked pinouts & operational voltages</span>
              </div>
            </div>

            <div className="trust-strip-item">
              <Users size={20} className="text-purple" />
              <div>
                <strong>Single-Piece Buying</strong>
                <span>No MOQ, no bulk minimums, no lead time</span>
              </div>
            </div>

            <div className="trust-strip-item">
              <Zap size={20} className="text-amber" />
              <div>
                <strong>Bulk &amp; Project Quotes</strong>
                <span>Send a BOM list on WhatsApp for project pricing</span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

export default memo(HeroSection);
