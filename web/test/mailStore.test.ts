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
