import type { AddressInfo } from 'node:net';
import { simpleParser } from 'mailparser';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildMail, sendBuiltMail, verifySmtp } from '../src/mail/smtp.js';
import type { StoredAccount } from '../src/store.js';

interface Received {
  from: string;
  to: string[];
  raw: string;
}

const received: Received[] = [];
let server: SMTPServer;
let account: StoredAccount;

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: false,
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth(auth, _session, cb) {
      if (auth.username === 'ich@example.com' && auth.password === 'pw') cb(null, { user: 'ich' });
      else cb(new Error('Invalid login'));
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        received.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : '',
          to: session.envelope.rcptTo.map((r) => r.address),
          raw: Buffer.concat(chunks).toString('utf8'),
        });
        cb();
      });
    },
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.server.address() as AddressInfo).port;
  account = {
    id: 'a',
    label: 'Test',
    email: 'ich@example.com',
    fromName: 'Dinko Ramić',
    signature: '',
    provider: 'imap',
    user: 'ich@example.com',
    imap: { host: '127.0.0.1', port: 1, secure: false },
    smtp: { host: '127.0.0.1', port, secure: false },
    secretEnc: '',
    createdAt: '',
  };
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('SMTP-Versand', () => {
  it('prueft Zugangsdaten', async () => {
    await expect(verifySmtp(account, { user: 'ich@example.com', pass: 'pw' }, true)).resolves.toBeUndefined();
    await expect(verifySmtp(account, { user: 'ich@example.com', pass: 'falsch' }, true)).rejects.toMatchObject({
      code: 'EAUTH',
    });
  });

  it('sendet Antwort mit Anhang; BCC nur im Umschlag, nicht im Kopf', async () => {
    const built = await buildMail(account, {
      to: ['kunde@example.org'],
      cc: ['kopie@example.org'],
      bcc: ['geheim@example.org'],
      subject: 'Re: Angebot für Zürich',
      text: 'Grüezi\n\nanbei die Unterlagen.',
      inReplyTo: '<orig@example.org>',
      references: ['<alt@example.org>', '<orig@example.org>'],
      attachments: [{ filename: 'übersicht.txt', contentType: 'text/plain', content: Buffer.from('Inhalt') }],
    });
    expect(built.recipients).toEqual(['kunde@example.org', 'kopie@example.org', 'geheim@example.org']);
    await sendBuiltMail(account, { user: 'ich@example.com', pass: 'pw' }, built, true);

    const mail = received.at(-1)!;
    expect(mail.from).toBe('ich@example.com');
    expect(mail.to).toEqual(['kunde@example.org', 'kopie@example.org', 'geheim@example.org']);
    expect(mail.raw).not.toContain('geheim@example.org');

    const parsed = await simpleParser(mail.raw);
    expect(parsed.subject).toBe('Re: Angebot für Zürich');
    expect(parsed.from?.value[0]).toEqual({ name: 'Dinko Ramić', address: 'ich@example.com' });
    expect(parsed.messageId).toBe(built.messageId);
    expect(parsed.inReplyTo).toBe('<orig@example.org>');
    expect(parsed.references).toEqual(['<alt@example.org>', '<orig@example.org>']);
    expect(parsed.text?.trim()).toBe('Grüezi\n\nanbei die Unterlagen.');
    expect(parsed.attachments[0]?.filename).toBe('übersicht.txt');
    expect(parsed.attachments[0]?.content.toString()).toBe('Inhalt');
  });

  it('sendet gestaltete Mail mit Text- und HTML-Fassung und eingebettetem Logo', async () => {
    const logo = Buffer.from('iVBORw0KGgo=', 'base64');
    const built = await buildMail(account, {
      to: ['kunde@example.org'],
      cc: [],
      bcc: [],
      subject: 'Offerte',
      text: 'Ihre Offerte',
      html: '<p>Ihre Offerte</p><img src="cid:brand-logo@mail-studio">',
      inlineImages: [{ cid: 'brand-logo@mail-studio', contentType: 'image/png', content: logo }],
      attachments: [],
    });
    await sendBuiltMail(account, { user: 'ich@example.com', pass: 'pw' }, built, true);
    const parsed = await simpleParser(received.at(-1)!.raw, { keepCidLinks: true });
    expect(parsed.text?.trim()).toBe('Ihre Offerte');
    expect(parsed.html).toContain('cid:brand-logo@mail-studio');
    const img = parsed.attachments.find((a) => a.cid === 'brand-logo@mail-studio');
    expect(img?.contentType).toBe('image/png');
    expect(img?.related).toBe(true);
  });

  it('ohne TLS wird im Normalbetrieb nicht gesendet', async () => {
    const built = await buildMail(account, {
      to: ['x@example.org'],
      cc: [],
      bcc: [],
      subject: 's',
      text: 't',
      attachments: [],
    });
    await expect(sendBuiltMail(account, { user: 'ich@example.com', pass: 'pw' }, built, false)).rejects.toThrow();
  });
});
