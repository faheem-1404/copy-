/** Public Firebase web-app configuration only. Never pass admin credentials here.
 * Requiring an explicit target prevents a new build from silently using an
 * existing project's database. This validates presence, not staging isolation.
 */
export function getFirebaseWebConfig(env) {
  const fields = {
    apiKey: 'VITE_FIREBASE_API_KEY',
    authDomain: 'VITE_FIREBASE_AUTH_DOMAIN',
    projectId: 'VITE_FIREBASE_PROJECT_ID',
    storageBucket: 'VITE_FIREBASE_STORAGE_BUCKET',
    messagingSenderId: 'VITE_FIREBASE_MESSAGING_SENDER_ID',
    appId: 'VITE_FIREBASE_APP_ID',
  };
  const config = {};
  const missing = [];
  for (const [field, variable] of Object.entries(fields)) {
    const value = typeof env?.[variable] === 'string' ? env[variable].trim() : '';
    if (!value) missing.push(variable);
    else config[field] = value;
  }
  if (missing.length) throw new Error(`Firebase web configuration is missing: ${missing.join(', ')}. Configure the intended deployment before starting the app.`);
  if (typeof env.VITE_FIREBASE_MEASUREMENT_ID === 'string' && env.VITE_FIREBASE_MEASUREMENT_ID.trim()) {
    config.measurementId = env.VITE_FIREBASE_MEASUREMENT_ID.trim();
  }
  return config;
}
