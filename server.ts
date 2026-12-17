import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isProd = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);

// Dynamically load application modules AFTER dotenv populates process.env
const { createApiRouter } = await import('./src/server/apiRouter.ts');
const { closeSharedBrowser } = await import('./src/server/browserInspector.ts');
const { logStructured } = await import('./src/server/logger.ts');
await import('./src/server/agentWorker.ts');

const app = express();
app.disable('x-powered-by');
app.use(createApiRouter());

if (isProd) {
  const distDir = path.resolve(__dirname, 'dist');
  app.use(express.static(distDir));
  app.get('*', (_req, res) => {
    res.sendFile(path.resolve(distDir, 'index.html'));
  });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== 'true' },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

const server = app.listen(PORT, '0.0.0.0', () => {
  logStructured('info', 'server', 'listening', {
    port: PORT,
    mode: isProd ? 'production' : 'development',
  });
});

async function shutdown(signal: string): Promise<void> {
  logStructured('info', 'server', 'shutdown_initiated', { signal });
  await closeSharedBrowser();
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});
process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
