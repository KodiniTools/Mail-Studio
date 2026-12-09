import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useMailStore } from '../src/stores/mail';
import type { MessagePage } from '../src/types';

function page(subject: string): MessagePage {
  return {
    total: 1,
    page: 1,
    pageSize: 40,
    items: [
      {
        uid: 1,
        subject,
        from: null,
        to: [],
        date: null,
        seen: true,
        flagged: false,
        answered: false,
        hasAttachments: false,
        size: 1,
      },
    ],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('mail store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
  });

  it('eine langsame alte Antwort ueberschreibt die neuere Ordnerwahl nicht', async () => {
    const resolvers: Record<string, (r: Response) => void> = {};
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init: RequestInit) => {
        const folder = new URL(url).searchParams.get('folder')!;
        return new Promise<Response>((resolve, reject) => {
          resolvers[folder] = resolve;
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      }),
    );
    const mail = useMailStore();
    mail.accountId = 'a1';

    const first = mail.selectFolder('Langsam');
    const second = mail.selectFolder('Schnell');
    resolvers.Schnell!(jsonResponse(page('aus Schnell')));
    await second;
    resolvers.Langsam!(jsonResponse(page('aus Langsam')));
    await first;

    expect(mail.folder).toBe('Schnell');
    expect(mail.items[0]?.subject).toBe('aus Schnell');
    expect(mail.listLoading).toBe(false);
    expect(mail.error).toBeNull();
  });

  it('zeigt die Fehlermeldung des Servers und leert die Liste', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ error: 'Mailserver nicht gefunden. Hostnamen pruefen.' }, 502))),
    );
    const mail = useMailStore();
    mail.accountId = 'a1';
    mail.items = page('alt').items;
    await mail.loadMessages();
    expect(mail.error).toBe('Mailserver nicht gefunden. Hostnamen pruefen.');
    expect(mail.items).toEqual([]);
    expect(mail.listLoading).toBe(false);
  });

  it('Seitenzahl bleibt im gueltigen Bereich', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ ...page('x'), total: 95 }))),
    );
    const mail = useMailStore();
    mail.accountId = 'a1';
    await mail.loadMessages();
    expect(mail.pageCount).toBe(3);
    await mail.goToPage(99);
    expect(mail.page).toBe(3);
    await mail.goToPage(-5);
    expect(mail.page).toBe(1);
  });
  it('pausierte Konten erscheinen nicht im Postfach; ist das gewaehlte pausiert, rueckt das naechste aktive nach', async () => {
    const acc = (id: string, enabled: boolean) => ({
      id,
      label: id,
      email: `${id}@b.ch`,
      fromName: '',
      signature: '',
      provider: 'imap',
      user: id,
      imap: { host: 'i', port: 993, secure: true },
      smtp: { host: 's', port: 465, secure: true },
      createdAt: '',
      enabled,
    });
    let list = [acc('a', true), acc('b', true)];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ accounts: list }))),
    );
    const mail = useMailStore();
    await mail.loadAccounts();
    expect(mail.accountId).toBe('a');
    expect(mail.activeAccounts.map((x) => x.id)).toEqual(['a', 'b']);

    list = [acc('a', false), acc('b', true)];
    await mail.loadAccounts();
    expect(mail.accounts).toHaveLength(2);
    expect(mail.activeAccounts.map((x) => x.id)).toEqual(['b']);
    expect(mail.accountId).toBe('b');

    list = [acc('a', false), acc('b', false)];
    await mail.loadAccounts();
    expect(mail.accountId).toBeNull();
    expect(mail.account).toBeNull();
  });
});

describe('mail store: Mehrfachauswahl', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.restoreAllMocks();
  });

  function summary(uid: number) {
    return { ...page('x').items[0]!, uid, subject: `Mail ${uid}` };
  }

  function listPage(uids: number[]): MessagePage {
    return { total: uids.length, page: 1, pageSize: 40, items: uids.map(summary) };
  }

  /** Simuliert den Server: Sammel-Aktionen entfernen die UIDs aus dem Ordner. */
  function fakeServer(initial: number[]) {
    let inFolder = [...initial];
    const calls: { path: string; body: unknown }[] = [];
    const fetchMock = vi.fn((url: string, init: RequestInit = {}) => {
      const u = new URL(url);
      if (init.method === 'POST') {
        const body = JSON.parse(init.body as string) as { uids: number[] };
        calls.push({ path: u.pathname, body });
        inFolder = inFolder.filter((uid) => !body.uids.includes(uid));
        return Promise.resolve(jsonResponse({ ok: true, count: body.uids.length }));
      }
      if (u.pathname.endsWith('/folders')) return Promise.resolve(jsonResponse({ folders: [] }));
      return Promise.resolve(jsonResponse(listPage(inFolder)));
    });
    vi.stubGlobal('fetch', fetchMock);
    return { calls };
  }

  it('markiert einzeln und seitenweise und hebt die Auswahl wieder auf', async () => {
    fakeServer([1, 2, 3]);
    const mail = useMailStore();
    mail.accountId = 'a1';
    await mail.loadMessages();

    mail.toggleSelect(2);
    expect([...mail.selection]).toEqual([2]);
    expect(mail.allOnPageSelected).toBe(false);
    mail.toggleSelectAllOnPage();
    expect(mail.selectedCount).toBe(3);
    expect(mail.allOnPageSelected).toBe(true);
    mail.toggleSelectAllOnPage();
    expect(mail.selectedCount).toBe(0);
    mail.toggleSelect(1);
    mail.toggleSelect(1);
    expect(mail.selectedCount).toBe(0);
  });

  it('loescht alle markierten Mails mit einer Anfrage und schliesst eine betroffene offene Mail', async () => {
    const { calls } = fakeServer([1, 2, 3]);
    const mail = useMailStore();
    mail.accountId = 'a1';
    await mail.loadMessages();
    mail.selectedUid = 2;
    mail.toggleSelect(1);
    mail.toggleSelect(2);

    expect(await mail.bulkTrash()).toBe(true);
    expect(calls).toEqual([{ path: '/api/accounts/a1/messages/trash', body: { folder: 'INBOX', uids: [1, 2] } }]);
    expect(mail.selectedUid).toBeNull();
    expect(mail.selectedCount).toBe(0);
    expect(mail.items.map((m) => m.uid)).toEqual([3]);
  });

  it('verschiebt markierte Mails und ignoriert den aktuellen Ordner als Ziel', async () => {
    const { calls } = fakeServer([5, 6]);
    const mail = useMailStore();
    mail.accountId = 'a1';
    await mail.loadMessages();
    mail.toggleSelectAllOnPage();

    expect(await mail.bulkMove('INBOX')).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await mail.bulkMove('Archiv')).toBe(true);
    expect(calls[0]).toEqual({
      path: '/api/accounts/a1/messages/move',
      body: { folder: 'INBOX', uids: [5, 6], destination: 'Archiv' },
    });
    expect(mail.items).toHaveLength(0);
  });

  it('Ordnerwechsel leert die Auswahl, Neuladen behaelt nur sichtbare Mails', async () => {
    fakeServer([1, 2]);
    const mail = useMailStore();
    mail.accountId = 'a1';
    await mail.loadMessages();
    mail.toggleSelectAllOnPage();
    mail.items = [];
    mail.selection = new Set([1, 2, 99]);
    await mail.loadMessages();
    expect([...mail.selection].sort()).toEqual([1, 2]);
    await mail.selectFolder('Archiv');
    expect(mail.selectedCount).toBe(0);
  });
});
