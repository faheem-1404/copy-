import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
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
    port: 4001,
    host: true,
    allowedHosts: true,
    // shared/ lives one level up from this root — allow reading it in dev.
    fs: { allow: ['..'] },
  },
})
