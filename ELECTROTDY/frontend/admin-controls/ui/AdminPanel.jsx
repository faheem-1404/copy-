/**
 * Owner-only catalog cleanup panel.
 *
 * "I want to get rid of this item" was a terminal-only task until now, which
 * meant every removal needed a hand-copied id and a `npm run build`. This does
 * the same job in the browser: hide an item, un-hide it, see what is already
 * hidden and why.
 *
 * It writes to the blocklist through the dev-server endpoint in
 * vite-plugin-blocklist-admin.js. That endpoint is `apply: 'serve'`, so the
 * whole panel is unavailable in a production build - if it is ever opened
 * outside `vite dev` it shows a warning instead of pretending to work.
 *
 * Nothing here deletes catalog data. Hiding is reversible by design, and
 * manage/block.py stays the source of truth for anything scripted.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Search, EyeOff, Eye, RotateCcw, AlertTriangle, Loader2, Upload } from 'lucide-react';
import { useAuth } from '../../src/context/AuthContext';
import {
  loadBlocklist as loadBlocklistFromCloud,
  saveBlocklist as saveBlocklistToCloud,
} from '../../src/utils/catalogControls';
import PriceUplift from './PriceUplift';

const INR = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function AdminPanel({ allProducts, onCatalogChanged, showToast }) {
  const { user } = useAuth();
  const [blocklist, setBlocklist] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [tab, setTab] = useState('hide');
  const [query, setQuery] = useState('');

  // Reads and writes go to Firestore, not a local file. The dev-server endpoint
  // only ever existed on the owner's laptop, so on the deployed site the panel
  // had nothing to talk to. Firestore is shared, and its security rules are
  // what restrict writes to allowlisted accounts.
  const loadBlocklist = useCallback(async () => {
    try {
      if (!user) throw new Error('sign in with an authorised account first');
      const data = await loadBlocklistFromCloud();
      setBlocklist({ items: data.items });
      setError(null);
    } catch (err) {
      setError(err.message);
      setBlocklist(null);
    }
  }, [user]);

  useEffect(() => {
    loadBlocklist();
  }, [loadBlocklist, user]);

  const hiddenIds = useMemo(
    () => new Set((blocklist?.items || []).map((i) => i.id)),
    [blocklist]
  );
  const reasonById = useMemo(() => {
    const map = new Map();
    (blocklist?.items || []).forEach((i) => map.set(i.id, i));
    return map;
  }, [blocklist]);

  // Names for hidden ids. The panel only ever receives the *visible* catalog,
  // so hidden products have to be resolved from ids alone.
  const [hiddenNames, setHiddenNames] = useState({});
  useEffect(() => {
    if (!blocklist) return;
    const missing = blocklist.items.filter((i) => !hiddenNames[i.id]).map((i) => i.id);
    if (!missing.length) return;
    // Pull the full merged catalog to label the hidden ones.
    fetch('/data/unified_catalog_merged.json')
      .then((r) => (r.ok ? r.json() : []))
      .then((all) => {
        const byId = new Map(all.map((p) => [p.id, p]));
        setHiddenNames((prev) => {
          const next = { ...prev };
          missing.forEach((id) => {
            const p = byId.get(id);
            if (p) next[id] = p;
          });
          return next;
        });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocklist]);

  const mutate = useCallback(
    async (id, action, product) => {
      if (!user) {
        showToast('Sign in with an authorised account first', '⚠️');
        return;
      }
      setBusyId(id);
      try {
        // Read-modify-write the whole list. Firestore has no atomic "append to
        // array" here, and the list is small enough that a single document is
        // the simplest thing that cannot half-apply a change.
        const current = await loadBlocklistFromCloud();
        const items = [...current.items];
        const at = items.findIndex((i) => i.id === id);

        if (action === 'add') {
          if (at !== -1) {
            showToast('Already hidden', 'ℹ');
            return;
          }
          items.push({
            id,
            reason: `hidden by owner${product ? `: ${product.name}` : ''}`,
            date: new Date().toISOString().slice(0, 10),
            auto: false,
          });
        } else {
          if (at === -1) {
            showToast('Was not hidden', 'ℹ');
            return;
          }
          items.splice(at, 1);
        }

        await saveBlocklistToCloud(items);

        if (action === 'remove') {
          // Bring the product back without waiting for a reload.
          setHiddenNames((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        }
        await loadBlocklist();
        onCatalogChanged();
        showToast(
          action === 'add'
            ? `Hidden: ${product?.name || id}`
            : `Restored: ${product?.name || id}`,
          '✓'
        );
      } catch (err) {
        showToast(`Failed: ${err.message}`, '⚠️');
      } finally {
        setBusyId(null);
      }
    },
    [loadBlocklist, onCatalogChanged, showToast, user]
  );

  // "Visible" is the default tab: the act of removing things starts from what
  // is currently on sale.
  const visibleResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    const pool = allProducts || [];
    if (!q) return pool.slice(0, 60);
    return pool
      .filter(
        (p) =>
          p.name?.toLowerCase().includes(q) ||
          p.id?.toLowerCase().includes(q) ||
          p.category?.toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [allProducts, query]);

  const hiddenList = useMemo(() => {
    const items = blocklist?.items || [];
    const q = query.trim().toLowerCase();
    return items
      .map((i) => ({ ...i, product: hiddenNames[i.id] }))
      .filter((i) => {
        if (!q) return true;
        const name = i.product?.name || '';
        return i.id.toLowerCase().includes(q) || name.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        // Owner decisions first: those are the ones worth reviewing, and the
        // 206 automatic duplicate hides are already settled.
        if (a.auto !== b.auto) return a.auto ? 1 : -1;
        return (a.product?.name || a.id).localeCompare(b.product?.name || b.id);
      });
  }, [blocklist, hiddenNames, query]);

  if (error) {
    const signedOut = !user;
    return (
      <div className="admin-wrap">
        <div className="admin-card">
          <AlertTriangle size={22} className="admin-icon-warn" />
          {signedOut ? (
            <>
              <h2>Sign in to continue</h2>
              <p>
                The cleanup panel is owner-only. Sign in with one of the accounts
                listed in the allowlist.
              </p>
              <p className="admin-muted">
                Allowlist: <code>admin-controls/data/admin_emails.json</code>
                and <code>firestore.rules</code>. If your address is missing, add
                it to both — they are the same list, kept in step.
              </p>
            </>
          ) : (
            <>
              <h2>Access denied</h2>
              <p>{error}</p>
              <p className="admin-muted">
                This account is not allowlisted for catalog edits. Add its
                address to <code>admin-controls/data/admin_emails.json</code>{' '}
                <em>and</em> the <code>isCatalogAdmin()</code> list in{' '}
                <code>firestore.rules</code>, then deploy the rules.
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  if (!blocklist) {
    return (
      <div className="admin-wrap">
        <div className="admin-card admin-loading">
          <Loader2 size={20} className="admin-spin" />
          <span>Loading hidden items…</span>
        </div>
      </div>
    );
  }

  const autoCount = blocklist.items.filter((i) => i.auto).length;
  const manualCount = blocklist.items.length - autoCount;

  return (
    <div className="admin-wrap">
      <header className="admin-head">
        <div>
          <h2>Catalog cleanup</h2>
          <p className="admin-muted">
            {blocklist.items.length} hidden · {autoCount} automatic duplicates ·{' '}
            {manualCount} by you
          </p>
        </div>
        <button
          type="button"
          className="admin-reset"
          onClick={() => setQuery('')}
          disabled={!query}
        >
          <RotateCcw size={14} />
          Clear search
        </button>
      </header>

      <div className="admin-tabs">
        <button
          type="button"
          className={tab === 'hide' ? 'active' : ''}
          onClick={() => setTab('hide')}
        >
          <EyeOff size={14} />
          Hide an item
          <span className="admin-tab-count">{(allProducts || []).length}</span>
        </button>
        <button
          type="button"
          className={tab === 'restore' ? 'active' : ''}
          onClick={() => setTab('restore')}
        >
          <Eye size={14} />
          Hidden items
          <span className="admin-tab-count">{blocklist.items.length}</span>
        </button>
        <button
          type="button"
          className={tab === 'uplift' ? 'active' : ''}
          onClick={() => setTab('uplift')}
        >
          <Upload size={14} />
          Price uplift
        </button>
      </div>

      {tab !== 'uplift' && (
      <div className="admin-search">
        <Search size={16} />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={
            tab === 'hide'
              ? 'Search visible items by name, id or category…'
              : 'Search hidden items…'
          }
        />
      </div>
      )}

      {tab === 'uplift' ? (
        <PriceUplift showToast={showToast} />
      ) : tab === 'hide' ? (
        <div className="admin-list">
          {visibleResults.length === 0 ? (
            <p className="admin-muted admin-empty">Nothing matches “{query}”.</p>
          ) : (
            visibleResults.map((p) => (
              <div className="admin-row" key={p.id}>
                <div className="admin-row-main">
                  <div className="admin-row-name">{p.name}</div>
                  <div className="admin-row-meta">
                    <span className="admin-sku">{p.id}</span>
                    <span className="admin-cat">{p.category}</span>
                    <span className="admin-price">{INR(p.price)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="admin-hide-btn"
                  onClick={() => mutate(p.id, 'add', p)}
                  disabled={busyId === p.id || hiddenIds.has(p.id)}
                  title={
                    hiddenIds.has(p.id)
                      ? 'Already hidden — see the Hidden items tab'
                      : 'Hide this item from the storefront'
                  }
                >
                  {busyId === p.id ? <Loader2 size={14} className="admin-spin" /> : <EyeOff size={14} />}
                  {hiddenIds.has(p.id) ? 'Hidden' : 'Hide'}
                </button>
              </div>
            ))
          )}
          {!query && visibleResults.length === 60 && (
            <p className="admin-muted admin-empty">
              Showing the first 60. Search to narrow down.
            </p>
          )}
        </div>
      ) : (
        <div className="admin-list">
          {hiddenList.length === 0 ? (
            <p className="admin-muted admin-empty">Nothing hidden matches.</p>
          ) : (
            hiddenList.map((item) => (
              <div className="admin-row" key={item.id}>
                <div className="admin-row-main">
                  <div className="admin-row-name">
                    {item.product?.name || '(name unavailable)'}
                  </div>
                  <div className="admin-row-meta">
                    <span className="admin-sku">{item.id}</span>
                    {item.product && (
                      <span className="admin-price">{INR(item.product.price)}</span>
                    )}
                    <span className={item.auto ? 'admin-tag-auto' : 'admin-tag-manual'}>
                      {item.auto ? 'auto' : 'by you'}
                    </span>
                  </div>
                  {item.reason && (
                    <div className="admin-row-reason">{item.reason}</div>
                  )}
                </div>
                <button
                  type="button"
                  className="admin-restore-btn"
                  onClick={() => mutate(item.id, 'remove', item.product)}
                  disabled={busyId === item.id}
                  title="Put this item back on the storefront"
                >
                  {busyId === item.id ? (
                    <Loader2 size={14} className="admin-spin" />
                  ) : (
                    <Eye size={14} />
                  )}
                  Restore
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}