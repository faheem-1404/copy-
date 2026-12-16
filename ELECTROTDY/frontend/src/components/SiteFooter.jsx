import { memo } from 'react';
import { Link2, Mail, MapPin, Clock, ArrowUpRight, Users, MessageCircle, Phone } from 'lucide-react';
import { COMPANY } from '../config/company';
import { WHATSAPP_DESKS, whatsappLink } from '../utils/contacts';

/**
 * Store footer.
 *
 * Everything rendered here comes from src/config/company.js — no invented
 * address, testimonials, certifications or history. PAN / CIN and the street
 * address are still "____" placeholders in that file, so those fields are
 * detected and omitted rather than printed as rows of underscores.
 */

const PLACEHOLDER = /_{3,}/;

/** Hide any config value that is still an unfilled placeholder. */
const real = (value) => (value && !PLACEHOLDER.test(String(value)) ? String(value) : null);

function SiteFooter({ onNavigateHome, onOpenBOMMatcher, totalProducts }) {
  const city = real(COMPANY.city);
  const region = [real(COMPANY.city), real(COMPANY.state), real(COMPANY.country)]
    .filter(Boolean)
    .join(', ');
  const street = [real(COMPANY.addressLine1), real(COMPANY.addressLine2)].filter(Boolean);
  const legal = [real(COMPANY.legalName)].filter(Boolean);

  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="store-container">
        <div className="footer-top">
          <div className="footer-brand">
            <div className="footer-brand-name">{COMPANY.name}</div>
            <div className="footer-brand-sub">{COMPANY.tagline}</div>

            {/* ZyphraVision is the company behind the storefront - it is also the
                address on every invoice and the contact on the site - so it is
                credited here rather than in the header. The header belongs to
                ELECTRODY, which is the brand being sold. */}
            <div className="footer-parent">
              <span className="footer-parent-chip">
                <img
                  src="/images/zyphravision-logo.png"
                  alt="ZyphraVision"
                  className="footer-parent-mark"
                  width="34"
                  height="34"
                  loading="lazy"
                  decoding="async"
                />
              </span>
              <span className="footer-parent-text">
                A <strong>ZyphraVision</strong> company
              </span>
            </div>
            <p className="footer-blurb">
              {totalProducts
                ? `${totalProducts.toLocaleString('en-IN')} stocked components for electronics `
                : 'Precision electronics and robotics hardware '}
              builders, labs and institutions. Pinout-tested boards and
              hardware you can order in single pieces.
            </p>
          </div>

          <div>
            <h4 className="footer-col-title">Shop</h4>
            <ul className="footer-list">
              <li>
                <button
                  type="button"
                  onClick={() => {
                    onNavigateHome?.();
                    const el = document.getElementById('catalog-section');
                    if (el) el.scrollIntoView({ behavior: 'smooth' });
                    else window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="footer-link-btn"
                >
                  All components
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => {
                    onOpenBOMMatcher?.();
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="footer-link-btn"
                >
                  BOM Matcher
                </button>
              </li>
              <li>
                <a href="https://electrotdy.vercel.app" target="_blank" rel="noreferrer">
                  <Link2 size={14} /> Live storefront
                </a>
              </li>
              <li>
                <a
                  href="https://chat.whatsapp.com/EQHFdKbQ8vN6JTd5vFtE4P"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Users size={14} /> WhatsApp community
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="footer-col-title">Contact</h4>
            <ul className="footer-list">
              {real(COMPANY.email) && (
                <li>
                  <a href={`mailto:${real(COMPANY.email)}`}>
                    <Mail size={14} /> {real(COMPANY.email)}
                  </a>
                </li>
              )}
              {WHATSAPP_DESKS.map((desk) => (
                <li key={desk.phone} className="footer-desk">
                  <div className="footer-desk-row" style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <a
                      href={whatsappLink(desk.phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`WhatsApp ${desk.label} — ${desk.display}`}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                    >
                      <MessageCircle size={14} style={{ color: '#10b981', flexShrink: 0 }} />
                      <span className="footer-desk-text">
                        <strong>{desk.display}</strong>
                        <small>{desk.label} · WhatsApp</small>
                      </span>
                    </a>
                    <a
                      href={`tel:+${desk.phone}`}
                      className="footer-tel-pill"
                      title={`Call ${desk.display}`}
                      style={{
                        fontSize: '0.72rem',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        background: '#e0e7ff',
                        color: '#4338ca',
                        fontWeight: 700,
                        textDecoration: 'none',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px'
                      }}
                    >
                      <Phone size={11} /> Call
                    </a>
                  </div>
                </li>
              ))}
              {real(COMPANY.supportHours) && (
                <li>
                  <span><Clock size={14} /> {real(COMPANY.supportHours)}</span>
                </li>
              )}
            </ul>
          </div>

          <div>
            <h4 className="footer-col-title">Store</h4>
            <ul className="footer-list">
              {region && (
                <li>
                  <span><MapPin size={14} /> {region}</span>
                </li>
              )}
              {street.map((line) => (
                <li key={line}><span>{line}</span></li>
              ))}
              {legal.map((name) => (
                <li key={name}><span>{name}</span></li>
              ))}
              {region && (
                <li>
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(region)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <ArrowUpRight size={14} /> Find us
                  </a>
                </li>
              )}
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <span>© {year} {COMPANY.name}. All rights reserved.</span>
          <span>Single-piece pricing · no bulk minimums</span>
        </div>
      </div>
    </footer>
  );
}

export default memo(SiteFooter);