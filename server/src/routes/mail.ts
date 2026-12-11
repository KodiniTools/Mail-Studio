import { Router, type Request } from 'express';
import type { AddressObject, ParsedMail } from 'mailparser';
import multer from 'multer';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { describeMailError, HttpError } from '../errors.js';
import type { AddressInfo, CachedMessage } from '../mail/imap.js';
import {
  defaultDesign,
  LOGO_CID,
  markupToPlain,
  parseLogo,
  renderBrandedHtml,
  type MailDesign,
} from '../mail/branded.js';
import { htmlToPlainText, sanitizeMailHtml } from '../mail/sanitize.js';
import { buildMail, sendBuiltMail, type OutgoingAttachment } from '../mail/smtp.js';
import { normalizeMessageId, type StoredAccount } from '../store.js';
import { designSchema } from './accounts.js';
import { findUnanswered } from '../mail/followup.js';

const MAX_OUTGOING_BYTES = 25 * 1024 * 1024;

const followupQuery = z.object({
  /** Erst nach so vielen Tagen ohne Antwort nachfassen. */
  days: z.coerce.number().int().min(1).max(60).default(5),
  /** So weit zurueck werden gesendete Mails betrachtet. */
  within: z.coerce.number().int().min(7).max(180).default(60),
});

const previewSchema = z.object({
  body: z.string().max(500_000),
  quoted: z.string().max(500_000).default(''),
  /** Noch nicht gespeichertes Design, z. B. aus der Konten-Seite. */
  design: designSchema.optional(),
});

export function designOf(acc: StoredAccount): MailDesign {
  return acc.design ?? defaultDesign(acc.fromName || acc.label);
}

const folderSchema = z.string().min(1).max(500);
const uidSchema = z.coerce.number().int().positive();
/** Mehrfachauswahl: hoechstens 500 UIDs pro Anfrage, doppelte werden entfernt. */
const uidListSchema = z
  .array(z.number().int().positive())
  .min(1)
  .max(500)
  .transform((list) => [...new Set(list)]);

const listQuery = z.object({
  folder: folderSchema.default('INBOX'),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(40),
  q: z.string().trim().max(200).optional(),
});

const sendSchema = z.object({
  to: z.array(z.email()).max(50),
  cc: z.array(z.email()).max(50).default([]),
  bcc: z.array(z.email()).max(50).default([]),
  subject: z.string().max(998).default(''),
  text: z.string().max(500_000),
  mode: z.enum(['new', 'reply', 'forward']).default('new'),
  original: z.object({ folder: folderSchema, uid: z.number().int().positive() }).optional(),
  forwardAttachments: z.boolean().default(false),
  /** Gesetzt = zusaetzlich gestaltete HTML-Fassung mit dem Design des Kontos senden. */
  styled: z.object({ body: z.string().max(500_000), quoted: z.string().max(500_000).default('') }).optional(),
});

function addresses(obj: AddressObject | AddressObject[] | undefined): AddressInfo[] {
  if (!obj) return [];
  const list = Array.isArray(obj) ? obj : [obj];
  return list.flatMap((o) => o.value.flatMap((v) => (v.address ? [{ name: v.name ?? '', address: v.address }] : [])));
}

/**
 * Eingebettet (z. B. Logo in der Signatur) statt echter Anhang. mailparser markiert jeden Teil mit
 * Content-ID unterhalb von multipart/related als "related", auch PDFs: manche Absender verpacken
 * Rechnungen so. Als eingebettet gelten deshalb nur Bilder; alles andere bleibt ein Anhang.
 */
export function isEmbeddedPart(a: { related?: boolean; contentType?: string }): boolean {
  return a.related === true && (a.contentType ?? '').toLowerCase().startsWith('image/');
}

export function attachmentName(parsed: ParsedMail, index: number): string {
  return parsed.attachments[index]?.filename || `anhang-${index + 1}`;
}

export function plainText(parsed: ParsedMail): string {
  if (parsed.text?.trim()) return parsed.text;
  return typeof parsed.html === 'string' ? htmlToPlainText(parsed.html) : '';
}

function toDetail(msg: CachedMessage, folder: string, uid: number, allowRemoteImages: boolean) {
  const { parsed, flags } = msg;
  const sanitized =
    typeof parsed.html === 'string' && parsed.html.trim() ? sanitizeMailHtml(parsed.html, { allowRemoteImages }) : null;
  const references = parsed.references
    ? Array.isArray(parsed.references)
      ? parsed.references
      : [parsed.references]
    : [];
  return {
    uid,
    folder,
    subject: parsed.subject ?? '(kein Betreff)',
    from: addresses(parsed.from)[0] ?? null,
    to: addresses(parsed.to),
    cc: addresses(parsed.cc),
    replyTo: addresses(parsed.replyTo),
    date: parsed.date ? parsed.date.toISOString() : null,
    messageId: parsed.messageId ?? null,
    references,
    html: sanitized?.html ?? null,
    blockedImages: sanitized?.blockedImages ?? 0,
    text: plainText(parsed),
    seen: flags.has('\\Seen'),
    flagged: flags.has('\\Flagged'),
    answered: flags.has('\\Answered'),
    attachments: parsed.attachments.map((a, index) => ({
      index,
      filename: attachmentName(parsed, index),
      contentType: a.contentType || 'application/octet-stream',
      size: a.size,
      inline: isEmbeddedPart(a),
    })),
  };
}

