import { createRoot } from 'react-dom/client';
import VendorDashboard from './VendorDashboard.jsx';
import './index.css';
import './styles/tokens.css';
import './styles/surfaces.css';
import './styles/coordinator.css';
import './styles/portal.css';

const container = document.getElementById('root');
const root = createRoot(container);

/**
 * Back-to-Store target:
 *   VITE_STORE_URL (vendor-portal/.env.production → storefront origin)
 *   dev → local storefront on :3000
 *   prod fallback → storefront (Vercel env overrides)
 */
const STORE_URL =
  import.meta.env.VITE_STORE_URL ||
  (import.meta.env.DEV ? 'http://localhost:3000' : 'https://electrotdy.vercel.app');

root.render(<VendorDashboard onBackToCatalog={() => { window.location.href = STORE_URL; }} />);
