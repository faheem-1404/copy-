import { useEffect } from 'react';
import { ArrowLeft, ExternalLink, Package, MessageCircle } from 'lucide-react';

/**
 * /vendor now points at the standalone vendor portal (its own Vercel
 * project — Root Directory `vendor-portal`). The embedded copy of the portal
 * under frontend/src/vendors was removed: two diverging copies of the same
 * board was a standing bug source.
 *
 * VITE_PORTAL_URL (storefront Vercel env) → e.g. https://vendor.electrotdy.com
 * dev → local portal on :4001
 * unset in prod → no auto-redirect, links only (avoids a redirect loop).
 */
const PORTAL_URL =
  import.meta.env.VITE_PORTAL_URL || (import.meta.env.DEV ? 'http://localhost:4001' : '');

export default function VendorPortalRedirect({ onBackToCatalog }) {
  useEffect(() => {
    if (!PORTAL_URL) return undefined;
    const t = setTimeout(() => {
      window.location.href = PORTAL_URL;
    }, 1400);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="store-container">
      <div className="mo-empty-card" style={{ textAlign: 'center' }}>
        <Package size={28} style={{ color: '#7c3aed' }} />
        <h2>Vendor Portal</h2>
        <p style={{ maxWidth: 460, margin: '0 auto' }}>
          The vendor board now lives on its own domain so it loads faster and can be shared
          directly with suppliers.
          {PORTAL_URL ? ' Taking you there…' : ' Set VITE_PORTAL_URL to enable the redirect.'}
        </p>
        <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'center', flexWrap: 'wrap' }}>
          {PORTAL_URL && (
            <a className="mo-primary-btn" href={PORTAL_URL} style={{ textDecoration: 'none' }}>
              <ExternalLink size={15} /> Open Vendor Portal
            </a>
          )}
          <button type="button" className="mo-secondary-btn" onClick={onBackToCatalog}>
            <ArrowLeft size={15} /> Back to Storefront
          </button>
        </div>
        <p style={{ marginTop: '1rem', fontSize: '0.78rem', color: '#6b7280' }}>
          <MessageCircle size={12} style={{ verticalAlign: -2 }} /> Customer order chats are in
          My Orders — vendor chats are inside the portal.
        </p>
      </div>
    </div>
  );
}
