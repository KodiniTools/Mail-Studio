import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import type { StoredAccount } from '../store.js';
import type { MailAuth } from './imap.js';

export interface OutgoingAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

/** Im HTML per cid: eingebundenes Bild, z. B. das Logo. */
export interface InlineImage {
  cid: string;
  contentType: string;
  content: Buffer;
}

export interface OutgoingMail {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  /** Optionale gestaltete Fassung; text bleibt die Textfassung. */
  html?: string;
  inlineImages?: InlineImage[];
  inReplyTo?: string;
  references?: string[];
  attachments: OutgoingAttachment[];
}

export interface BuiltMail {
  raw: Buffer;
  messageId: string;
  recipients: string[];
}

/** Baut die fertige MIME-Nachricht. Dieselben Bytes gehen an SMTP und in den Gesendet-Ordner. */
export async function buildMail(account: StoredAccount, mail: OutgoingMail): Promise<BuiltMail> {
  const domain = account.email.split('@')[1] ?? 'localhost';
  const messageId = `<${randomUUID()}@${domain}>`;
  const composer = new MailComposer({
    from: account.fromName ? { name: account.fromName, address: account.email } : account.email,
    to: mail.to,
    cc: mail.cc.length ? mail.cc : undefined,
    bcc: mail.bcc.length ? mail.bcc : undefined,
    subject: mail.subject,
    text: mail.text,
    html: mail.html,
    messageId,
    inReplyTo: mail.inReplyTo,
    references: mail.references?.length ? mail.references : undefined,
    attachments: [
      ...mail.attachments.map((a) => ({
        filename: a.filename,
        contentType: a.contentType,
        content: a.content,
      })),
      ...(mail.html ? (mail.inlineImages ?? []) : []).map((img) => ({
        cid: img.cid,
        filename:
          img.contentType === 'image/png' ? 'logo.png' : img.contentType === 'image/gif' ? 'logo.gif' : 'logo.jpg',
        contentType: img.contentType,
        content: img.content,
        contentDisposition: 'inline' as const,
      })),
    ],
  });
  const raw = await new Promise<Buffer>((resolve, reject) => {
    composer.compile().build((err, message) => (err ? reject(err) : resolve(message)));
  });
  const recipients = [...new Set([...mail.to, ...mail.cc, ...mail.bcc].map((r) => r.toLowerCase()))];
  return { raw, messageId, recipients };
}

function transportFor(account: StoredAccount, auth: MailAuth, tlsInsecure: boolean) {
  return nodemailer.createTransport({
    host: account.smtp.host,
    port: account.smtp.port,
    secure: account.smtp.secure,
    requireTLS: !account.smtp.secure && !tlsInsecure,
    auth:
      'pass' in auth
        ? { user: auth.user, pass: auth.pass }
        : { type: 'OAuth2', user: auth.user, accessToken: auth.accessToken },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 120_000,
    ...(tlsInsecure ? { tls: { rejectUnauthorized: false } } : {}),
  });
}

export async function verifySmtp(account: StoredAccount, auth: MailAuth, tlsInsecure: boolean): Promise<void> {
  const transport = transportFor(account, auth, tlsInsecure);
  try {
    await transport.verify();
  } finally {
    transport.close();
  }
}

export async function sendBuiltMail(
  account: StoredAccount,
  auth: MailAuth,
  built: BuiltMail,
  tlsInsecure: boolean,
): Promise<void> {
  const transport = transportFor(account, auth, tlsInsecure);
  try {
    await transport.sendMail({
      envelope: { from: account.email, to: built.recipients },
      raw: built.raw,
    });
  } finally {
    transport.close();
  }
}
