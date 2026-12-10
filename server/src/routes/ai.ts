import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import {
  AI_ACTIONS,
  buildPrompt,
  selectAttachments,
  splitSubject,
  type AiMail,
  type AttachmentSelection,
} from '../ai/claude.js';
import { buildDigestPrompt, parseDigest } from '../ai/digest.js';
import { htmlToPlainText } from '../mail/sanitize.js';
import { describeMailError, HttpError } from '../errors.js';
import { attachmentName, plainText } from './mail.js';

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

function formatAddresses(value: { text?: string } | { text?: string }[] | undefined): string {
  if (!value) return '';
  return (Array.isArray(value) ? value : [value]).map((v) => v.text ?? '').join(', ');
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
      const source = body.source;
      let msg;
      try {
        msg = await ctx.imap.getMessage(account, source.folder, source.uid);
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(502, describeMailError(err));
      }
      const p = msg.parsed;
      mail = {
        subject: p.subject ?? '',
        from: formatAddresses(p.from),
        to: formatAddresses(p.to),
        date: p.date ? p.date.toISOString() : '',
        text: plainText(p),
        attachmentNames: p.attachments.flatMap((a, i) => (a.related === true ? [] : [attachmentName(p, i)])),
      };
      if (body.includeAttachments || body.action === 'attachments') {
        selection = selectAttachments(
          p.attachments.map((a, i) => ({
            filename: attachmentName(p, i),
            contentType: a.contentType || 'application/octet-stream',
            size: a.size,
            content: a.content,
            inline: a.related === true,
          })),
        );
      }
    }

    const prompt = buildPrompt(body, mail, selection.blocks, {
      name: account.fromName,
      email: account.email,
    });

    // Bricht der Browser ab (Abbrechen-Knopf, Tab zu), wird auch die API-Anfrage beendet.
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const text = await ctx.ai.run(prompt, controller.signal);
    if (body.action === 'compose') {
      const { subject, body: mailText } = splitSubject(text);
      res.json({ text: mailText, subject, usedAttachments: selection.used, skippedAttachments: selection.skipped });
      return;
    }
    res.json({ text, subject: null, usedAttachments: selection.used, skippedAttachments: selection.skipped });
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
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const answer = await ctx.ai.run(prompt, controller.signal);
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
