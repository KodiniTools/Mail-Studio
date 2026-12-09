import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import { randomHex } from '../src/crypto.js';
import { MicrosoftOAuth } from '../src/mail/oauthMicrosoft.js';
import { Store, type StoredAccount } from '../src/store.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function setup(fetchImpl: typeof fetch) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mail-studio-oauth-'));
  dirs.push(dataDir);
  const config = loadConfig({
    APP_BASE_URL: 'https://mail.example.ch',
    APP_MASTER_KEY: randomHex(32),
    SESSION_SECRET: randomHex(32),
    DATA_DIR: dataDir,
    MS_CLIENT_ID: 'id',
    MS_CLIENT_SECRET: 'secret',
  });
  const store = new Store(config.dataDir, config.masterKey);
  const account: StoredAccount = {
    id: 'ms-1',
    label: 'Outlook',
    email: 'x@outlook.com',
    fromName: '',
    signature: '',
    provider: 'microsoft',
    user: 'x@outlook.com',
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    secretEnc: store.encryptSecret({ type: 'oauth', refreshToken: 'rt-0' }),
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  store.saveAccount(account);
  return { oauth: new MicrosoftOAuth(config, store, fetchImpl), store, account };
}

describe('MicrosoftOAuth: Token-Erneuerung', () => {
  it('parallele Anfragen loesen nur eine Erneuerung aus und sichern das rotierte Token', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 5));
      return new Response(
        JSON.stringify({ access_token: `at-${calls}`, refresh_token: `rt-${calls}`, expires_in: 3600 }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    });
    const { oauth, store, account } = setup(fetchImpl);

    const tokens = await Promise.all([oauth.accessTokenFor(account), oauth.accessTokenFor(account)]);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(tokens).toEqual(['at-1', 'at-1']);
    expect(store.readSecret(store.getAccount('ms-1')!)).toEqual({ type: 'oauth', refreshToken: 'rt-1' });
    // Danach aus dem Zwischenspeicher, ohne weiteren Aufruf.
    expect(await oauth.accessTokenFor(account)).toBe('at-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('nutzt nach einem Fehler beim naechsten Aufruf einen neuen Versuch', async () => {
    let fail = true;
    const fetchImpl = vi.fn(() =>
      Promise.resolve(
        fail
          ? new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })
          : new Response(JSON.stringify({ access_token: 'at-ok', expires_in: 3600 }), { status: 200 }),
      ),
    );
    const { oauth, account } = setup(fetchImpl);
    await expect(oauth.accessTokenFor(account)).rejects.toThrow(/Microsoft-Anmeldung fehlgeschlagen/);
    fail = false;
    expect(await oauth.accessTokenFor(account)).toBe('at-ok');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
