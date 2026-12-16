export default async function setup() {
  if (typeof Map.groupBy === 'undefined') {
    Map.groupBy = function <T, K>(iterable: Iterable<T>, fn: (item: T, index: number) => K): Map<K, T[]> {
      const map = new Map<K, T[]>();
      let i = 0;
      for (const item of iterable) {
        const key = fn(item, i++);
        const bucket = map.get(key);
        if (bucket) bucket.push(item);
        else map.set(key, [item]);
      }
      return map;
    };
  }
}
