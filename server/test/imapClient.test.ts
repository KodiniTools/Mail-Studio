import type { ImapFlow } from 'imapflow';
import { describe, expect, it, vi } from 'vitest';
import { ImapService } from '../src/mail/imap.js';
import type { StoredAccount } from '../src/store.js';

const account: StoredAccount = {
  id: 'acc',
  label: 'Test',
  email: 'a@b.ch',
  fromName: '',
  signature: '',
  provider: 'imap',
  user: 'a@b.ch',
  imap: { host: 'imap.b.ch', port: 993, secure: true },
  smtp: { host: 'smtp.b.ch', port: 465, secure: true },
  secretEnc: '',
  createdAt: '2026-01-01T00:00:00.000Z',
};

interface FakeClient {
  id: number;
  usable: boolean;
  loggedOut: boolean;
  connect: () => Promise<void>;
  logout: () => Promise<void>;
  close: () => void;
  on: () => void;
  list: () => Promise<[]>;
}

function setup(connectErrors: unknown[] = []) {
  const created: FakeClient[] = [];
  const createClient = vi.fn(() => {
    const client: FakeClient = {
      id: created.length + 1,
      usable: false,
      loggedOut: false,
      connect: () => {
        const failure = connectErrors.shift();
        // imapflow wirft Objekte mit code/authenticationFailed; fuer den Test genuegt ein Error mit diesen Feldern.
        if (failure) return Promise.reject(Object.assign(new Error('connect'), failure));
        return new Promise<void>((resolve) =>
          setTimeout(() => {
            client.usable = true;
            resolve();
          }, 5),
        );
      },
      logout: () => {
        client.loggedOut = true;
        client.usable = false;
        return Promise.resolve();
      },
      close: () => undefined,
      on: () => undefined,
      list: () => Promise.resolve([]),
    };
    created.push(client);
    return client as unknown as ImapFlow;
  });
  const imap = new ImapService({
    resolveAuth: () => Promise.resolve({ user: 'a@b.ch', pass: 'x' }),
    tlsInsecure: false,
    createClient,
    retryDelayMs: 0,
  });
  return { imap, created, createClient };
}

describe('ImapService: Verbindungen', () => {
  it('parallele Anfragen teilen sich eine Verbindung', async () => {
    const { imap, createClient } = setup();
    await Promise.all([imap.listFolders(account), imap.listFolders(account)]);
    expect(createClient).toHaveBeenCalledTimes(1);
    await imap.closeAll();
  });

  it('ersetzt eine tote Verbindung genau einmal, auch bei parallelen Anfragen', async () => {
    const { imap, created, createClient } = setup();
    await imap.listFolders(account);
    created[0]!.usable = false; // Verbindung abgerissen, ohne close-Ereignis

    await Promise.all([imap.listFolders(account), imap.listFolders(account)]);

    expect(createClient).toHaveBeenCalledTimes(2);
    expect(created[1]!.loggedOut).toBe(false);
    expect(created[1]!.usable).toBe(true);
    await imap.closeAll();
  });

  it('versucht einen Haenger beim Verbindungsaufbau genau einmal erneut', async () => {
    const { imap, createClient } = setup([{ code: 'CONNECT_TIMEOUT' }]);
    await expect(imap.listFolders(account)).resolves.toEqual([]);
    expect(createClient).toHaveBeenCalledTimes(2);
    await imap.closeAll();
  });

  it('gibt nach dem zweiten Haenger auf', async () => {
    const { imap, createClient } = setup([{ code: 'CONNECT_TIMEOUT' }, { code: 'GREETING_TIMEOUT' }]);
    await expect(imap.listFolders(account)).rejects.toMatchObject({ code: 'GREETING_TIMEOUT' });
    expect(createClient).toHaveBeenCalledTimes(2);
  });

  it('wiederholt abgelehnte Zugangsdaten nie', async () => {
    const { imap, createClient } = setup([{ authenticationFailed: true, code: 'ECONNRESET' }]);
    await expect(imap.listFolders(account)).rejects.toMatchObject({ authenticationFailed: true });
    expect(createClient).toHaveBeenCalledTimes(1);
  });
});
