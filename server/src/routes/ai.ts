import { Router, type Response } from 'express';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import type { StoredAccount } from '../store.js';
import {
  AI_ACTIONS,
  buildPrompt,
  selectAttachments,
  splitSubject,
  type AiMail,
  type AttachmentSelection,
} from '../ai/claude.js';
import { buildDigestPrompt, parseDigest } from '../ai/digest.js';
import { buildEventsPrompt, parseEvents } from '../ai/events.js';
import { buildInvoicePrompt, invoiceWarnings, parseInvoice, senderKey } from '../ai/invoice.js';
import { htmlToPlainText } from '../mail/sanitize.js';
import { describeMailError, HttpError } from '../errors.js';
import { attachmentName, isEmbeddedPart, plainText } from './mail.js';

const schema = z.object({
  action: z.enum(AI_ACTIONS),
  accountId: z.string().min(1).max(100),
  source: z.object({ folder: z.string().min(1).max(500), uid: z.number().int().positive() }).optional(),
  instruction: z.string().max(4000).optional(),
  draft: z.string().max(100_000).optional(),
  language: z.string().trim().max(40).optional(),
  tone: z.string().trim().max(60).optional(),
  recipients: z.string().trim().max(500).optional(),
  includeAttachments: z.boolean().default(false),
});

const digestSchema = z.object({
  accountId: z.string().min(1).max(100),
  folder: z.string().min(1).max(500).default('INBOX'),
  limit: z.number().int().min(1).max(30).default(15),
});

/** Pro Mail gehen hoechstens so viele Zeichen Text an Claude. */
const DIGEST_CHARS_PER_MAIL = 1500;

const sourceSchema = z.object({
  accountId: z.string().min(1).max(100),
  folder: z.string().min(1).max(500),
  uid: z.number().int().positive(),
});

function formatAddresses(value: { text?: string } | { text?: string }[] | undefined): string {
  if (!value) return '';
  return (Array.isArray(value) ? value : [value]).map((v) => v.text ?? '').join(', ');
}

/** Laedt eine Mail fuer Claude, auf Wunsch mit den lesbaren Anhaengen. */
async function loadSource(
  ctx: AppContext,
  account: StoredAccount,
  folder: string,
  uid: number,
  withAttachments: boolean,
): Promise<{ mail: AiMail; selection: AttachmentSelection; sender: { name: string; address: string } }> {
  let msg;
  try {
    msg = await ctx.imap.getMessage(account, folder, uid);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(502, describeMailError(err));
  }
  const p = msg.parsed;
  const mail: AiMail = {
    subject: p.subject ?? '',
    from: formatAddresses(p.from),
    to: formatAddresses(p.to),
    date: p.date ? p.date.toISOString() : '',
    text: plainText(p),
    attachmentNames: p.attachments.flatMap((a, i) => (isEmbeddedPart(a) ? [] : [attachmentName(p, i)])),
  };
  const selection: AttachmentSelection = withAttachments
    ? selectAttachments(
        p.attachments.map((a, i) => ({
          filename: attachmentName(p, i),
          contentType: a.contentType || 'application/octet-stream',
          size: a.size,
          content: a.content,
          inline: isEmbeddedPart(a),
        })),
      )
    : { blocks: [], used: [], skipped: [] };
  const first = p.from?.value[0];
  return { mail, selection, sender: { name: first?.name ?? '', address: first?.address ?? '' } };
}

/** Heutiges Datum in der Zeitzone des Nutzers (Server laeuft oft in UTC). */
export function today(now: Date = new Date(), timeZone = 'Europe/Zurich'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Bricht der Browser ab (Abbrechen-Knopf, Tab zu), wird auch die API-Anfrage beendet. */
function abortOnClose(res: Response): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}

