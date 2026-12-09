import type { NextFunction, Request, Response } from 'express';
import type { AppConfig } from './config.js';
import { hmacSign, safeEqual } from './crypto.js';
import { HttpError } from './errors.js';
import type { Store } from './store.js';

interface SessionPayload {
  exp: number;
  epoch: number;
}

export function createSessionToken(payload: SessionPayload, secretHex: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${hmacSign(body, secretHex)}`;
}

export function verifySessionToken(
  token: string | undefined,
  secretHex: string,
  currentEpoch: number,
  nowMs: number = Date.now(),
): boolean {
  if (!token) return false;
  const [body, sig] = token.split('.');
  if (!body || !sig || !safeEqual(sig, hmacSign(body, secretHex))) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SessionPayload;
    return (
      typeof payload.exp === 'number' &&
      payload.exp > nowMs &&
      payload.epoch === currentEpoch
    );
  } catch {
    return false;
  }
}

export function cookieName(config: AppConfig): string {
  // __Host- erzwingt Secure, Path=/ und kein Domain-Attribut.
  return config.baseUrl.protocol === 'https:' ? '__Host-ms_session' : 'ms_session';
}

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}

export function setSessionCookie(res: Response, config: AppConfig, token: string): void {
  res.cookie(cookieName(config), token, {
    httpOnly: true,
    secure: config.baseUrl.protocol === 'https:',
    sameSite: 'strict',
    path: '/',
    maxAge: config.sessionHours * 3600 * 1000,
  });
}

export function clearSessionCookie(res: Response, config: AppConfig): void {
  res.clearCookie(cookieName(config), {
    httpOnly: true,
    secure: config.baseUrl.protocol === 'https:',
    sameSite: 'strict',
    path: '/',
  });
}

export function isAuthenticated(req: Request, config: AppConfig, store: Store): boolean {
  const auth = store.getAuth();
  if (!auth) return false;
  return verifySessionToken(readCookie(req, cookieName(config)), config.sessionSecret, auth.sessionEpoch);
}

export function requireAuth(config: AppConfig, store: Store) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!isAuthenticated(req, config, store)) {
      next(new HttpError(401, 'Nicht angemeldet'));
      return;
    }
    next();
  };
}

/**
 * CSRF-Schutz fuer schreibende Anfragen: eigener Header (erzwingt bei fremden
 * Seiten einen CORS-Preflight, den wir nie erlauben) plus Origin-Vergleich.
 */
export function requireSameOrigin(config: AppConfig) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const origin = req.headers.origin;
    if (req.headers['x-requested-with'] !== 'mail-studio' || (origin && origin !== config.baseUrl.origin)) {
      next(new HttpError(403, 'Anfrage von fremder Herkunft abgelehnt'));
      return;
    }
    next();
  };
}

/** Einfacher Zaehler pro IP gegen das Durchprobieren von Passwoertern. */
export class LoginLimiter {
  private readonly attempts = new Map<string, { count: number; first: number }>();

  constructor(
    private readonly max = 5,
    private readonly windowMs = 15 * 60 * 1000,
  ) {}

  isBlocked(key: string, nowMs: number = Date.now()): boolean {
    const entry = this.attempts.get(key);
    if (!entry) return false;
    if (nowMs - entry.first > this.windowMs) {
      this.attempts.delete(key);
      return false;
    }
    return entry.count >= this.max;
  }

  fail(key: string, nowMs: number = Date.now()): void {
    const entry = this.attempts.get(key);
    if (!entry || nowMs - entry.first > this.windowMs) {
      this.attempts.set(key, { count: 1, first: nowMs });
    } else {
      entry.count += 1;
    }
  }

  reset(key: string): void {
    this.attempts.delete(key);
  }
}
