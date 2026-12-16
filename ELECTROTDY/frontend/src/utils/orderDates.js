/**
 * Shared date parsing, filtering, and day-grouping helpers for Desk & Coordinator Hub.
 */

/**
 * Convert Date, Firestore Timestamp, seconds map, ISO string, or epoch ms into a Date.
 * @param {unknown} value
 * @returns {Date|null}
 */
export function toOrderDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value : null;
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  if (typeof value.toDate === 'function') {
    const d = value.toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d : null;
  }
  const secs = value.seconds ?? value._seconds;
  if (typeof secs === 'number') {
    const d = new Date(secs * 1000);
    return Number.isFinite(d.getTime()) ? d : null;
  }
  const d = new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

/**
 * Return local calendar key YYYY-MM-DD for a date value, or 'unknown'.
 * @param {unknown} value
 * @returns {string}
 */
export function toLocalDateKey(value) {
  const d = toOrderDate(value);
  if (!d) return 'unknown';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Format YYYY-MM-DD key into a friendly heading ("Today · 01 Dec 2026", etc.).
 * @param {string} dateKey
 * @returns {string}
 */
export function formatDateGroupLabel(dateKey) {
  if (!dateKey || dateKey === 'unknown') return 'Date Unavailable';
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const target = new Date(y, m - 1, d);
  const formatted = target.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayKey = toLocalDateKey(yesterday);
  if (dateKey === todayKey) return `Today · ${formatted}`;
  if (dateKey === yesterdayKey) return `Yesterday · ${formatted}`;
  return formatted;
}

/**
 * Check whether an order timestamp satisfies the selected date filter.
 * @param {unknown} value
 * @param {string} dateFilter - ALL | TODAY | YESTERDAY | WEEK | MONTH | CUSTOM | RANGE
 * @param {string} [customDate] - YYYY-MM-DD when dateFilter === 'CUSTOM'
 * @param {{ from?: string, to?: string }|null} [range] - YYYY-MM-DD bounds when dateFilter === 'RANGE'
 * @returns {boolean}
 */
export function matchesDateFilter(value, dateFilter, customDate = '', range = null) {
  if (!dateFilter || dateFilter === 'ALL') return true;
  const d = toOrderDate(value);
  if (!d) return false;

  const now = new Date();
  const key = toLocalDateKey(d);
  if (dateFilter === 'TODAY') return key === toLocalDateKey(now);
  if (dateFilter === 'YESTERDAY') {
    const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    return key === toLocalDateKey(y);
  }
  if (dateFilter === 'CUSTOM') {
    return customDate ? key === customDate : true;
  }
  if (dateFilter === 'RANGE') {
    const rawFrom = (range?.from || '').trim();
    const rawTo = (range?.to || '').trim();
    if (!rawFrom && !rawTo) return true;
    const [start, end] = rawFrom && rawTo && rawFrom > rawTo ? [rawTo, rawFrom] : [rawFrom, rawTo];
    if (start && key < start) return false;
    if (end && key > end) return false;
    return true;
  }
  const diffHours = (now.getTime() - d.getTime()) / (1000 * 3600);
  if (dateFilter === 'WEEK') return diffHours >= 0 && diffHours <= 168;
  if (dateFilter === 'MONTH') return diffHours >= 0 && diffHours <= 720;
  return true;
}

/**
 * Format a compact human-readable label for the active date filter / range.
 * @param {string} dateFilter
 * @param {string} [customDate]
 * @param {string} [dateFrom]
 * @param {string} [dateTo]
 * @returns {string}
 */
export function formatDateFilterLabel(dateFilter, customDate = '', dateFrom = '', dateTo = '') {
  const fmt = (key) => {
    if (!key) return '...';
    const [y, m, d] = key.split('-').map(Number);
    if (!y || !m || !d) return key;
    return new Date(y, m - 1, d).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };
  if (dateFilter === 'TODAY') return 'Today';
  if (dateFilter === 'YESTERDAY') return 'Yesterday';
  if (dateFilter === 'WEEK') return 'Past 7 Days';
  if (dateFilter === 'MONTH') return 'Past 30 Days';
  if (dateFilter === 'CUSTOM') return customDate ? fmt(customDate) : 'Specific Date';
  if (dateFilter === 'RANGE') {
    const [start, end] =
      dateFrom && dateTo && dateFrom > dateTo ? [dateTo, dateFrom] : [dateFrom, dateTo];
    if (!start && !end) return 'Custom Range';
    return `${fmt(start)} → ${fmt(end)}`;
  }
  return 'All Dates';
}

/**
 * Group an ordered list of orders by local calendar day, preserving order.
 * @template T
 * @param {T[]} orders
 * @param {(ord: T) => unknown} getDateValue
 * @returns {Array<{ key: string, label: string, orders: T[], total: number }>}
 */
export function groupOrdersByDate(orders, getDateValue) {
  const map = new Map();
  for (const ord of orders) {
    const key = toLocalDateKey(getDateValue(ord));
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        key,
        label: formatDateGroupLabel(key),
        orders: [],
        total: 0,
      };
      map.set(key, bucket);
    }
    bucket.orders.push(ord);
    if (ord.status !== 'cancelled') {
      bucket.total += Number(ord.grandTotal) || 0;
    }
  }
  return Array.from(map.values());
}
