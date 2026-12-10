import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { buildDriveSortPrompt, parseDriveSort } from '../ai/driveSort.js';
import { cleanName, DRIVE_ROOT, splitFolderPath, withExtension } from '../drive/googleDrive.js';
import { describeMailError, HttpError } from '../errors.js';
import type { CachedMessage } from '../mail/imap.js';
import type { StoredAccount } from '../store.js';
import { attachmentName, isEmbeddedPart, plainText } from './mail.js';

const sourceSchema = z.object({
  accountId: z.string().min(1).max(100),
  folder: z.string().min(1).max(500),
  uid: z.number().int().positive(),
});

const saveSchema = sourceSchema.extend({
  /** Ordner unterhalb von "Mail-Studio", z. B. "Rechnungen/2026/Swisscom". Leer = direkt im Hauptordner. */
  path: z.string().max(400),
  items: z
    .array(z.object({ index: z.number().int().min(0).max(500), name: z.string().max(200) }))
    .min(1)
    .max(20),
});

/** Hoechstens so viel wird in einem Aufruf hochgeladen (Mails sind ohnehin auf 50 MB begrenzt). */
const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;

export function driveRoutes(ctx: AppContext): Router {
  const router = Router();
  const { store, drive } = ctx;

  async function loadMail(body: z.infer<typeof sourceSchema>): Promise<{ acc: StoredAccount; msg: CachedMessage }> {
    const acc = store.getAccount(body.accountId);
    if (!acc) throw new HttpError(404, 'Konto nicht gefunden.');
    if (acc.enabled === false) throw new HttpError(409, 'Dieses Konto ist pausiert.');
    try {
      return { acc, msg: await ctx.imap.getMessage(acc, body.folder, body.uid) };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(502, describeMailError(err));
    }
  }

  function requireConnected(): void {
    if (!drive.isConfigured()) throw new HttpError(400, 'Google Drive ist auf dem Server nicht eingerichtet.');
    if (!store.getDrive()) throw new HttpError(409, 'Google Drive ist nicht verbunden. Unter „Konten“ verbinden.');
  }

  router.get('/status', (_req, res) => {
    const conn = store.getDrive();
    res.json({
      configured: drive.isConfigured(),
      connected: Boolean(conn),
      email: conn?.email ?? null,
      root: DRIVE_ROOT,
      recentFolders: store.driveRecentFolders().slice(0, 15),
    });
  });

  router.delete('/', async (_req, res) => {
    await drive.disconnect();
    res.json({ ok: true });
  });

  // Vorschlag fuer Ordner und Dateinamen. Ohne Claude: Absender/Jahr und Originalnamen.
  router.post('/suggest', async (req, res) => {
    const body = sourceSchema.parse(req.body);
    const { msg } = await loadMail(body);
    const p = msg.parsed;
    const attachments = p.attachments.flatMap((a, index) =>
      isEmbeddedPart(a)
        ? []
        : [{ index, filename: attachmentName(p, index), contentType: a.contentType || '', size: a.content.length }],
    );
    const from = p.from?.value[0];
    const senderName = cleanName(from?.name || from?.address?.split('@')[1] || 'Unbekannt', 60);
    const year = String((p.date ?? new Date()).getFullYear());
    // subject/from/original/size: damit die Sammel-Ansicht die Mail nicht zusaetzlich laden muss.
    const mailInfo = { subject: p.subject ?? '', from: from?.name || from?.address || '' };
    const fallback = {
      ...mailInfo,
      folder: `${senderName}/${year}`,
      files: attachments.map((a) => ({ index: a.index, name: a.filename, original: a.filename, size: a.size })),
      byClaude: false,
    };
    // Ohne Anhang gibt es nichts vorzuschlagen: leere Liste statt Fehler, damit die Sammel-Ansicht
    // „kein Anhang“ sicher von einem echten Fehler unterscheiden kann.
    if (attachments.length === 0 || !ctx.ai.isConfigured()) {
      res.json(fallback);
      return;
    }

    const prompt = buildDriveSortPrompt({
      subject: p.subject ?? '',
      from: p.from?.text ?? '',
      date: p.date ? p.date.toISOString().slice(0, 10) : '',
      excerpt: plainText(p).slice(0, 1200),
      attachments: attachments.map(({ index, filename, contentType }) => ({ index, filename, contentType })),
      recentFolders: store.driveRecentFolders().slice(0, 25),
    });
    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const answer = await ctx.ai.run(prompt, controller.signal);
    const parsed = parseDriveSort(
      answer,
      attachments.map((a) => a.index),
    );
    if (!parsed) {
      res.json(fallback);
      return;
    }
    const names = new Map(parsed.files.map((f) => [f.index, f.name]));
    res.json({
      ...mailInfo,
      folder: splitFolderPath(parsed.folder).join('/') || fallback.folder,
      files: attachments.map((a) => ({
        index: a.index,
        name: withExtension(names.get(a.index) ?? a.filename, a.filename),
        original: a.filename,
        size: a.size,
      })),
      byClaude: true,
    });
  });

  router.post('/save', async (req, res) => {
    requireConnected();
    const body = saveSchema.parse(req.body);
    const { msg } = await loadMail(body);
    const atts = msg.parsed.attachments;
    const chosen = body.items.map((item) => {
      const att = atts[item.index];
      if (!att) throw new HttpError(404, `Anhang ${item.index + 1} nicht gefunden.`);
      return { item, att };
    });
    const total = chosen.reduce((sum, c) => sum + c.att.content.length, 0);
    if (total > MAX_UPLOAD_BYTES) throw new HttpError(413, 'Zusammen größer als 60 MB.');

    const segments = splitFolderPath(body.path);
    const folderId = await drive.ensureFolder(segments);
    const saved = [];
    for (const { item, att } of chosen) {
      const original = attachmentName(msg.parsed, item.index);
      const upload = await drive.upload(
        folderId,
        withExtension(item.name, original),
        att.contentType || 'application/octet-stream',
        att.content,
      );
      saved.push({ index: item.index, ...upload });
    }
    if (segments.length) store.rememberDriveFolder(segments.join('/'));
    // Fuer die gruene Markierung in der Mailliste; Message-ID statt UID, weil dieselbe Mail in mehreren Ordnern liegt.
    if (msg.parsed.messageId) store.markDriveSaved(body.accountId, msg.parsed.messageId);
    res.json({ folder: [DRIVE_ROOT, ...segments].join('/'), files: saved });
  });

  return router;
}
