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
  list: () => Promise<unknown[]>;
  getMailboxLock: () => Promise<{ release: () => void }>;
  messageMove: ReturnType<typeof vi.fn>;
  messageCopy: ReturnType<typeof vi.fn>;
  messageDelete: ReturnType<typeof vi.fn>;
}

function setup(connectErrors: unknown[] = [], folderList: unknown[] = [], moveResult: unknown = { uidMap: new Map() }) {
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
      list: () => Promise.resolve(folderList),
      getMailboxLock: () => Promise.resolve({ release: () => undefined }),
      messageMove: vi.fn(() => Promise.resolve(moveResult)),
      messageCopy: vi.fn(() => Promise.resolve({ uidMap: new Map() })),
      messageDelete: vi.fn(() => Promise.resolve(true)),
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

describe('ImapService: Sammel-Aktionen', () => {
  const folders = [
    { path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox', flags: new Set(), subscribed: true },
    { path: 'Trash', name: 'Trash', specialUse: '\\Trash', flags: new Set(), subscribed: true },
    { path: 'Archiv', name: 'Archiv', flags: new Set(), subscribed: true },
  ];

  it('verschiebt alle UIDs in einem einzigen Server-Befehl', async () => {
    const { imap, created } = setup([], folders);
    await imap.moveMessages(account, 'INBOX', [3, 5, 8], 'Archiv');
    expect(created[0]!.messageMove).toHaveBeenCalledTimes(1);
    expect(created[0]!.messageMove).toHaveBeenCalledWith([3, 5, 8], 'Archiv', { uid: true });
    expect(created[0]!.messageCopy).not.toHaveBeenCalled();
    await imap.closeAll();
  });

  it('faellt auf Kopieren + Loeschen zurueck, wenn MOVE scheitert', async () => {
    const { imap, created } = setup([], folders, false);
    await imap.moveMessages(account, 'INBOX', [3, 5], 'Archiv');
    expect(created[0]!.messageCopy).toHaveBeenCalledWith([3, 5], 'Archiv', { uid: true });
    expect(created[0]!.messageDelete).toHaveBeenCalledWith([3, 5], { uid: true });
    await imap.closeAll();
  });

  it('lehnt gleichen Quell- und Zielordner ab und tut bei leerer Liste nichts', async () => {
    const { imap, createClient } = setup([], folders);
    await expect(imap.moveMessages(account, 'INBOX', [1], 'INBOX')).rejects.toMatchObject({ status: 400 });
    await imap.moveMessages(account, 'INBOX', [], 'Archiv');
    expect(createClient).not.toHaveBeenCalled();
  });

  it('Papierkorb: verschiebt in den Trash-Ordner, nicht aus ihm heraus', async () => {
    const { imap, created } = setup([], folders);
    await imap.trashMessages(account, 'INBOX', [7, 9]);
    expect(created[0]!.messageMove).toHaveBeenCalledWith([7, 9], 'Trash', { uid: true });
    await expect(imap.trashMessages(account, 'Trash', [7])).rejects.toMatchObject({ status: 400 });
    await imap.closeAll();
  });

  it('endgueltig loeschen: nur im Papierkorb, per UID', async () => {
    const { imap, created } = setup([], folders);
    await expect(imap.deleteMessages(account, 'INBOX', [7])).rejects.toMatchObject({ status: 400 });
    expect(created[0]!.messageDelete).not.toHaveBeenCalled();
    await imap.deleteMessages(account, 'Trash', [7, 9]);
    expect(created[0]!.messageDelete).toHaveBeenCalledWith([7, 9], { uid: true });
    await imap.closeAll();
  });

  it('Papierkorb leeren: loescht alles im Trash-Ordner und meldet die Anzahl; leer = kein Befehl', async () => {
    const { imap, created } = setup([], folders);
    await imap.listFolders(account);
    (created[0] as unknown as { mailbox: unknown }).mailbox = { exists: 12 };
    await expect(imap.emptyTrash(account)).resolves.toBe(12);
    expect(created[0]!.messageDelete).toHaveBeenCalledWith('1:*');
    (created[0] as unknown as { mailbox: unknown }).mailbox = { exists: 0 };
    await expect(imap.emptyTrash(account)).resolves.toBe(0);
    expect(created[0]!.messageDelete).toHaveBeenCalledTimes(1);
    await imap.closeAll();
  });

  it('lehnt der Server das Loeschen ab, wird das gemeldet', async () => {
    const { imap, created } = setup([], folders);
    await imap.listFolders(account);
    created[0]!.messageDelete.mockResolvedValueOnce(false);
    await expect(imap.deleteMessages(account, 'Trash', [1])).rejects.toMatchObject({ status: 502 });
    await imap.closeAll();
  });
});
