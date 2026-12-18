import { defineConfig, searchForWorkspaceRoot } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { privacyRedact } from 'privacy-redact/vite';

export default defineConfig({
  plugins: [react(), tailwindcss(), privacyRedact({ languages: ['fas'] })],
  server: {
    port: 5173,
    host: true,
    fs: {
      allow: [searchForWorkspaceRoot(process.cwd())],
    },
  },
});
