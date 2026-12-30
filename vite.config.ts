import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// GitHub Pages serves this project from /MixPreparation/.
// Local development and Electron keep the root path.
export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/MixPreparation/' : '/',
  plugins: [react()],
  server: { host: '127.0.0.1' }
});
