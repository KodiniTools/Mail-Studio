/**
 * Durchlauf gegen echte Protokolle (nicht Teil von "npm test"):
 * IMAP ueber pymap (pip install pymap), SMTP ueber smtp-server.
 *
 *   npx tsx test/integration.ts
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { ImapFlow } from 'imapflow';
import MailComposer from 'nodemailer/lib/mail-composer';
import { SMTPServer } from 'smtp-server';
import { startTestApp } from './helpers.js';

const IMAP_PORT = 11431;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

async function main(): Promise<void> {
  const pymap = spawn(
    'pymap',
    [
      '--host',
      '127.0.0.1',
      '--port',
      String(IMAP_PORT),
      '--cert',
      process.env.IMAP_CERT ?? '/tmp/imap-cert.pem',
      '--key',
      process.env.IMAP_KEY ?? '/tmp/imap-key.pem',
      'dict',
      '--demo-data',
    ],
    {
      stdio: 'ignore',
    },
  );
  const smtpInbox: { to: string[]; raw: string }[] = [];
  const smtp = new SMTPServer({
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth: (auth, _s, cb) =>
      auth.password === 'demopass' ? cb(null, { user: auth.username }) : cb(new Error('Invalid login')),
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        smtpInbox.push({ to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(chunks).toString() });
        cb();
      });
    },
  });
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  const smtpPort = (smtp.server.address() as AddressInfo).port;
  const app = await startTestApp({ MAIL_TLS_INSECURE: '1' });
  const step = (name: string): void => console.log(`ok  ${name}`);

  try {
    // Warten, bis pymap Verbindungen annimmt, dann eine Testmail ablegen.
    let seed: ImapFlow | null = null;
    for (let i = 0; i < 40 && !seed; i += 1) {
      const c = new ImapFlow({
        host: '127.0.0.1',
        port: IMAP_PORT,
        secure: false,
        auth: { user: 'demouser', pass: 'demopass' },
        logger: false,
        tls: { rejectUnauthorized: false },
      });
      c.on('error', () => undefined);
      try {
        await c.connect();
        seed = c;
      } catch {
        await sleep(250);
      }
    }
    assert.ok(seed, 'pymap nicht erreichbar');
    const raw = await new Promise<Buffer>((resolve, reject) => {
      new MailComposer({
        from: 'Kundin <kundin@example.org>',
        to: 'demouser@example.com',
        subject: 'Offerte Küche',
        messageId: '<orig-1@example.org>',
        text: 'Guten Tag\n\nanbei die Offerte.',
        html: '<p onclick="x()">Guten Tag</p><script>alert(1)</script><img src="https://tracker.example/p.gif"><img src="cid:logo1">',
        attachments: [
          { filename: 'offerte.pdf', contentType: 'application/pdf', content: PDF },
          { filename: 'logo.png', contentType: 'image/png', content: PNG, cid: 'logo1' },
        ],
      })
        .compile()
        .build((err, msg) => (err ? reject(err) : resolve(msg)));
    });
    await seed.append('INBOX', raw);
    await seed.logout();

    const cookie = await app.login();
    const api = async (path: string, init: Parameters<typeof app.request>[1] = {}) => {
      const res = await app.request(path, { ...init, cookie });
      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        /* binaer */
      }
      return { status: res.status, json, text, headers: res.headers };
    };
    const endpoints = {
      imap: { host: '127.0.0.1', port: IMAP_PORT, secure: false },
      smtp: { host: '127.0.0.1', port: smtpPort, secure: false },
    };

    const wrong = await api('/api/accounts', {
      method: 'POST',
      json: {
        provider: 'imap',
        label: 'Demo',
        email: 'demouser@example.com',
        user: 'demouser',
        password: 'falsch',
        ...endpoints,
      },
    });
    assert.equal(wrong.status, 400, wrong.text);
    assert.match(wrong.json.error, /^IMAP: Anmeldung/);
    step('falsches Passwort wird beim Verbinden abgelehnt');

    const created = await api('/api/accounts', {
      method: 'POST',
      json: {
        provider: 'imap',
        label: 'Demo',
        email: 'demouser@example.com',
        fromName: 'Demo User',
        user: 'demouser',
        password: 'demopass',
        ...endpoints,
      },
    });
    assert.equal(created.status, 201, created.text);
    const id = created.json.account.id as string;
    const dup = await api('/api/accounts', {
      method: 'POST',
      json: {
        provider: 'imap',
        label: 'Demo',
        email: 'demouser@example.com',
        user: 'demouser',
        password: 'demopass',
        ...endpoints,
      },
    });
    assert.equal(dup.status, 409);
    step('Konto verbunden (IMAP + SMTP geprueft), Duplikat abgelehnt');

    const folders = await api(`/api/accounts/${id}/folders`);
    assert.equal(folders.status, 200, folders.text);
    const paths = folders.json.folders.map((f: any) => f.path);
    assert.equal(paths[0], 'INBOX');
    console.log(
      '    Ordner:',
      folders.json.folders.map((f: any) => `${f.path}[${f.specialUse ?? '-'} ${f.unseen}/${f.total}]`).join(', '),
    );
    step('Ordnerliste');

    const list = await api(`/api/accounts/${id}/messages?folder=INBOX&pageSize=2`);
    assert.equal(list.status, 200, list.text);
    assert.equal(list.json.items.length, 2);
    assert.ok(list.json.total >= 3);
    const top = list.json.items[0];
    assert.equal(top.subject, 'Offerte Küche');
    assert.equal(top.hasAttachments, true);
    assert.equal(top.from.address, 'kundin@example.org');
    const page2 = await api(`/api/accounts/${id}/messages?folder=INBOX&pageSize=2&page=2`);
    assert.ok(page2.json.items.every((m: any) => m.uid < list.json.items[1].uid));
    const beyond = await api(`/api/accounts/${id}/messages?folder=INBOX&pageSize=2&page=999`);
    assert.deepEqual(beyond.json.items, []);
    step(`Nachrichtenliste mit Seiten (gesamt ${list.json.total})`);

    const search = await api(`/api/accounts/${id}/messages?folder=INBOX&q=Offerte`);
    assert.equal(search.status, 200, search.text);
    assert.equal(search.json.total, 1);
    assert.equal(search.json.items[0].uid, top.uid);
    step('Suche');

    const missing = await api(`/api/accounts/${id}/messages?folder=GibtEsNicht`);
    assert.equal(missing.status, 404, missing.text);
    step('unbekannter Ordner -> 404');

    const detail = await api(`/api/accounts/${id}/messages/${top.uid}?folder=INBOX`);
    assert.equal(detail.status, 200, detail.text);
    const m = detail.json.message;
    assert.equal(m.blockedImages, 1);
    assert.doesNotMatch(m.html, /script|onclick|tracker\.example/);
    assert.match(m.html, /src="data:image\/png;base64,/);
    assert.equal(m.text.trim(), 'Guten Tag\n\nanbei die Offerte.');
    const byName = (list: any[]) => list.map((a) => [a.filename, a.contentType, a.inline]).sort();
    assert.deepEqual(byName(m.attachments), [
      ['logo.png', 'image/png', true],
      ['offerte.pdf', 'application/pdf', false],
    ]);
    const pdfIndex = m.attachments.find((a: any) => a.filename === 'offerte.pdf').index as number;
    const withImages = await api(`/api/accounts/${id}/messages/${top.uid}?folder=INBOX&images=1`);
    assert.match(withImages.json.message.html, /tracker\.example/);
    step('Nachricht: HTML bereinigt, externe Bilder gesperrt bzw. auf Wunsch geladen, eingebettetes Bild sichtbar');

    const att = await app.request(`/api/accounts/${id}/messages/${top.uid}/attachments/${pdfIndex}?folder=INBOX`, {
      cookie,
    });
    assert.equal(att.status, 200);
    assert.equal(att.headers.get('content-type'), 'application/octet-stream');
    assert.match(att.headers.get('content-disposition') ?? '', /^attachment; filename="?offerte\.pdf/);
    assert.deepEqual(Buffer.from(await att.arrayBuffer()), PDF);
    assert.equal((await api(`/api/accounts/${id}/messages/${top.uid}/attachments/9?folder=INBOX`)).status, 404);
    step('Anhang byte-genau, nur als Download ausgeliefert');

    // Ueberblick: nur ungelesene Mails, nur Text, ohne etwas als gelesen zu markieren.
    const unseenBefore = (await api(`/api/accounts/${id}/folders`)).json.folders.find((f: any) => f.path === 'INBOX')
      .unseen as number;
    assert.ok(unseenBefore >= 2, `zu wenige ungelesene Testmails: ${unseenBefore}`);
    app.ai.reply = (prompt) => {
      const text = prompt.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
      const ids = [...text.matchAll(/<email id="(\d+)">/g)].map((x) => Number(x[1]));
      return JSON.stringify(
        ids.map((i, n) => ({
          id: i,
          kategorie: n === 0 ? 'antwort' : 'info',
          zusammenfassung: `Mail ${i}`,
          aktion: n === 0 ? 'antworten' : '',
          verdacht: false,
        })),
      );
    };
    const digest = await api('/api/ai/digest', { method: 'POST', json: { accountId: id, folder: 'INBOX', limit: 3 } });
    assert.equal(digest.status, 200, digest.text);
    assert.equal(digest.json.totalUnseen, unseenBefore);
    assert.equal(digest.json.items.length, Math.min(3, unseenBefore));
    const first = digest.json.items[0];
    assert.equal(first.uid, top.uid);
    assert.equal(first.category, 'antwort');
    assert.equal(first.subject, 'Offerte Küche');
    assert.equal(first.from.address, 'kundin@example.org');
    assert.equal(first.hasAttachments, true);
    const digestPrompt = app.ai.prompts.at(-1)!;
    const digestText = digestPrompt.content.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
    assert.match(digestText, /anbei die Offerte\./);
    assert.ok(
      !digestPrompt.content.some((b) => b.type === 'document' || b.type === 'image'),
      'Ueberblick darf keine Anhaenge senden',
    );
    assert.doesNotMatch(digestText, /%PDF/);
    const unseenAfter = (await api(`/api/accounts/${id}/folders`)).json.folders.find((f: any) => f.path === 'INBOX')
      .unseen as number;
    assert.equal(unseenAfter, unseenBefore, 'Ueberblick hat Mails als gelesen markiert');
    app.ai.reply = 'kein json';
    assert.equal((await api('/api/ai/digest', { method: 'POST', json: { accountId: id } })).status, 502);
    app.ai.reply = 'Betreff: Anfrage Fenster\n\nGuten Tag\n\nbitte um Offerte.';
    const composed = await api('/api/ai/process', {
      method: 'POST',
      json: { action: 'compose', accountId: id, instruction: 'Offerte Fenster anfragen' },
    });
    assert.deepEqual(
      [composed.json.subject, composed.json.text],
      ['Anfrage Fenster', 'Guten Tag\n\nbitte um Offerte.'],
    );
    app.ai.reply = 'KI-Antwort';
    step(
      `Ueberblick ueber ${digest.json.items.length} von ${unseenBefore} ungelesenen Mails (nur Text, bleibt ungelesen); neue Mail aus Stichworten`,
    );

    assert.equal(m.seen, false);
    assert.equal(
      (
        await api(`/api/accounts/${id}/messages/${top.uid}/seen`, {
          method: 'POST',
          json: { folder: 'INBOX', seen: true },
        })
      ).status,
      200,
    );
    const afterSeen = await api(`/api/accounts/${id}/messages?folder=INBOX&pageSize=1`);
    assert.equal(afterSeen.json.items[0].seen, true);
    step('als gelesen markieren');

    const ai = await api('/api/ai/process', {
      method: 'POST',
      json: { action: 'attachments', accountId: id, source: { folder: 'INBOX', uid: top.uid } },
    });
    assert.equal(ai.status, 200, ai.text);
    assert.deepEqual(ai.json.usedAttachments, ['offerte.pdf']);
    const prompt = app.ai.prompts.at(-1)!;
    assert.ok(prompt.content.some((b) => b.type === 'document'));
    assert.ok(!prompt.content.some((b) => b.type === 'image'), 'eingebettetes Logo darf nicht mitgehen');
    assert.ok(prompt.content.some((b) => b.type === 'text' && b.text.includes('Offerte Küche')));
    const reply = await api('/api/ai/process', {
      method: 'POST',
      json: { action: 'reply', accountId: id, source: { folder: 'INBOX', uid: top.uid }, instruction: 'zusagen' },
    });
    assert.equal(reply.json.text, 'KI-Antwort');
    assert.ok(!app.ai.prompts.at(-1)!.content.some((b) => b.type === 'document'), 'Anhaenge nur auf Wunsch');
    step('KI-Anfrage: Mail + PDF werden uebergeben (KI selbst hier simuliert)');

    const form = new FormData();
    form.set(
      'payload',
      JSON.stringify({
        mode: 'reply',
        to: ['kundin@example.org'],
        bcc: ['archiv@example.org'],
        subject: 'Re: Offerte Küche',
        text: 'Danke, passt.',
        original: { folder: 'INBOX', uid: top.uid },
      }),
    );
    form.append('attachments', new Blob([PDF], { type: 'application/pdf' }), 'bestätigung.pdf');
    const sent = await api(`/api/accounts/${id}/send`, { method: 'POST', body: form });
    assert.equal(sent.status, 200, sent.text);
    assert.equal(sent.json.savedToSent, true, sent.text);
    const out = smtpInbox.at(-1)!;
    assert.deepEqual(out.to, ['kundin@example.org', 'archiv@example.org']);
    assert.match(out.raw, /In-Reply-To: <orig-1@example\.org>/);
    assert.match(out.raw, /From: Demo User <demouser@example\.com>/);
    assert.doesNotMatch(out.raw, /archiv@example\.org/);
    const sentFolder = folders.json.folders.find((f: any) => f.specialUse === '\\Sent').path;
    const sentList = await api(`/api/accounts/${id}/messages?folder=${encodeURIComponent(sentFolder)}&pageSize=1`);
    assert.equal(sentList.json.items[0].subject, 'Re: Offerte Küche');
    const sentDetail = await api(
      `/api/accounts/${id}/messages/${sentList.json.items[0].uid}?folder=${encodeURIComponent(sentFolder)}`,
    );
    assert.deepEqual(
      sentDetail.json.message.attachments.map((a: any) => a.filename),
      ['bestätigung.pdf'],
    );
    const answered = await api(`/api/accounts/${id}/messages?folder=INBOX&pageSize=1`);
    assert.equal(answered.json.items[0].answered, true);
    step(
      'Antwort gesendet: Umschlag, Kopfzeilen, Anhang mit Umlaut, Ablage in Gesendet, Original als beantwortet markiert',
    );

    // Nachfassen: die eben gesendete Mail ist zu jung; mit 0 Tagen waere sie dabei, aber das erlaubt die API nicht.
    const follow = await api(`/api/accounts/${id}/followups?days=1`);
    assert.equal(follow.status, 200, follow.text);
    assert.equal(follow.json.sentFolder, 'Sent');
    assert.ok(Array.isArray(follow.json.items));
    assert.equal(
      follow.json.items.some((i: any) => i.subject.includes('Offerte')),
      false,
      'frisch gesendete Mail darf noch nicht zum Nachfassen erscheinen',
    );
    assert.equal((await api(`/api/accounts/${id}/followups?days=0`)).status, 400);
    const sources = await app.ctx.imap.followupSources(
      app.ctx.store.getAccount(id)!,
      30,
      new Date(Date.now() + 10 * 86_400_000),
    );
    const mine = sources.sent.find((m) => m.subject.includes('Offerte'));
    assert.ok(mine?.messageId, 'gesendete Mail mit Message-ID gefunden');
    assert.ok(mine.refs.length > 0, 'Antwort verweist per In-Reply-To/References auf das Original');
    step('Nachfassen: Gesendet und Posteingang per Kopfdaten gelesen, frische Mail noch nicht gelistet');

    const fwd = new FormData();
    fwd.set(
      'payload',
      JSON.stringify({
        mode: 'forward',
        to: ['kollege@example.org'],
        subject: 'Fwd: Offerte Küche',
        text: 'zur Info',
        original: { folder: 'INBOX', uid: top.uid },
        forwardAttachments: true,
      }),
    );
    assert.equal((await api(`/api/accounts/${id}/send`, { method: 'POST', body: fwd })).status, 200);
    assert.match(smtpInbox.at(-1)!.raw, /filename=offerte\.pdf/);
    assert.doesNotMatch(smtpInbox.at(-1)!.raw, /logo\.png/);
    step('Weiterleiten nimmt Original-Anhang mit (ohne eingebettetes Logo)');

    const noRcpt = new FormData();
    noRcpt.set('payload', JSON.stringify({ to: [], subject: 'x', text: 'y' }));
    assert.equal((await api(`/api/accounts/${id}/send`, { method: 'POST', body: noRcpt })).status, 400);
    step('Senden ohne Empfaenger -> 400');

    // Der Papierkorb der pymap-Demodaten ist schreibgeschuetzt: das muss als klarer Fehler ankommen.
    const trash = await api(`/api/accounts/${id}/messages/${top.uid}/trash`, {
      method: 'POST',
      json: { folder: 'INBOX' },
    });
    assert.equal(trash.status, 502, trash.text);
    assert.match(trash.json.error, /Verschieben nach "Trash" abgelehnt/);
    assert.equal((await api(`/api/accounts/${id}/messages?folder=INBOX&q=Offerte`)).json.total, 1);
    step('abgelehntes Verschieben wird gemeldet, Mail bleibt erhalten');

    const hardDelete = await api(`/api/accounts/${id}/messages/delete`, {
      method: 'POST',
      json: { folder: 'INBOX', uids: [top.uid] },
    });
    assert.equal(hardDelete.status, 400, hardDelete.text);
    assert.equal((await api(`/api/accounts/${id}/messages?folder=INBOX&q=Offerte`)).json.total, 1);
    step('endgueltig loeschen ausserhalb des Papierkorbs -> 400, Mail bleibt erhalten');

    const stored = app.ctx.store.getAccount(id)!;
    await app.ctx.imap.moveMessage(stored, 'INBOX', top.uid, sentFolder);
    assert.equal((await api(`/api/accounts/${id}/messages?folder=INBOX&q=Offerte`)).json.total, 0);
    assert.equal(
      (await api(`/api/accounts/${id}/messages?folder=${encodeURIComponent(sentFolder)}&q=Offerte`)).json.total,
      3,
    );
    step('Verschieben in einen beschreibbaren Ordner');

    const pause = await api(`/api/accounts/${id}`, { method: 'PATCH', json: { enabled: false } });
    assert.equal(pause.json.account.enabled, false);
    assert.equal((await api(`/api/accounts/${id}/folders`)).status, 409);
    const resume = await api(`/api/accounts/${id}`, { method: 'PATCH', json: { enabled: true } });
    assert.equal(resume.json.account.enabled, true);
    assert.equal((await api(`/api/accounts/${id}/folders`)).status, 200);
    step('Pausieren und Aktivieren ohne erneute Eingabe der Zugangsdaten');

    // Verbindung serverseitig kappen: die naechste Anfrage muss sich selbst erholen.
    app.ctx.imap.drop(id);
    assert.equal((await api(`/api/accounts/${id}/folders`)).status, 200);
    step('neue Verbindung nach Abbruch');

    assert.equal((await api(`/api/accounts/${id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await api(`/api/accounts/${id}/folders`)).status, 404);
    step('Konto entfernt');
    console.log('\nAlle Integrationsschritte bestanden.');
  } finally {
    await app.close();
    await new Promise<void>((resolve) => smtp.close(() => resolve()));
    pymap.kill();
  }
}

main().catch((err) => {
  console.error('FEHLER:', err);
  process.exitCode = 1;
});