export function mailRoutes(ctx: AppContext): Router {
  const router = Router({ mergeParams: true });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024, files: 10, fieldSize: 2 * 1024 * 1024 },
  });

  function account(req: Request): StoredAccount {
    const found = ctx.store.getAccount(String(req.params.id));
    if (!found) throw new HttpError(404, 'Konto nicht gefunden.');
    if (found.enabled === false)
      throw new HttpError(409, 'Dieses Konto ist pausiert. Unter „Konten“ wieder aktivieren.');
    return found;
  }

  /** Fehler der Mailserver in verstaendliche 502-Antworten uebersetzen. */
  async function mailCall<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, describeMailError(err));
    }
  }

  router.get('/folders', async (req, res) => {
    const acc = account(req);
    res.json({ folders: await mailCall(() => ctx.imap.listFolders(acc)) });
  });

  // Nachfassen: gesendete Mails ohne Antwort. Liest nur Kopfdaten aus Gesendet und Posteingang.
  router.get('/followups', async (req, res) => {
    const acc = account(req);
    const q = followupQuery.parse(req.query);
    const now = new Date();
    const src = await mailCall(() => ctx.imap.followupSources(acc, q.within, now));
    const items = findUnanswered(src.sent, src.received, {
      ownEmail: acc.email,
      minDays: q.days,
      now,
      dismissed: ctx.store.dismissedFollowups(acc.id),
    });
    res.json({ sentFolder: src.sentFolder, items: items.slice(0, 100) });
  });

  router.post('/followups/dismiss', (req, res) => {
    const acc = account(req);
    const body = z.object({ messageId: z.string().min(3).max(998) }).parse(req.body);
    ctx.store.dismissFollowup(acc.id, body.messageId);
    res.json({ ok: true });
  });

  router.get('/messages', async (req, res) => {
    const acc = account(req);
    const q = listQuery.parse(req.query);
    const page = await mailCall(() => ctx.imap.listMessages(acc, q.folder, q.page, q.pageSize, q.q || undefined));
    const saved = ctx.store.driveSavedIds(acc.id);
    res.json({
      ...page,
      items: page.items.map((m) => ({
        ...m,
        driveSaved: m.messageId !== null && saved.has(normalizeMessageId(m.messageId)),
      })),
    });
  });

  router.get('/messages/:uid', async (req, res) => {
    const acc = account(req);
    const uid = uidSchema.parse(req.params.uid);
    const folder = folderSchema.parse(req.query.folder);
    const msg = await mailCall(() => ctx.imap.getMessage(acc, folder, uid));
    res.json({ message: toDetail(msg, folder, uid, req.query.images === '1') });
  });

  router.get('/messages/:uid/attachments/:index', async (req, res) => {
    const acc = account(req);
    const uid = uidSchema.parse(req.params.uid);
    const index = z.coerce.number().int().min(0).parse(req.params.index);
    const folder = folderSchema.parse(req.query.folder);
    const msg = await mailCall(() => ctx.imap.getMessage(acc, folder, uid));
    const att = msg.parsed.attachments[index];
    if (!att) throw new HttpError(404, 'Anhang nicht gefunden.');
    // Immer als Download und ohne echten Typ ausliefern: der Browser soll Anhaenge
    // nie im Kontext der App rendern. Die Vorschau erzeugt das Frontend gezielt selbst.
    res.attachment(attachmentName(msg.parsed, index));
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(att.content);
  });

  router.post('/messages/:uid/seen', async (req, res) => {
    const acc = account(req);
    const uid = uidSchema.parse(req.params.uid);
    const body = z.object({ folder: folderSchema, seen: z.boolean() }).parse(req.body);
    await mailCall(() => ctx.imap.setFlag(acc, body.folder, uid, '\\Seen', body.seen));
    res.json({ ok: true });
  });

  router.post('/messages/:uid/trash', async (req, res) => {
    const acc = account(req);
    const uid = uidSchema.parse(req.params.uid);
    const body = z.object({ folder: folderSchema }).parse(req.body);
    await mailCall(() => ctx.imap.moveToTrash(acc, body.folder, uid));
    res.json({ ok: true });
  });

  router.post('/messages/trash', async (req, res) => {
    const acc = account(req);
    const body = z.object({ folder: folderSchema, uids: uidListSchema }).parse(req.body);
    await mailCall(() => ctx.imap.trashMessages(acc, body.folder, body.uids));
    res.json({ ok: true, count: body.uids.length });
  });

  // Endgueltig loeschen: nur im Papierkorb (prueft ImapService).
  router.post('/messages/delete', async (req, res) => {
    const acc = account(req);
    const body = z.object({ folder: folderSchema, uids: uidListSchema }).parse(req.body);
    await mailCall(() => ctx.imap.deleteMessages(acc, body.folder, body.uids));
    res.json({ ok: true, count: body.uids.length });
  });

  router.post('/trash/empty', async (req, res) => {
    const acc = account(req);
    const count = await mailCall(() => ctx.imap.emptyTrash(acc));
    res.json({ ok: true, count });
  });

  router.post('/messages/move', async (req, res) => {
    const acc = account(req);
    const body = z.object({ folder: folderSchema, uids: uidListSchema, destination: folderSchema }).parse(req.body);
    await mailCall(() => ctx.imap.moveMessages(acc, body.folder, body.uids, body.destination));
    res.json({ ok: true, count: body.uids.length });
  });

  router.post('/preview', (req, res) => {
    const acc = account(req);
    const body = previewSchema.parse(req.body);
    const design = body.design ?? designOf(acc);
    // In der Vorschau steht das Logo direkt als data:-URL im HTML.
    res.json({ html: renderBrandedHtml(body.body, body.quoted, design, parseLogo(design.logo) ? design.logo : null) });
  });

  router.post('/send', upload.array('attachments', 10), async (req, res) => {
    const acc = account(req);
    let payload: unknown;
    try {
      const raw = (req.body as { payload?: unknown }).payload;
      payload = JSON.parse(typeof raw === 'string' ? raw : '');
    } catch {
      throw new HttpError(400, 'Feld "payload" fehlt oder ist kein JSON.');
    }
    const body = sendSchema.parse(payload);
    if (body.to.length + body.cc.length + body.bcc.length === 0) {
      throw new HttpError(400, 'Mindestens ein Empfaenger wird benoetigt.');
    }
    if (body.mode !== 'new' && !body.original) {
      throw new HttpError(400, 'Fuer Antworten und Weiterleitungen fehlt der Bezug zur Ursprungsmail.');
    }

    const files = (req.files as Express.Multer.File[] | undefined) ?? [];
    const attachments: OutgoingAttachment[] = files.map((f) => ({
      // multer liefert Dateinamen als latin1; Umlaute zurueckwandeln.
      filename: Buffer.from(f.originalname, 'latin1').toString('utf8'),
      contentType: f.mimetype || 'application/octet-stream',
      content: f.buffer,
    }));

    let inReplyTo: string | undefined;
    let references: string[] | undefined;
    if (body.original) {
      const original = await mailCall(() => ctx.imap.getMessage(acc, body.original!.folder, body.original!.uid));
      const p = original.parsed;
      if (body.mode === 'reply' && p.messageId) {
        const prev = p.references ? (Array.isArray(p.references) ? p.references : [p.references]) : [];
        inReplyTo = p.messageId;
        references = [...prev, p.messageId];
      }
      if (body.mode === 'forward' && body.forwardAttachments) {
        p.attachments.forEach((a, index) => {
          if (isEmbeddedPart(a)) return;
          attachments.push({
            filename: attachmentName(p, index),
            contentType: a.contentType || 'application/octet-stream',
            content: a.content,
          });
        });
      }
    }

    const totalBytes = attachments.reduce((sum, a) => sum + a.content.length, 0);
    if (totalBytes > MAX_OUTGOING_BYTES) {
      throw new HttpError(413, 'Anhaenge sind zusammen groesser als 25 MB.');
    }

    let html: string | undefined;
    let inlineImages: { cid: string; contentType: string; content: Buffer }[] = [];
    if (body.styled) {
      const design = designOf(acc);
      const logo = parseLogo(design.logo);
      html = renderBrandedHtml(body.styled.body, body.styled.quoted, design, logo ? `cid:${LOGO_CID}` : null);
      if (logo) inlineImages = [{ cid: LOGO_CID, ...logo }];
    }

    const built = await buildMail(acc, {
      to: body.to,
      cc: body.cc,
      bcc: body.bcc,
      subject: body.subject,
      text: body.styled ? markupToPlain(body.text) : body.text,
      html,
      inlineImages,
      inReplyTo,
      references,
      attachments,
    });
    const auth = await ctx.resolveAuth(acc);
    await mailCall(() => sendBuiltMail(acc, auth, built, ctx.config.mailTlsInsecure));

    // Ab hier ist die Mail verschickt: Folgefehler duerfen den Erfolg nicht mehr kippen.
    let savedToSent = true;
    let warning: string | null = null;
    if (acc.provider === 'imap') {
      // Gmail und Microsoft legen per SMTP gesendete Mails selbst unter "Gesendet" ab.
      try {
        savedToSent = await ctx.imap.appendToSent(acc, built.raw);
        if (!savedToSent) warning = 'Gesendet, aber kein Gesendet-Ordner auf dem Server gefunden.';
      } catch (err) {
        savedToSent = false;
        warning = `Gesendet, aber Ablage im Gesendet-Ordner fehlgeschlagen: ${describeMailError(err)}`;
      }
    }
    if (body.mode === 'reply' && body.original) {
      await ctx.imap.setFlag(acc, body.original.folder, body.original.uid, '\\Answered', true).catch(() => undefined);
    }
    res.json({ ok: true, messageId: built.messageId, savedToSent, warning });
  });

  return router;
}
