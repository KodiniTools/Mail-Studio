import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { AI_ACTIONS, buildPrompt, selectAttachments, type AiMail, type AttachmentSelection } from '../ai/claude.js';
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
  includeAttachments: z.boolean().default(false),
});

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
    res.json({ text, usedAttachments: selection.used, skippedAttachments: selection.skipped });
  });

  return router;
}
