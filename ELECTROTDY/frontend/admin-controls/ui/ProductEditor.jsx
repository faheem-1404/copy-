import { useEffect, useMemo, useState } from 'react';
import { Pencil, Save, X, RotateCcw, Loader2, AlertTriangle } from 'lucide-react';
import { useAuth } from '../../src/context/AuthContext';
import {
  loadOverrides as loadOverridesFromCloud,
  saveOverrides as saveOverridesToCloud,
} from '../../src/utils/catalogControls';

/**
 * Owner-only editor for a single product.
 *
 * Reached from the Edit button in the product popup. Saves a sparse patch into
 * product_overrides.json rather than rewriting the catalog, so an edit survives
 * a rebuild and can be undone with Reset.
 *
 * Every write goes to Firestore, whose security rules restrict writes to the
 * allowlisted accounts (see firestore.rules, isCatalogAdmin).
 * token and checks it against admin_emails.json. Hiding this component when the
 * viewer is not an admin is a convenience; the server is the boundary.
 */

const FIELDS = [
  { key: 'name', label: 'Headline / title', type: 'text' },
  { key: 'price', label: 'Price (₹)', type: 'number' },
  { key: 'image', label: 'Image link', type: 'url' },
  { key: 'category', label: 'Category', type: 'text' },
  { key: 'description', label: 'Description', type: 'textarea' },
];

