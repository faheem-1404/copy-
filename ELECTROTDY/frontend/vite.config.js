import { fileURLToPath, URL } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import blocklistAdmin from './admin-controls/server/vite-plugin-admin.js'
import catalogCompression from './scripts/vite-plugin-catalog-compression.js'
import { deskApiPlugin as deskApi } from './scripts/vite-plugin-desk-api.js'
import { createDevApiProxy } from './scripts/dev-api-proxy.mjs'

// https://vite.dev/config/
export default defineConfig({
  // Catalog compression first: it has to outrank Vite's static middleware, which
  // would otherwise serve public/data/*.json uncompressed.
  plugins: [catalogCompression(), react(), blocklistAdmin(), deskApi()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Shared cross-app modules (order chat). `~app` resolves to THIS app's
      // src so shared code can import its Firebase instance portably.
      '~shared': fileURLToPath(new URL('../shared', import.meta.url)),
      '~app': fileURLToPath(new URL('./src', import.meta.url)),
      // shared/ sits outside this root and has no node_modules of its own —
      // point package imports from shared code at this app's install.
      // String keys prefix-match ('react' covers 'react/jsx-runtime' but not
      // 'react-dom').
      react: fileURLToPath(new URL('./node_modules/react', import.meta.url)),
      'lucide-react': fileURLToPath(new URL('./node_modules/lucide-react', import.meta.url)),
    },
  },
  server: {
    port: 3000,
    // Vite's default host allowlist rejects non-localhost Host headers, which
    // breaks access from another machine on the LAN.
    allowedHosts: true,
    // The admin controls live in ../admin-controls, outside this root. Without
    // this, `vite dev` refuses to serve those modules and the app fails to load.
    fs: { allow: ['..'] },
    proxy: createDevApiProxy(process.env.ELECTRODY_DEV_API_BASE),
  },
  build: {
    rollupOptions: {
      input: {
        // Single-page app. Checkout and the BOM matcher are in-app views, so
        // there is only one HTML shell to build.
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
      },
    },
  },
})
