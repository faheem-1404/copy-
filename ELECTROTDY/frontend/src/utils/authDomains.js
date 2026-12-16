/**
 * Google Sign-In on Firebase only works from a domain listed in
 * Firebase Console -> Authentication -> Settings -> Authorized domains.
 * Anywhere else the SDK throws `auth/unauthorized-domain` and the popup dies.
 *
 * The project's authorized-domain list is readable with the public Web API key
 * from the Identity Toolkit, so we can check *before* opening a popup that is
 * guaranteed to fail, and point the user at the exact hostname to add.
 *
 * This never blocks sign-in: on any network/parse failure we fail open and let
 * the Firebase SDK be the source of truth.
 */

const PROJECT_NUMBER = '485383987819';
const API_KEY = 'AIzaSyD-RRccBcfu5RCMh_x8b95QlKQDFywwXMU';
const CONFIG_URL =
  `https://www.googleapis.com/identitytoolkit/v3/relyingparty/getProjectConfig?key=${API_KEY}`;

// Firebase authorizes exactly one non-hosted domain out of the box: `localhost`.
// Note 127.0.0.1 / [::1] are deliberately NOT treated as authorized — Firebase does
// not whitelist them by default, so assuming otherwise would advertise a Google
// button that is guaranteed to fail.
const IMPLICITLY_AUTHORIZED = new Set(['localhost']);

let cachedDomains = null;
let cachedPromise = null;

function isSameOrSubdomain(hostname, domain) {
  const host = hostname.toLowerCase();
  const target = domain.toLowerCase();
  return host === target || host.endsWith(`.${target}`);
}

/**
 * `location.hostname` already omits the port, but callers may pass `location.host`
 * or a `host:port` string, so the port is stripped defensively.
 */
function stripPort(hostname) {
  const withoutBrackets = String(hostname).replace(/^\[|\]$/g, '');
  const idx = withoutBrackets.lastIndexOf(':');
  // Only strip when the tail is numeric (do not mangle IPv6 literals).
  return idx > -1 && /^\d+$/.test(withoutBrackets.slice(idx + 1))
    ? withoutBrackets.slice(0, idx)
    : withoutBrackets;
}

export function isDomainAuthorized(hostname, domains) {
  if (!hostname) return false;
  const host = stripPort(hostname).toLowerCase();
  if (IMPLICITLY_AUTHORIZED.has(host)) return true;
  return domains.some((domain) => isSameOrSubdomain(host, domain));
}

/**
 * Resolves to `{ hostname, authorized, domains }`.
 * `authorized` is true when we could not prove otherwise (fail open).
 */
export async function checkGoogleSignInAvailability() {
  const hostname = window.location.hostname;

  if (!cachedPromise) {
    cachedPromise = fetch(CONFIG_URL)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((config) => {
        cachedDomains = Array.isArray(config?.authorizedDomains) ? config.authorizedDomains : [];
        return cachedDomains;
      })
      .catch((err) => {
        console.warn('Could not read Firebase authorized domains; assuming sign-in is allowed.', err);
        cachedDomains = [];
        return null;
      });
  }

  const domains = await cachedPromise;
  if (domains === null) {
    return { hostname, authorized: true, domains: [], known: false };
  }

  return {
    hostname,
    authorized: isDomainAuthorized(hostname, domains),
    domains,
    known: true,
  };
}

/** Clears the memoized list. Used by tests and after a successful sign-in. */
export function resetAuthorizedDomainsCache() {
  cachedDomains = null;
  cachedPromise = null;
}

export const FIREBASE_PROJECT_ID = 'zyphravision---1';
export const FIREBASE_PROJECT_NUMBER = PROJECT_NUMBER;