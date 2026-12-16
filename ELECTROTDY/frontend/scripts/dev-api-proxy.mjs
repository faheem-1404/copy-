// Opt-in only: starting the local dev server must never contact a live API
// merely because a development proxy was omitted from configuration.
export function createDevApiProxy(base) {
  const target = String(base || '').trim();
  if (!target) return {};
  let url;
  try {
    url = new URL(target);
  } catch {
    throw new Error('ELECTRODY_DEV_API_BASE must be an explicit API origin.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('ELECTRODY_DEV_API_BASE must use HTTPS (or loopback HTTP), with no credentials, path, query, or fragment.');
  }
  return {
    '/api/call-owner': { target: url.origin, changeOrigin: true, secure: true },
  };
}
