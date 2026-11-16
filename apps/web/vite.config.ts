import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { config as loadEnv } from 'dotenv';
import { defineConfig } from 'vite';

// Корневой .env читается только для настроек dev-сервера; в клиентский бандл переменные не попадают.
loadEnv({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

const apiTarget = process.env.VITE_API_PROXY_TARGET ?? 'http://localhost:3000';
const usePolling = process.env.VITE_USE_POLLING === 'true';

const proxy = {
  // Same-origin для браузера: cookie сессии первичные, CORS не требуется.
  '/api': { target: apiTarget, changeOrigin: false, xfwd: true },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, 'src') },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    proxy,
    watch: usePolling ? { usePolling: true, interval: 300 } : undefined,
  },
  preview: { host: '0.0.0.0', port: 4173, strictPort: true, proxy },
  build: {
    target: 'es2022',
    sourcemap: 'hidden',
    rolldownOptions: {
      output: {
        // Стабильные vendor-чанки: обновление кода приложения не инвалидирует кэш библиотек.
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](\.pnpm[\\/])?(react|react-dom|scheduler|react-router)[@\\/]/,
            },
            { name: 'vendor-forms', test: /node_modules[\\/].*(zod|react-hook-form|@hookform)/ },
            { name: 'vendor-data', test: /node_modules[\\/].*(@tanstack|axios)/ },
            {
              name: 'vendor-ui',
              test: /node_modules[\\/].*(radix|floating-ui|sonner|lucide-react|cn|class-variance-authority)/,
            },
          ],
        },
      },
    },
  },
});