export function aiRoutes(ctx: AppContext): Router {
  const router = Router();

  router.post('/process', async (req, res) => {
    const body = schema.parse(req.body);
    const account = ctx.store.getAccount(body.accountId);
    if (!account) throw new HttpError(404, 'Konto nicht gefunden.');
    if (account.enabled === false) throw new HttpError(409, 'Dieses Konto ist pausiert.');
    if (!ctx.ai.isConfigured()) throw new HttpError(400, 'ANTHROPIC_API_KEY ist nicht gesetzt.');

    let mail: AiMail | null = null;
    let selection: AttachmentSelection = { blocks: [], used: [], skipped: [] };
    if (body.source) {
      const loaded = await loadSource(
        ctx,
        account,
        body.source.folder,
        body.source.uid,
        body.includeAttachments || body.action === 'attachments',
      );
      mail = loaded.mail;
      selection = loaded.selection;
    }

    const prompt = buildPrompt(body, mail, selection.blocks, {
      name: account.fromName,
      email: account.email,
    });

    const text = await ctx.ai.run(prompt, abortOnClose(res));
    if (body.action === 'compose') {
      const { subject, body: mailText } = splitSubject(text);
      res.json({ text: mailText, subject, usedAttachments: selection.used, skippedAttachments: selection.skipped });
      return;
    }
    res.json({ text, subject: null, usedAttachments: selection.used, skippedAttachments: selection.skipped });
  });

  // Zahlungsangaben aus einer Mail samt Anhaengen auslesen. Speichert nichts.
  router.post('/invoice', async (req, res) => {
    const body = sourceSchema.parse(req.body);
    const account = ctx.store.getAccount(body.accountId);
    if (!account) throw new HttpError(404, 'Konto nicht gefunden.');
    if (account.enabled === false) throw new HttpError(409, 'Dieses Konto ist pausiert.');
    if (!ctx.ai.isConfigured()) throw new HttpError(400, 'ANTHROPIC_API_KEY ist nicht gesetzt.');

    const { mail, selection, sender } = await loadSource(ctx, account, body.folder, body.uid, true);
    const prompt = buildInvoicePrompt(mail, selection.blocks, { name: account.fromName, email: account.email });
    const answer = await ctx.ai.run(prompt, abortOnClose(res));
    const invoice = parseInvoice(answer);
    if (!invoice) throw new HttpError(502, 'Claude hat kein auswertbares Ergebnis geliefert. Bitte erneut versuchen.');

    // Vergleich mit frueher gespeicherten Rechnungen desselben Absenders (nicht derselben Mail).
    const key = sender.address ? senderKey(sender.address) : '';
    const knownIbans = key
      ? ctx.store
          .listInvoices()
          .filter((i) => i.iban && senderKey(i.sender.address) === key)
          .filter((i) => !(i.accountId === account.id && i.folder === body.folder && i.uid === body.uid))
          .map((i) => i.iban)
      : [];
    const existing = ctx.store
      .listInvoices()
      .find((i) => i.accountId === account.id && i.folder === body.folder && i.uid === body.uid);
    res.json({
      invoice,
      warnings: invoiceWarnings(invoice, knownIbans),
      sender,
      subject: mail.subject,
      usedAttachments: selection.used,
      skippedAttachments: selection.skipped,
      savedId: existing?.id ?? null,
    });
  });

  // Termine und Fristen aus einer Mail samt Anhaengen. Der Kalendereintrag entsteht im Browser.
  router.post('/events', async (req, res) => {
    const body = sourceSchema.parse(req.body);
    const account = ctx.store.getAccount(body.accountId);
    if (!account) throw new HttpError(404, 'Konto nicht gefunden.');
    if (account.enabled === false) throw new HttpError(409, 'Dieses Konto ist pausiert.');
    if (!ctx.ai.isConfigured()) throw new HttpError(400, 'ANTHROPIC_API_KEY ist nicht gesetzt.');

    const { mail, selection } = await loadSource(ctx, account, body.folder, body.uid, true);
    const prompt = buildEventsPrompt(mail, selection.blocks, { name: account.fromName, email: account.email }, today());
    const answer = await ctx.ai.run(prompt, abortOnClose(res));
    const events = parseEvents(answer);
    if (!events) throw new HttpError(502, 'Claude hat kein auswertbares Ergebnis geliefert. Bitte erneut versuchen.');
    res.json({ events, subject: mail.subject, usedAttachments: selection.used });
  });

  // Ueberblick ueber die ungelesenen Mails eines Ordners. Die Mails bleiben ungelesen.
  router.post('/digest', async (req, res) => {
    const body = digestSchema.parse(req.body);
    const account = ctx.store.getAccount(body.accountId);
    if (!account) throw new HttpError(404, 'Konto nicht gefunden.');
    if (account.enabled === false) throw new HttpError(409, 'Dieses Konto ist pausiert.');
    if (!ctx.ai.isConfigured()) throw new HttpError(400, 'ANTHROPIC_API_KEY ist nicht gesetzt.');

    let unseen;
    try {
      unseen = await ctx.imap.listUnseenTexts(account, body.folder, body.limit, DIGEST_CHARS_PER_MAIL, htmlToPlainText);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, describeMailError(err));
    }
    if (unseen.items.length === 0) {
      res.json({ totalUnseen: 0, items: [] });
      return;
    }

    const prompt = buildDigestPrompt(
      unseen.items.map((m) => ({
        uid: m.uid,
        subject: m.subject,
        from: m.from ? (m.from.name ? `${m.from.name} <${m.from.address}>` : m.from.address) : '',
        date: m.date,
        text: m.text,
        hasAttachments: m.hasAttachments,
      })),
      { name: account.fromName, email: account.email },
    );
    const answer = await ctx.ai.run(prompt, abortOnClose(res));
    const entries = parseDigest(
      answer,
      unseen.items.map((m) => m.uid),
    );
    if (!entries) throw new HttpError(502, 'Claude hat kein auswertbares Ergebnis geliefert. Bitte erneut versuchen.');

    // Absender, Betreff und Datum kommen vom Mailserver, nie aus der Antwort von Claude.
    const byUid = new Map(unseen.items.map((m) => [m.uid, m]));
    res.json({
      totalUnseen: unseen.total,
      items: entries.map((e) => {
        const m = byUid.get(e.uid)!;
        return { ...e, subject: m.subject, from: m.from, date: m.date, hasAttachments: m.hasAttachments };
      }),
    });
  });

  return router;
}
