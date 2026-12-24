import { fileURLToPath, URL } from 'node:url';

import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Matches the `@/...` imports used throughout src/.
    // react/jsx-runtime is replaced by a thin wrapper that translates texts (src/i18n).
    alias: [
      { find: /^react\/jsx-(dev-)?runtime$/, replacement: fileURLToPath(new URL('./src/i18n/jsx-runtime.ts', import.meta.url)) },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
    ],
  },
  // Browsers we support: Chrome/Edge/Samsung Internet from 2020, Firefox 78+,
  // Safari and iPhone from iOS 14. index.html tells older browsers what to do.
  build: {
    target: ['es2020', 'chrome87', 'edge88', 'firefox78', 'safari14'],
    // bientot.html is the light "coming soon" page (/bientot and /soon).
    rollupOptions: { input: { main: fileURLToPath(new URL('./index.html', import.meta.url)), bientot: fileURLToPath(new URL('./bientot.html', import.meta.url)) } },
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
