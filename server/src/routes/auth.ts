import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { verifyPassword } from '../crypto.js';
import { HttpError } from '../errors.js';
import {
  clearSessionCookie,
  createSessionToken,
  isAuthenticated,
  LoginLimiter,
  setSessionCookie,
} from '../session.js';
import { verifyTotp } from '../totp.js';

const loginSchema = z.object({
  password: z.string().min(1).max(500),
  code: z.string().min(6).max(10),
});

export function authRoutes(ctx: AppContext): Router {
  const router = Router();
  const limiter = new LoginLimiter();
  const { config, store } = ctx;

  router.get('/me', (req, res) => {
    res.json({
      authenticated: isAuthenticated(req, config, store),
      setupDone: store.getAuth() !== null,
      features: { ai: ctx.ai.isConfigured(), microsoft: ctx.msOauth.isConfigured() },
    });
  });

  router.post('/login', (req, res) => {
    const ip = req.ip ?? 'unknown';
    if (limiter.isBlocked(ip)) {
      throw new HttpError(429, 'Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.');
    }
    const body = loginSchema.parse(req.body);
    const auth = store.getAuth();
    if (!auth) throw new HttpError(503, 'Login ist noch nicht eingerichtet. Auf dem Server "npm run setup" ausfuehren.');

    // Beide Faktoren immer pruefen, damit die Antwort nicht verraet, welcher falsch war.
    const passwordOk = verifyPassword(body.password, auth.passwordHash);
    const counter = verifyTotp(
      store.decryptValue(auth.totpSecretEnc),
      body.code,
      Date.now(),
      auth.lastTotpCounter,
    );
    if (!passwordOk || counter === null) {
      limiter.fail(ip);
      throw new HttpError(401, 'Passwort oder Code falsch.');
    }
    limiter.reset(ip);
    store.updateAuth({ lastTotpCounter: counter });
    const token = createSessionToken(
      { exp: Date.now() + config.sessionHours * 3600 * 1000, epoch: auth.sessionEpoch },
      config.sessionSecret,
    );
    setSessionCookie(res, config, token);
    res.json({ ok: true });
  });

  router.post('/logout', (req, res) => {
    const auth = store.getAuth();
    if (auth && isAuthenticated(req, config, store)) {
      store.updateAuth({ sessionEpoch: auth.sessionEpoch + 1 });
    }
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  return router;
}
