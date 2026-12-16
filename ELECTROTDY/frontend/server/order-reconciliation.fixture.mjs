// In-memory Firestore document-version precondition fixture. A write compares
// its specified updateTime and commits synchronously if it still matches.
export function versionedStore(orders = new Map()) {
  const entries = new Map();
  let next = 0;
  return {
    orders,
    entries,
    async readOrder(id, collection) {
      const snapshot = orders.get(id);
      return snapshot && (!collection || collection === snapshot.collection) ? structuredClone(snapshot) : null;
    },
    async get(id) { return structuredClone(entries.get(id) ?? null); },
    async compareAndSet(id, expected, entry) {
      if ((entries.get(id)?.updateTime ?? null) !== expected) return false;
      const updateTime = `etag-${++next}`;
      entries.set(id, { ...structuredClone(entry), updateTime });
      return updateTime;
    },
    async list(accountId, projectId) {
      return { items: [...entries.values()].filter((e) => e.accountId === accountId && e.projectId === projectId), nextPageToken: null };
    },
  };
}