export default function ProductEditor({ product, onClose, onSaved, showToast }) {
  const { user } = useAuth();
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!product) return;
    setValues({
      name: product.name ?? '',
      price: product.price ?? '',
      image: product.image ?? '',
      category: product.category ?? '',
      description: product.description ?? '',
    });
    setTouched(false);
    setError(null);
  }, [product]);

  const overridden = useMemo(() => product?._overridden || [], [product]);

  const setField = (key, value) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setTouched(true);
  };

  const requireSignIn = () => {
    if (!user) throw new Error('sign in with an authorised account first');
  };

  const handleSave = async () => {
    if (!product) return;
    requireSignIn();
    setBusy(true);
    setError(null);
    try {
      const body = { id: product.id };
      // Only send fields that actually changed, so the patch stays sparse and
      // a later "Reset" is never blocked by an unrelated blank description.
      for (const f of FIELDS) {
        const next = String(values[f.key] ?? '').trim();
        const current =
          f.key === 'price'
            ? String(Number(product.price ?? 0))
            : String(product[f.key] ?? '').trim();
        if (next !== current) body[f.key] = f.key === 'price' ? Number(next) : next;
      }
      if (!('name' in body) && !('price' in body) && !('image' in body) &&
          !('category' in body) && !('description' in body)) {
        setError('Nothing changed.');
        setBusy(false);
        return;
      }

      const current = await loadOverridesFromCloud();
      await saveOverridesToCloud({
        products: { ...current.products, [product.id]: { ...current.products[product.id], ...body } },
        additions: current.additions,
      });

      showToast('Product updated', '✓');
      // Close first, then refresh. In this order the refresh started while the
      // drawer was still mounted over the old value, so the newly loaded price
      // was replaced a frame later by the stale one still on screen - the save
      // looked like it had done nothing.
      onClose?.();
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    if (!product) return;
    requireSignIn();
    setBusy(true);
    setError(null);
    try {
      const current = await loadOverridesFromCloud();
      // An override may be a sparse edit to a catalog product OR a whole
      // product the owner added. Only the former can be "reverted" - dropping
      // an addition removes the product, which is a different action.
      const wasAdded = Boolean(current.additions[product.id]);
      if (wasAdded) {
        const additions = { ...current.additions };
        delete additions[product.id];
        await saveOverridesToCloud({ products: current.products, additions });
      } else if (current.products[product.id]) {
        const products = { ...current.products };
        delete products[product.id];
        await saveOverridesToCloud({ products, additions: current.additions });
      }
      showToast(wasAdded ? 'Product removed' : 'Reverted to catalog value', '✓');
      onClose?.();
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const toggleStock = async () => {
    requireSignIn();
    const next = !product.inStock;
    setValues((v) => ({ ...v }));
    setBusy(true);
    setError(null);
    try {
      const current = await loadOverridesFromCloud();
      await saveOverridesToCloud({
        products: {
          ...current.products,
          [product.id]: { ...current.products[product.id], inStock: next },
        },
        additions: current.additions,
      });
      showToast(next ? 'Marked in stock' : 'Marked out of stock', '✓');
      onClose?.();
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (!product) return null;

  return (
    <div className="pedit-backdrop" onClick={onClose}>
      <div className="pedit-panel" onClick={(e) => e.stopPropagation()}>
        <header className="pedit-head">
          <div>
            <h3>Edit product</h3>
            <p className="pedit-sub">{product.id}</p>
          </div>
          <button type="button" className="pedit-x" onClick={onClose} title="Close">
            <X size={16} />
          </button>
        </header>

        {overridden.length > 0 && (
          <div className="pedit-override-note">
            <Pencil size={12} />
            Edited fields: {overridden.join(', ')}
          </div>
        )}

        <div className="pedit-grid">
          <label className="pedit-field">
            <span>Headline / title</span>
            <input
              type="text"
              value={values.name ?? ''}
              onChange={(e) => setField('name', e.target.value)}
            />
          </label>

          <label className="pedit-field">
            <span>Price (₹)</span>
            <input
              type="number"
              min="0"
              step="0.01"
              value={values.price ?? ''}
              onChange={(e) => setField('price', e.target.value)}
            />
          </label>

          <label className="pedit-field pedit-wide">
            <span>Image link</span>
            <input
              type="url"
              placeholder="https://…"
              value={values.image ?? ''}
              onChange={(e) => setField('image', e.target.value)}
            />
            {product.image && (
              <span className="pedit-hint">
                Clear this and save to remove the image and show the placeholder.
              </span>
            )}
          </label>

          <label className="pedit-field">
            <span>Category</span>
            <input
              type="text"
              value={values.category ?? ''}
              onChange={(e) => setField('category', e.target.value)}
              list="pedit-category-options"
            />
            <datalist id="pedit-category-options">
              {[
                'Electronic Components & Modules', 'Sensors & Transducers',
                'Development Boards & Microcontrollers', 'Motors, Drivers & Robotics',
                'Power Supplies & Batteries', 'Audio & Sound',
                'Prototyping, Tools & Hardware', 'Wireless & Communication',
                'Displays & Indicators', 'Kits & Combos', 'Relays & Switching',
                'Drone Components',
              ].map((c) => <option key={c} value={c} />)}
            </datalist>
          </label>

          <label className="pedit-field pedit-wide">
            <span>Description</span>
            <textarea
              rows={3}
              value={values.description ?? ''}
              onChange={(e) => setField('description', e.target.value)}
            />
          </label>
        </div>

        {error && (
          <div className="pedit-error">
            <AlertTriangle size={13} />
            {error}
          </div>
        )}

        <footer className="pedit-foot">
          <button
            type="button"
            className="pedit-btn pedit-stock"
            onClick={toggleStock}
            disabled={busy}
          >
            {product.inStock ? 'Mark out of stock' : 'Mark in stock'}
          </button>
          <div className="pedit-foot-right">
            {overridden.length > 0 && (
              <button
                type="button"
                className="pedit-btn pedit-reset"
                onClick={handleReset}
                disabled={busy}
                title="Discard your edits and restore the catalog's own values"
              >
                <RotateCcw size={13} />
                Reset
              </button>
            )}
            <button
              type="button"
              className="pedit-btn pedit-save"
              onClick={handleSave}
              disabled={busy || !touched}
            >
              {busy ? <Loader2 size={14} className="admin-spin" /> : <Save size={14} />}
              Save changes
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}