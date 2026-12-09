import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { describeMailError, HttpError } from '../errors.js';
import { HEX_COLOR, LOGO_DATA_URL } from '../mail/branded.js';
import { testImapLogin } from '../mail/imap.js';
import { PRESETS } from '../mail/providers.js';
import { verifySmtp } from '../mail/smtp.js';
import type { StoredAccount } from '../store.js';

const endpointSchema = z.object({
  host: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[a-zA-Z0-9.-]+$/, 'Ungueltiger Hostname'),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
});

const createSchema = z
  .object({
    provider: z.enum(['gmail', 'imap']),
    label: z.string().trim().min(1).max(60),
    email: z.email().max(254),
    fromName: z.string().trim().max(100).default(''),
    signature: z.string().max(2000).default(''),
    user: z.string().trim().max(254).optional(),
    password: z.string().min(1).max(500),
    imap: endpointSchema.optional(),
    smtp: endpointSchema.optional(),
  })
  .refine((v) => v.provider !== 'imap' || (v.imap && v.smtp), {
    message: 'Fuer eigene Postfaecher werden IMAP- und SMTP-Server benoetigt.',
  });

const color = z.string().regex(HEX_COLOR, 'Farbe als #rrggbb angeben');

/** Logo hoechstens ca. 150 KB, damit Mails klein bleiben. */
export const designSchema = z.object({
  brandName: z.string().trim().max(60),
  logo: z
    .string()
    .max(200_000, 'Das Logo ist zu gross (hoechstens 150 KB).')
    .refine((v) => v === '' || LOGO_DATA_URL.test(v), 'Logo muss ein PNG-, JPEG- oder GIF-Bild sein.'),
  headerBg: color,
  headerText: color,
  accent: color,
  text: color,
  background: color,
});

const patchSchema = z.object({
  label: z.string().trim().min(1).max(60).optional(),
  fromName: z.string().trim().max(100).optional(),
  signature: z.string().max(2000).optional(),
  design: designSchema.nullable().optional(),
  password: z.string().min(1).max(500).optional(),
  enabled: z.boolean().optional(),
});

export function publicAccount(a: StoredAccount) {
  return {
    id: a.id,
    label: a.label,
    email: a.email,
    fromName: a.fromName,
    signature: a.signature,
    design: a.design ?? null,
    provider: a.provider,
    user: a.user,
    imap: a.imap,
    smtp: a.smtp,
    createdAt: a.createdAt,
    enabled: a.enabled !== false,
  };
}

export function accountRoutes(ctx: AppContext): Router {
  const router = Router();
  const { store, config } = ctx;

  async function check(account: StoredAccount): Promise<void> {
    const auth = await ctx.resolveAuth(account);
    try {
      await testImapLogin(account.imap, auth, config.mailTlsInsecure);
    } catch (err) {
      throw new HttpError(400, `IMAP: ${describeMailError(err)}`);
    }
    try {
      await verifySmtp(account, auth, config.mailTlsInsecure);
    } catch (err) {
      throw new HttpError(400, `SMTP: ${describeMailError(err)}`);
    }
  }

  router.get('/', (_req, res) => {
    res.json({ accounts: store.listAccounts().map(publicAccount) });
  });

  router.post('/', async (req, res) => {
    const body = createSchema.parse(req.body);
    const email = body.email.toLowerCase();
    if (store.listAccounts().some((a) => a.email === email)) {
      throw new HttpError(409, 'Dieses Postfach ist bereits verbunden.');
    }
    const preset = body.provider === 'gmail' ? PRESETS.gmail : { imap: body.imap!, smtp: body.smtp! };
    const account: StoredAccount = {
      id: randomUUID(),
      label: body.label,
      email,
      fromName: body.fromName,
      signature: body.signature,
      provider: body.provider,
      user: body.user || email,
      imap: preset.imap,
      smtp: preset.smtp,
      // Google zeigt App-Passwoerter mit Leerzeichen an; die gehoeren nicht dazu.
      secretEnc: store.encryptSecret({
        type: 'password',
        pass: body.provider === 'gmail' ? body.password.replace(/\s/g, '') : body.password,
      }),
      createdAt: new Date().toISOString(),
      enabled: true,
    };
    await check(account);
    store.saveAccount(account);
    res.status(201).json({ account: publicAccount(account) });
  });

  router.patch('/:id', async (req, res) => {
    const account = store.getAccount(req.params.id);
    if (!account) throw new HttpError(404, 'Konto nicht gefunden.');
    const body = patchSchema.parse(req.body);
    const next: StoredAccount = {
      ...account,
      label: body.label ?? account.label,
      fromName: body.fromName ?? account.fromName,
      signature: body.signature ?? account.signature,
      enabled: body.enabled ?? account.enabled !== false,
    };
    if (body.enabled === false) {
      // Pausieren: offene Verbindung und zwischengespeicherte Mails sofort verwerfen.
      ctx.imap.drop(account.id);
      ctx.imap.forgetCache(account.id);
    }
    if (body.design === null) delete next.design;
    else if (body.design) next.design = body.design;
    if (body.password !== undefined) {
      if (account.provider === 'microsoft') {
        throw new HttpError(400, 'Microsoft-Konten haben kein Passwort. Bitte neu verbinden.');
      }
      next.secretEnc = store.encryptSecret({
        type: 'password',
        pass: account.provider === 'gmail' ? body.password.replace(/\s/g, '') : body.password,
      });
      await check(next);
      ctx.imap.drop(account.id);
    }
    store.saveAccount(next);
    res.json({ account: publicAccount(next) });
  });

  router.post('/:id/test', async (req, res) => {
    const account = store.getAccount(req.params.id);
    if (!account) throw new HttpError(404, 'Konto nicht gefunden.');
    await check(account);
    res.json({ ok: true });
  });

  router.delete('/:id', (req, res) => {
    const id = req.params.id;
    if (!store.deleteAccount(id)) throw new HttpError(404, 'Konto nicht gefunden.');
    ctx.imap.drop(id);
    ctx.imap.forgetCache(id);
    ctx.msOauth.forget(id);
    res.json({ ok: true });
  });

  return router;
}
