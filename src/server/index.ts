import express from 'express';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const clientDirectory = path.resolve(currentDirectory, '../client');
if (existsSync('.env.local')) {
  process.loadEnvFile('.env.local');
}
const hasBuiltClient = existsSync(path.join(clientDirectory, 'index.html'));
const isProduction = process.env.NODE_ENV === 'production';
if (isProduction && !hasBuiltClient) {
  throw new Error('Production client bundle not found. Run npm run build first.');
}
const app = createApp({ requireDatabase: isProduction });

if (isProduction) {
  app.use(express.static(clientDirectory));
  app.get(/.*/, (request, response, next) => {
    if (request.path.startsWith('/api/')) {
      next();
      return;
    }

    response.sendFile(path.join(clientDirectory, 'index.html'), (error) => {
      if (error) {
        next(error);
      }
    });
  });
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({
    configFile: path.resolve(currentDirectory, '../../vite.config.ts'),
    server: { middlewareMode: true },
    appType: 'spa',
  });

  app.use(vite.middlewares);
}

const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, '0.0.0.0', () => {
  console.log(`Mestre de Bolso disponível em http://localhost:${port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
