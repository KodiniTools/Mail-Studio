import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppContext } from '../app.js';
import { invoiceWarnings, normalizeIban, senderKey } from '../ai/invoice.js';
import { HttpError } from '../errors.js';
import { MAX_INVOICES, type StoredInvoice } from '../store.js';

const warningSchema = z.object({ level: z.enum(['danger', 'warn']), text: z.string().max(600) });

const saveSchema = z.object({
  accountId: z.string().min(1).max(100),
  folder: z.string().min(1).max(500),
  uid: z.number().int().positive(),
  sender: z.object({ name: z.string().max(200), address: z.string().max(320) }),
  subject: z.string().max(500),
  creditor: z.string().trim().max(200),
  amount: z.number().nonnegative().max(1e10).nullable(),
  currency: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Waehrung als Code, z. B. CHF')
    .transform((v) => v.toUpperCase()),
  iban: z
    .string()
    .max(60)
    .transform(normalizeIban)
    .refine((v) => v === '' || /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v), 'Ungueltige IBAN'),
  reference: z.string().trim().max(140),
  dueDate: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/, 'Datum als JJJJ-MM-TT'),
  invoiceNumber: z.string().trim().max(80),
  /** Warnungen vom Auslesen (Betrugsverdacht, mehrere IBAN); der Server prueft zusaetzlich selbst. */
  warnings: z.array(warningSchema).max(20).default([]),
});

const patchSchema = z.object({ status: z.enum(['open', 'paid']) });

export function invoiceRoutes(ctx: AppContext): Router {
  const router = Router();
  const { store } = ctx;

  router.get('/', (_req, res) => {
    res.json({ invoices: store.listInvoices() });
  });

  // Speichert eine (ggf. von Hand korrigierte) Rechnung. Dieselbe Mail ersetzt den alten Eintrag.
  router.post('/', (req, res) => {
    const body = saveSchema.parse(req.body);
    if (!store.getAccount(body.accountId)) throw new HttpError(404, 'Konto nicht gefunden.');
    const all = store.listInvoices();
    const existing = all.find((i) => i.accountId === body.accountId && i.folder === body.folder && i.uid === body.uid);
    if (!existing && all.length >= MAX_INVOICES) {
      throw new HttpError(409, `Höchstens ${MAX_INVOICES} Rechnungen. Bitte bezahlte löschen.`);
    }

    // Eigene Pruefung gegen die gespeicherten IBAN desselben Absenders, unabhaengig vom Browser.
    const key = body.sender.address ? senderKey(body.sender.address) : '';
    const knownIbans = key
      ? all.filter((i) => i !== existing && i.iban && senderKey(i.sender.address) === key).map((i) => i.iban)
      : [];
    const serverWarnings = invoiceWarnings(
      {
        isInvoice: true,
        creditor: body.creditor,
        creditorCountry: '',
        amount: body.amount,
        currency: body.currency,
        iban: body.iban,
        ibansFound: body.iban ? [{ iban: body.iban, source: 'anhang' }] : [],
        reference: body.reference,
        dueDate: body.dueDate,
        invoiceNumber: body.invoiceNumber,
        suspicious: false,
        suspiciousReason: '',
      },
      knownIbans,
    );
    const warnings = [...body.warnings, ...serverWarnings].filter(
      (w, idx, list) => list.findIndex((o) => o.text === w.text) === idx,
    );

    const invoice: StoredInvoice = {
      id: existing?.id ?? randomUUID(),
      accountId: body.accountId,
      folder: body.folder,
      uid: body.uid,
      sender: body.sender,
      subject: body.subject,
      creditor: body.creditor,
      amount: body.amount,
      currency: body.currency,
      iban: body.iban,
      reference: body.reference,
      dueDate: body.dueDate,
      invoiceNumber: body.invoiceNumber,
      warnings,
      status: existing?.status ?? 'open',
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      ...(existing?.paidAt ? { paidAt: existing.paidAt } : {}),
    };
    store.saveInvoice(invoice);
    res.status(existing ? 200 : 201).json({ invoice });
  });

  router.patch('/:invoiceId', (req, res) => {
    const body = patchSchema.parse(req.body);
    const invoice = store.getInvoice(String(req.params.invoiceId));
    if (!invoice) throw new HttpError(404, 'Rechnung nicht gefunden.');
    invoice.status = body.status;
    if (body.status === 'paid') invoice.paidAt = new Date().toISOString();
    else delete invoice.paidAt;
    store.saveInvoice(invoice);
    res.json({ invoice });
  });

  router.delete('/:invoiceId', (req, res) => {
    if (!store.deleteInvoice(String(req.params.invoiceId))) throw new HttpError(404, 'Rechnung nicht gefunden.');
    res.json({ ok: true });
  });

  return router;
}
