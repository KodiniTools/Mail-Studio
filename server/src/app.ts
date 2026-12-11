import fs from 'node:fs';
import express, { type ErrorRequestHandler, type Express } from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { ZodError } from 'zod';
import type { AiRunner } from './ai/claude.js';
import type { AppConfig } from './config.js';
import { HttpError } from './errors.js';
import type { ImapService, MailAuth } from './mail/imap.js';
import type { GoogleDrive } from './drive/googleDrive.js';
import type { MicrosoftOAuth } from './mail/oauthMicrosoft.js';
import { accountRoutes } from './routes/accounts.js';
import { aiRoutes } from './routes/ai.js';
import { driveRoutes } from './routes/drive.js';
import { invoiceRoutes } from './routes/invoices.js';
import { authRoutes } from './routes/auth.js';
import { mailRoutes } from './routes/mail.js';
import { oauthRoutes } from './routes/oauth.js';
import { requireAuth, requireSameOrigin } from './session.js';
import type { Store, StoredAccount } from './store.js';

export interface AppContext {
  config: AppConfig;
  store: Store;
  imap: ImapService;
  msOauth: MicrosoftOAuth;
  ai: AiRunner;
  resolveAuth: (account: StoredAccount) => Promise<MailAuth>;
  drive: GoogleDrive;
}

export function createApp(ctx: AppContext): Express {
  const app = express();
  const { config, store } = ctx;

  app.disable('x-powered-by');
  // Standard: Nginx auf demselben Host (loopback). Fuer Traefik in Docker z. B. TRUST_PROXY=loopback,uniquelocal.
  app.set('trust proxy', config.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          // 'unsafe-inline' nur fuer Styles: Mail-HTML im sandbox-iframe erbt diese Richtlinie.
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:', 'http:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          frameSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '1mb' }));
  app.use('/api', requireSameOrigin(config));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });
  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/oauth', oauthRoutes(ctx));

  const auth = requireAuth(config, store);
  app.use('/api/accounts', auth, accountRoutes(ctx));
  app.use('/api/accounts/:id', auth, mailRoutes(ctx));
  app.use('/api/ai', auth, aiRoutes(ctx));
  app.use('/api/invoices', auth, invoiceRoutes(ctx));
  app.use('/api/drive', auth, driveRoutes(ctx));

  app.use('/api', (_req, _res, next) => {
    next(new HttpError(404, 'Unbekannter API-Pfad.'));
  });

  if (fs.existsSync(config.webDist)) {
    app.use(
      express.static(config.webDist, {
        index: 'index.html',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
          else if (filePath.includes(`${'/'}assets${'/'}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const where = first?.path.length ? `${first.path.join('.')}: ` : '';
      res.status(400).json({ error: `Ungueltige Eingabe (${where}${first?.message ?? 'unbekannt'})` });
      return;
    }
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooBig ? 413 : 400).json({
        error: tooBig ? 'Eine Datei ist groesser als 20 MB.' : `Upload abgelehnt: ${err.message}`,
      });
      return;
    }
    const e = err as { type?: string; status?: number };
    if (e.type === 'entity.too.large') {
      res.status(413).json({ error: 'Anfrage zu gross.' });
      return;
    }
    if (e.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Ungueltiges JSON.' });
      return;
    }
    console.error('[error]', err);
    res.status(500).json({ error: 'Interner Fehler. Details stehen im Server-Log.' });
  };
  app.use(onError);

  return app;
}
