import express from 'express';
import helmet from 'helmet';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { ecommerceRouter, interAppVerifyRouter } from './backend/api/ecommerceRoutes.ts';
import { phishingRouter } from './backend/api/phishingRoutes.ts';
import { env } from './backend/config/env.ts';
import { seedEcommerceDatabase } from './backend/database/ecommerceDb.ts';
import { seedPhishingDatabase } from './backend/database/phishingDb.ts';
import { resumeAutomaticTestOrderProgressions } from './backend/api/ecommerceRoutes.ts';

async function startServer() {
  seedEcommerceDatabase();
  seedPhishingDatabase();
  resumeAutomaticTestOrderProgressions();

  const app = express();
  app.set('trust proxy', 1);

  const httpServer = http.createServer(app);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
    })
  );
  app.use(express.json({ limit: '1mb' }));

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      database_adapter: 'persistent_sqlite_isolated',
      smtp_configured: env.smtpConfigured,
    });
  });

  // Mount isolated Application 1 (E-Commerce) API
  app.use('/api/ecommerce', ecommerceRouter);

  // Mount secure inter-application order verification API: POST /api/verify-order
  app.use('/api', interAppVerifyRouter);

  // Mount isolated Application 2 (Phishing Detection) API
  app.use('/api/phishing', phishingRouter);

  // Serve Vite middleware in dev, or built dist/ in production
  if (env.nodeEnv === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: [
          new URL(env.appBaseUrl).hostname,
          'localhost',
          '127.0.0.1',
        ],
        ws: {
          server: httpServer,
        },
        hmr: hmrDisabled ? false : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(env.port, '0.0.0.0', () => {
    console.info(`Effective APP_BASE_URL=${env.appBaseUrl} (source: ${env.appBaseUrlSource})`);
    console.log(`Privacy-Preserving Email Phishing Detection System listening on 0.0.0.0:${env.port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
