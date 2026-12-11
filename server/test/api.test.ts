import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { simpleParser } from 'mailparser';
import { PASSWORD, startTestApp, type TestApp } from './helpers.js';

let app: TestApp;

beforeAll(async () => {
  app = await startTestApp();
});
afterAll(async () => {
  await app.close();
});

describe('API: Anmeldung und Schutz', () => {
  it('ohne Sitzung gibt es keine Daten', async () => {
    expect((await app.request('/api/accounts')).status).toBe(401);
    expect((await app.request('/api/ai/process', { method: 'POST', json: {} })).status).toBe(401);
    const me = await (await app.request('/api/auth/me')).json();
    expect(me).toMatchObject({ authenticated: false, setupDone: true });
  });

  it('setzt Sicherheits-Header', async () => {
    const res = await app.request('/api/health');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('lehnt schreibende Anfragen ohne eigenen Header oder von fremder Herkunft ab', async () => {
    const noHeader = await fetch(`${app.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(noHeader.status).toBe(403);
    const foreign = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { origin: 'https://boese.example' },
      json: { password: PASSWORD, code: app.nextCode() },
    });
    expect(foreign.status).toBe(403);
  });

  it('falsches Passwort oder falscher Code: gleiche Antwort', async () => {
    const a = await app.request('/api/auth/login', {
      method: 'POST',
      json: { password: 'falsch', code: app.nextCode() },
    });
    const b = await app.request('/api/auth/login', { method: 'POST', json: { password: PASSWORD, code: '000000' } });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(await a.json()).toEqual(await b.json());
  });

  it('Login, Zugriff, einmaliger Code, Logout macht die Sitzung ungueltig', async () => {
    const code = app.nextCode();
    const res = await app.request('/api/auth/login', { method: 'POST', json: { password: PASSWORD, code } });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    const cookie = setCookie.split(';')[0]!;

    const replay = await app.request('/api/auth/login', { method: 'POST', json: { password: PASSWORD, code } });
    expect(replay.status).toBe(401);

    const list = await app.request('/api/accounts', { cookie });
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ accounts: [] });

    expect((await app.request('/api/auth/logout', { method: 'POST', cookie })).status).toBe(200);
    expect((await app.request('/api/accounts', { cookie })).status).toBe(401);
  });

  it('sperrt nach zu vielen Fehlversuchen', async () => {
    const fresh = await startTestApp();
    try {
      for (let i = 0; i < 5; i += 1) {
        await fresh.request('/api/auth/login', { method: 'POST', json: { password: 'falsch', code: '000000' } });
      }
      const res = await fresh.request('/api/auth/login', {
        method: 'POST',
        json: { password: PASSWORD, code: fresh.nextCode() },
      });
      expect(res.status).toBe(429);
    } finally {
      await fresh.close();
    }
  });

  it('Login-Sperre gilt pro Client-IP hinter einem vertrauten Proxy', async () => {
    // Testanfragen kommen von 127.0.0.1, also wie von Nginx auf demselben Host.
    const fresh = await startTestApp();
    try {
      const from = (ip: string) => ({ 'x-forwarded-for': ip });
      for (let i = 0; i < 5; i += 1) {
        await fresh.request('/api/auth/login', {
          method: 'POST',
          headers: from('203.0.113.1'),
          json: { password: 'falsch', code: '000000' },
        });
      }
      const blocked = await fresh.request('/api/auth/login', {
        method: 'POST',
        headers: from('203.0.113.1'),
        json: { password: PASSWORD, code: fresh.nextCode() },
      });
      expect(blocked.status).toBe(429);
      const other = await fresh.request('/api/auth/login', {
        method: 'POST',
        headers: from('203.0.113.2'),
        json: { password: PASSWORD, code: fresh.nextCode() },
      });
      expect(other.status).toBe(200);
    } finally {
      await fresh.close();
    }
  });

  it('TRUST_PROXY=false ignoriert X-Forwarded-For', async () => {
    const fresh = await startTestApp({ TRUST_PROXY: 'false' });
    try {
      for (let i = 0; i < 5; i += 1) {
        await fresh.request('/api/auth/login', {
          method: 'POST',
          headers: { 'x-forwarded-for': `203.0.113.${i + 10}` },
          json: { password: 'falsch', code: '000000' },
        });
      }
      const res = await fresh.request('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': '203.0.113.99' },
        json: { password: PASSWORD, code: fresh.nextCode() },
      });
      expect(res.status).toBe(429);
    } finally {
      await fresh.close();
    }
  });

  it('validiert Eingaben und kennt unbekannte Konten', async () => {
    const cookie = await app.login();
    const bad = await app.request('/api/accounts', {
      method: 'POST',
      cookie,
      json: { provider: 'imap', label: 'x', email: 'keine-mail', password: 'p' },
    });
    expect(bad.status).toBe(400);
    const noServers = await app.request('/api/accounts', {
      method: 'POST',
      cookie,
      json: { provider: 'imap', label: 'x', email: 'a@b.ch', password: 'p' },
    });
    expect(noServers.status).toBe(400);
    expect((await app.request('/api/accounts/gibt-es-nicht/folders', { cookie })).status).toBe(404);
    expect((await app.request('/api/unbekannt', { cookie })).status).toBe(404);
    const start = await app.request('/api/oauth/microsoft/start', { cookie });
    expect(start.status).toBe(400);
  });

  it('legt Zugangsdaten nur verschluesselt ab', async () => {
    app.ctx.store.saveAccount({
      id: 'acc-1',
      label: 'Test',
      email: 'a@b.ch',
      fromName: '',
      signature: '',
      provider: 'imap',
      user: 'a@b.ch',
      imap: { host: 'imap.b.ch', port: 993, secure: true },
      smtp: { host: 'smtp.b.ch', port: 465, secure: true },
      secretEnc: app.ctx.store.encryptSecret({ type: 'password', pass: 'SuperGeheim123' }),
      createdAt: new Date().toISOString(),
    });
    const onDisk = fs.readFileSync(path.join(app.config.dataDir, 'store.json'), 'utf8');
    expect(onDisk).not.toContain('SuperGeheim123');
    expect(onDisk).not.toContain(app.totpSecret);
    const cookie = await app.login();
    const body = JSON.stringify(await (await app.request('/api/accounts', { cookie })).json());
    expect(body).toContain('a@b.ch');
    expect(body).not.toMatch(/secretEnc|SuperGeheim123/);
    expect(app.ctx.store.readSecret(app.ctx.store.getAccount('acc-1')!)).toEqual({
      type: 'password',
      pass: 'SuperGeheim123',
    });
  });
  it('Design speichern, pruefen und als Vorschau rendern', async () => {
    const cookie = await app.login();
    const design = {
      brandName: 'Muster AG',
      logo: '',
      headerBg: '#112233',
      headerText: '#ffffff',
      accent: '#aa3300',
      text: '#222222',
      background: '#eeeeee',
    };
    const bad = await app.request('/api/accounts/acc-1', {
      method: 'PATCH',
      cookie,
      json: { design: { ...design, accent: 'red;}' } },
    });
    expect(bad.status).toBe(400);
    const svg = await app.request('/api/accounts/acc-1', {
      method: 'PATCH',
      cookie,
      json: { design: { ...design, logo: 'data:image/svg+xml;base64,PHN2Zz4=' } },
    });
    expect(svg.status).toBe(400);
    const ok = await app.request('/api/accounts/acc-1', { method: 'PATCH', cookie, json: { design } });
    expect(ok.status).toBe(200);
    expect((await ok.json()).account.design).toEqual(design);
    const preview = await app.request('/api/accounts/acc-1/preview', {
      method: 'POST',
      cookie,
      json: { body: '# Hallo\n\nText' },
    });
    expect(preview.status).toBe(200);
    const { html } = await preview.json();
    expect(html).toContain('Muster AG');
    expect(html).toContain('background:#112233');
    const reset = await app.request('/api/accounts/acc-1', { method: 'PATCH', cookie, json: { design: null } });
    expect((await reset.json()).account.design).toBeNull();
  });

  it('Senden: fehlendes oder mehrfaches payload-Feld ergibt 400', async () => {
    // Nutzt das Konto aus dem vorherigen Test; der Fehler tritt vor jedem Mailserver-Kontakt auf.
    const cookie = await app.login();
    const missing = new FormData();
    missing.set('nichts', 'x');
    const a = await app.request('/api/accounts/acc-1/send', { method: 'POST', cookie, body: missing });
    expect(a.status).toBe(400);
    const twice = new FormData();
    twice.append('payload', JSON.stringify({ to: ['x@y.ch'], text: 'hi' }));
    twice.append('payload', JSON.stringify({ to: ['x@y.ch'], text: 'hi' }));
    const b = await app.request('/api/accounts/acc-1/send', { method: 'POST', cookie, body: twice });
    expect(b.status).toBe(400);
    expect(await b.json()).toEqual({ error: 'Feld "payload" fehlt oder ist kein JSON.' });
  });

  it('Microsoft-Ruecksprung ueberschreibt kein Gmail-/IMAP-Konto derselben Adresse', async () => {
    const before = app.ctx.store.getAccount('acc-1')!;
    const finish = vi
      .spyOn(app.ctx.msOauth, 'finish')
      .mockResolvedValue({ email: before.email, label: 'Outlook', refreshToken: 'rt' });
    try {
      const res = await app.request('/api/oauth/microsoft/callback?state=s&code=c');
      expect(res.status).toBe(302);
      const location = decodeURIComponent((res.headers.get('location') ?? '').replace(/\+/g, ' '));
      expect(location).toContain('ms=error');
      expect(location).toContain('bereits als anderes Konto');
      expect(app.ctx.store.getAccount('acc-1')).toEqual(before);
      expect(app.ctx.store.listAccounts().filter((a) => a.email === before.email)).toHaveLength(1);
    } finally {
      finish.mockRestore();
    }
  });
  it('Pausieren behaelt das Konto und die Zugangsdaten, sperrt aber den Zugriff aufs Postfach', async () => {
    app.ctx.store.saveAccount({
      id: 'acc-pause',
      label: 'Pause',
      email: 'pause@b.ch',
      fromName: '',
      signature: '',
      provider: 'imap',
      user: 'pause@b.ch',
      imap: { host: 'imap.b.ch', port: 993, secure: true },
      smtp: { host: 'smtp.b.ch', port: 465, secure: true },
      secretEnc: app.ctx.store.encryptSecret({ type: 'password', pass: 'BleibtErhalten1' }),
      createdAt: new Date().toISOString(),
    });
    const cookie = await app.login();
    const find = async () => {
      const body = (await (await app.request('/api/accounts', { cookie })).json()) as {
        accounts: { id: string; enabled: boolean }[];
      };
      return body.accounts.find((a) => a.id === 'acc-pause');
    };
    // Aeltere Eintraege ohne das Feld gelten als aktiv.
    expect((await find())?.enabled).toBe(true);

    const paused = await app.request('/api/accounts/acc-pause', { method: 'PATCH', cookie, json: { enabled: false } });
    expect(paused.status).toBe(200);
    expect((await find())?.enabled).toBe(false);
    expect(app.ctx.store.readSecret(app.ctx.store.getAccount('acc-pause')!)).toEqual({
      type: 'password',
      pass: 'BleibtErhalten1',
    });

    const folders = await app.request('/api/accounts/acc-pause/folders', { cookie });
    expect(folders.status).toBe(409);
    expect(((await folders.json()) as { error: string }).error).toMatch(/pausiert/);
    const ai = await app.request('/api/ai/process', {
      method: 'POST',
      cookie,
      json: { action: 'rewrite', accountId: 'acc-pause', draft: 'x' },
    });
    expect(ai.status).toBe(409);

    // Andere Aenderungen lassen den Zustand unberuehrt.
    await app.request('/api/accounts/acc-pause', { method: 'PATCH', cookie, json: { label: 'Neu' } });
    expect((await find())?.enabled).toBe(false);

    const resumed = await app.request('/api/accounts/acc-pause', { method: 'PATCH', cookie, json: { enabled: true } });
    expect(resumed.status).toBe(200);
    expect((await find())?.enabled).toBe(true);
    app.ctx.store.deleteAccount('acc-pause');
  });
});

describe('API: Sammel-Aktionen', () => {
  const stored = () => ({
    id: 'acc-bulk',
    label: 'Bulk',
    email: 'bulk@b.ch',
    fromName: '',
    signature: '',
    provider: 'imap' as const,
    user: 'bulk@b.ch',
    imap: { host: 'imap.b.ch', port: 993, secure: true },
    smtp: { host: 'smtp.b.ch', port: 465, secure: true },
    secretEnc: app.ctx.store.encryptSecret({ type: 'password', pass: 'x' }),
    createdAt: new Date().toISOString(),
  });

  it('prueft die UID-Liste und gibt doppelte UIDs nur einmal weiter', async () => {
    app.ctx.store.saveAccount(stored());
    const cookie = await app.login();
    const move = vi.spyOn(app.ctx.imap, 'moveMessages').mockResolvedValue();
    const trash = vi.spyOn(app.ctx.imap, 'trashMessages').mockResolvedValue();
    try {
      const empty = await app.request('/api/accounts/acc-bulk/messages/trash', {
        method: 'POST',
        cookie,
        json: { folder: 'INBOX', uids: [] },
      });
      expect(empty.status).toBe(400);
      const tooMany = await app.request('/api/accounts/acc-bulk/messages/trash', {
        method: 'POST',
        cookie,
        json: { folder: 'INBOX', uids: Array.from({ length: 501 }, (_, i) => i + 1) },
      });
      expect(tooMany.status).toBe(400);
      const bad = await app.request('/api/accounts/acc-bulk/messages/move', {
        method: 'POST',
        cookie,
        json: { folder: 'INBOX', uids: [0, -1] },
      });
      expect(bad.status).toBe(400);
      expect(move).not.toHaveBeenCalled();

      const t = await app.request('/api/accounts/acc-bulk/messages/trash', {
        method: 'POST',
        cookie,
        json: { folder: 'INBOX', uids: [4, 2, 4] },
      });
      expect(t.status).toBe(200);
      expect(await t.json()).toEqual({ ok: true, count: 2 });
      expect(trash).toHaveBeenCalledWith(expect.objectContaining({ id: 'acc-bulk' }), 'INBOX', [4, 2]);

      const m = await app.request('/api/accounts/acc-bulk/messages/move', {
        method: 'POST',
        cookie,
        json: { folder: 'INBOX', uids: [9], destination: 'Archiv' },
      });
      expect(m.status).toBe(200);
      expect(move).toHaveBeenCalledWith(expect.objectContaining({ id: 'acc-bulk' }), 'INBOX', [9], 'Archiv');

      const del = vi.spyOn(app.ctx.imap, 'deleteMessages').mockResolvedValue();
      const empty2 = vi.spyOn(app.ctx.imap, 'emptyTrash').mockResolvedValue(7);
      const d = await app.request('/api/accounts/acc-bulk/messages/delete', {
        method: 'POST',
        cookie,
        json: { folder: 'Trash', uids: [3, 3, 5] },
      });
      expect(await d.json()).toEqual({ ok: true, count: 2 });
      expect(del).toHaveBeenCalledWith(expect.objectContaining({ id: 'acc-bulk' }), 'Trash', [3, 5]);
      const noUids = await app.request('/api/accounts/acc-bulk/messages/delete', {
        method: 'POST',
        cookie,
        json: { folder: 'Trash', uids: [] },
      });
      expect(noUids.status).toBe(400);
      const e = await app.request('/api/accounts/acc-bulk/trash/empty', { method: 'POST', cookie, json: {} });
      expect(await e.json()).toEqual({ ok: true, count: 7 });
      del.mockRestore();
      empty2.mockRestore();

      await app.request('/api/accounts/acc-bulk', { method: 'PATCH', cookie, json: { enabled: false } });
      const paused = await app.request('/api/accounts/acc-bulk/messages/trash', {
        method: 'POST',
        cookie,
        json: { folder: 'INBOX', uids: [1] },
      });
      expect(paused.status).toBe(409);
    } finally {
      move.mockRestore();
      trash.mockRestore();
      app.ctx.store.deleteAccount('acc-bulk');
    }
  });
});

describe('API: Rechnungen', () => {
  const stored = () => ({
    id: 'acc-inv',
    label: 'Rechnungen',
    email: 'ich@b.ch',
    fromName: 'Ich',
    signature: '',
    provider: 'imap' as const,
    user: 'ich@b.ch',
    imap: { host: 'imap.b.ch', port: 993, secure: true },
    smtp: { host: 'smtp.b.ch', port: 465, secure: true },
    secretEnc: app.ctx.store.encryptSecret({ type: 'password', pass: 'x' }),
    createdAt: new Date().toISOString(),
  });

  const raw = (iban: string) =>
    [
      'From: Muster AG <rechnung@muster.ch>',
      'To: ich@b.ch',
      'Subject: Rechnung R-1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      `Bitte CHF 120.00 auf ${iban} bis 31.12.2026 ueberweisen.`,
    ].join('\r\n');

  const answer = (iban: string) =>
    JSON.stringify({
      rechnung: true,
      glaeubiger: 'Muster AG',
      land_glaeubiger: 'CH',
      betrag: 120,
      waehrung: 'CHF',
      iban,
      ibans_gefunden: [{ iban, quelle: 'mail' }],
      referenz: '',
      faellig: '2026-12-31',
      rechnungsnummer: 'R-1',
      verdacht: false,
    });

  it('liest aus, speichert, warnt bei geaenderter IBAN, markiert bezahlt und loescht', async () => {
    app.ctx.store.saveAccount(stored());
    const cookie = await app.login();
    const getMessage = vi.spyOn(app.ctx.imap, 'getMessage');
    try {
      getMessage.mockResolvedValueOnce({
        parsed: await simpleParser(raw('CH9300762011623852957')),
        flags: new Set(),
        size: 300,
      });
      app.ai.reply = answer('CH9300762011623852957');
      const first = await app.request('/api/ai/invoice', {
        method: 'POST',
        cookie,
        json: { accountId: 'acc-inv', folder: 'INBOX', uid: 7 },
      });
      expect(first.status).toBe(200);
      const r1 = (await first.json()) as {
        invoice: { iban: string; amount: number };
        warnings: unknown[];
        sender: { address: string };
        savedId: string | null;
      };
      expect(r1.invoice).toMatchObject({ iban: 'CH9300762011623852957', amount: 120 });
      expect(r1.warnings).toEqual([]);
      expect(r1.sender.address).toBe('rechnung@muster.ch');
      expect(r1.savedId).toBeNull();

      const save = (uid: number, iban: string) =>
        app.request('/api/invoices', {
          method: 'POST',
          cookie,
          json: {
            accountId: 'acc-inv',
            folder: 'INBOX',
            uid,
            sender: { name: 'Muster AG', address: 'rechnung@muster.ch' },
            subject: 'Rechnung R-1',
            creditor: 'Muster AG',
            amount: 120,
            currency: 'chf',
            iban,
            reference: '',
            dueDate: '2026-12-31',
            invoiceNumber: 'R-1',
            warnings: [],
          },
        });
      const saved = await save(7, 'CH93 0076 2011 6238 5295 7');
      expect(saved.status).toBe(201);
      const inv = ((await saved.json()) as { invoice: { id: string; currency: string; status: string } }).invoice;
      expect(inv).toMatchObject({ currency: 'CHF', status: 'open' });
      // Dieselbe Mail erneut speichern ersetzt den Eintrag.
      expect((await save(7, 'CH9300762011623852957')).status).toBe(200);
      expect(app.ctx.store.listInvoices()).toHaveLength(1);

      // Spaetere Rechnung desselben Absenders mit anderer IBAN: Warnung beim Auslesen.
      getMessage.mockResolvedValueOnce({
        parsed: await simpleParser(raw('DE89370400440532013000')),
        flags: new Set(),
        size: 300,
      });
      app.ai.reply = answer('DE89370400440532013000');
      const second = await app.request('/api/ai/invoice', {
        method: 'POST',
        cookie,
        json: { accountId: 'acc-inv', folder: 'INBOX', uid: 8 },
      });
      const r2 = (await second.json()) as { warnings: { level: string; text: string }[] };
      expect(r2.warnings.some((w) => w.level === 'danger' && w.text.includes('andere IBAN'))).toBe(true);
      // Auch ohne Warnungen vom Browser prueft der Server beim Speichern selbst.
      const saved2 = (await (await save(8, 'DE89370400440532013000')).json()) as {
        invoice: { warnings: { text: string }[] };
      };
      expect(saved2.invoice.warnings.map((w) => w.text).join()).toContain('andere IBAN');

      expect((await save(9, 'kein-iban')).status).toBe(400);

      const paid = await app.request(`/api/invoices/${inv.id}`, { method: 'PATCH', cookie, json: { status: 'paid' } });
      expect(((await paid.json()) as { invoice: { status: string; paidAt?: string } }).invoice).toMatchObject({
        status: 'paid',
        paidAt: expect.any(String) as string,
      });
      const list = (await (await app.request('/api/invoices', { cookie })).json()) as { invoices: unknown[] };
      expect(list.invoices).toHaveLength(2);
      expect((await app.request(`/api/invoices/${inv.id}`, { method: 'DELETE', cookie })).status).toBe(200);
      expect((await app.request(`/api/invoices/${inv.id}`, { method: 'DELETE', cookie })).status).toBe(404);

      // Konto entfernen nimmt seine Rechnungen mit.
      app.ctx.store.deleteAccount('acc-inv');
      expect(app.ctx.store.listInvoices()).toEqual([]);
    } finally {
      getMessage.mockRestore();
      app.ai.reply = 'KI-Antwort';
    }
  });

  it('Rechnungen nur mit Sitzung', async () => {
    expect((await app.request('/api/invoices')).status).toBe(401);
  });
});

describe('API: Termine und Fristen', () => {
  it('liefert gepruefte Eintraege und meldet unbrauchbare Antworten', async () => {
    app.ctx.store.saveAccount({
      id: 'acc-ev',
      label: 'Termine',
      email: 'ich@b.ch',
      fromName: '',
      signature: '',
      provider: 'imap',
      user: 'ich@b.ch',
      imap: { host: 'imap.b.ch', port: 993, secure: true },
      smtp: { host: 'smtp.b.ch', port: 465, secure: true },
      secretEnc: app.ctx.store.encryptSecret({ type: 'password', pass: 'x' }),
      createdAt: new Date().toISOString(),
    });
    const cookie = await app.login();
    const parsed = await simpleParser(
      'From: a@b.ch\r\nSubject: Besichtigung\r\nContent-Type: text/plain\r\n\r\nDienstag 15.12. um 9:30 in Bern?',
    );
    const getMessage = vi.spyOn(app.ctx.imap, 'getMessage').mockResolvedValue({ parsed, flags: new Set(), size: 100 });
    try {
      app.ai.reply = JSON.stringify([{ art: 'termin', titel: 'Besichtigung', datum: '2026-12-15', beginn: '9:30' }]);
      const res = await app.request('/api/ai/events', {
        method: 'POST',
        cookie,
        json: { accountId: 'acc-ev', folder: 'INBOX', uid: 3 },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { events: { start: string }[]; subject: string };
      expect(body.subject).toBe('Besichtigung');
      expect(body.events).toEqual([expect.objectContaining({ kind: 'termin', date: '2026-12-15', start: '09:30' })]);
      const prompt = app.ai.prompts.at(-1)!;
      expect(JSON.stringify(prompt.content)).toContain('Heute ist ');

      app.ai.reply = 'Leider nichts.';
      const bad = await app.request('/api/ai/events', {
        method: 'POST',
        cookie,
        json: { accountId: 'acc-ev', folder: 'INBOX', uid: 3 },
      });
      expect(bad.status).toBe(502);
      expect(
        (await app.request('/api/ai/events', { method: 'POST', cookie, json: { accountId: 'acc-ev' } })).status,
      ).toBe(400);
    } finally {
      getMessage.mockRestore();
      app.ai.reply = 'KI-Antwort';
    }
  });
});

describe('API: Nachfassen', () => {
  it('listet offene Mails und blendet erledigte dauerhaft aus', async () => {
    app.ctx.store.saveAccount({
      id: 'acc-fu',
      label: 'Nachfassen',
      email: 'ich@b.ch',
      fromName: '',
      signature: '',
      provider: 'imap',
      user: 'ich@b.ch',
      imap: { host: 'imap.b.ch', port: 993, secure: true },
      smtp: { host: 'smtp.b.ch', port: 465, secure: true },
      secretEnc: app.ctx.store.encryptSecret({ type: 'password', pass: 'x' }),
      createdAt: new Date().toISOString(),
    });
    const cookie = await app.login();
    const old = new Date(Date.now() - 9 * 86_400_000).toISOString();
    const sources = vi.spyOn(app.ctx.imap, 'followupSources').mockResolvedValue({
      sentFolder: 'Sent',
      sent: [
        {
          uid: 4,
          messageId: '<x@me>',
          subject: 'Offerte',
          date: old,
          to: [{ name: '', address: 'p@firma.ch' }],
          cc: [],
          refs: [],
        },
      ],
      received: [],
    });
    try {
      const list = async () =>
        (await (await app.request('/api/accounts/acc-fu/followups?days=7', { cookie })).json()) as {
          sentFolder: string;
          items: { messageId: string; daysWaiting: number }[];
        };
      const first = await list();
      expect(first.sentFolder).toBe('Sent');
      expect(first.items).toEqual([expect.objectContaining({ messageId: '<x@me>', daysWaiting: 9 })]);
      expect(sources).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'acc-fu' }), 60, expect.any(Date));

      const dismiss = await app.request('/api/accounts/acc-fu/followups/dismiss', {
        method: 'POST',
        cookie,
        json: { messageId: '<x@me>' },
      });
      expect(dismiss.status).toBe(200);
      expect((await list()).items).toEqual([]);
      expect((await app.request('/api/accounts/acc-fu/followups?days=99', { cookie })).status).toBe(400);

      app.ctx.store.deleteAccount('acc-fu');
      expect(app.ctx.store.dismissedFollowups('acc-fu').size).toBe(0);
    } finally {
      sources.mockRestore();
    }
  });
});
