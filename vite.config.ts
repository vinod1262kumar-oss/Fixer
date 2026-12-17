import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type Plugin } from 'vite';

function studioFixApiPlugin(): Plugin {
  return {
    name: 'studiofix-api-plugin',
    async configureServer(server) {
      // Ensure environment variables load before dependent server modules initialize
      const dotenv = await import('dotenv');
      dotenv.config();

      const express = (await import('express')).default;
      const { createApiRouter } = await import('./src/server/apiRouter.ts');
      const { logStructured } = await import('./src/server/logger.ts');
      await import('./src/server/agentWorker.ts');

      const apiApp = express();
      apiApp.disable('x-powered-by');
      apiApp.use(createApiRouter());

      server.middlewares.use((req, res, next) => {
        if (req.url && req.url.startsWith('/api/')) {
          apiApp(req as unknown as import('express').Request, res as unknown as import('express').Response, next);
          return;
        }
        next();
      });

      logStructured('info', 'vite', 'api_router_mounted_in_dev');
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      studioFixApiPlugin(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." still resolve in production builds.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
