import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { AiRunner, BuiltPrompt } from '../src/ai/claude.js';
import { createApp, type AppContext } from '../src/app.js';
import { loadConfig, type AppConfig } from '../src/config.js';
import { createContext } from '../src/context.js';
import { hashPassword, randomHex } from '../src/crypto.js';
import { generateTotpSecret, hotp, totpCounter } from '../src/totp.js';

export const PASSWORD = 'ein-sehr-langes-passwort';

export class FakeAi implements AiRunner {
  prompts: BuiltPrompt[] = [];
  isConfigured(): boolean {
    return true;
  }
  /** Tests koennen die Antwort ersetzen, auch abhaengig vom Prompt. */
  reply: string | ((prompt: BuiltPrompt) => string) = 'KI-Antwort';
  run(prompt: BuiltPrompt): Promise<string> {
    this.prompts.push(prompt);
    return Promise.resolve(typeof this.reply === 'function' ? this.reply(prompt) : this.reply);
  }
}

export interface TestApp {
  ctx: AppContext;
  config: AppConfig;
  ai: FakeAi;
  url: string;
  totpSecret: string;
  /** Liefert bei jedem Aufruf einen noch unbenutzten Code. */
  nextCode: () => string;
  request: (path: string, init?: RequestInit & { cookie?: string; json?: unknown }) => Promise<Response>;
  login: () => Promise<string>;
  close: () => Promise<void>;
}

export async function startTestApp(
  env: Record<string, string> = {},
  opts: { driveFetch?: typeof fetch } = {},
): Promise<TestApp> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-studio-test-'));
  const config = loadConfig({
    APP_BASE_URL: 'http://localhost:3090',
    APP_MASTER_KEY: randomHex(32),
    SESSION_SECRET: randomHex(32),
    DATA_DIR: dataDir,
    WEB_DIST: path.join(dataDir, 'kein-frontend'),
    ...env,
  });
  const ai = new FakeAi();
  const ctx = createContext(config, { ai, driveFetch: opts.driveFetch });
  const totpSecret = generateTotpSecret();
  ctx.store.setAuth({
    passwordHash: hashPassword(PASSWORD),
    totpSecretEnc: ctx.store.encryptValue(totpSecret),
    lastTotpCounter: -1,
    sessionEpoch: 1,
  });
  const server = createApp(ctx).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Jeder Code ist nur einmal gueltig: Zaehler in die Zukunft verschieben waere falsch,
  // daher wird der Wiederverwendungsschutz zwischen zwei Logins zurueckgesetzt.
  const nextCode = (): string => {
    ctx.store.updateAuth({ lastTotpCounter: -1 });
    return hotp(totpSecret, totpCounter());
  };

  const request: TestApp['request'] = (p, init = {}) => {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('cookie', init.cookie);
    let body = init.body;
    if (init.json !== undefined) {
      headers.set('content-type', 'application/json');
      body = JSON.stringify(init.json);
    }
    if (init.method && init.method !== 'GET' && !headers.has('x-requested-with')) {
      headers.set('x-requested-with', 'mail-studio');
    }
    return fetch(`${url}${p}`, { ...init, headers, body, redirect: 'manual' });
  };

  const login = async (): Promise<string> => {
    const res = await request('/api/auth/login', { method: 'POST', json: { password: PASSWORD, code: nextCode() } });
    if (res.status !== 200) throw new Error(`Login fehlgeschlagen: ${res.status}`);
    return res.headers.get('set-cookie')!.split(';')[0]!;
  };

  return {
    ctx,
    config,
    ai,
    url,
    totpSecret,
    nextCode,
    request,
    login,
    close: async () => {
      await ctx.imap.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
