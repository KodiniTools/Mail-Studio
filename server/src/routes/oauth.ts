import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { AppContext } from '../app.js';
import { describeMailError, HttpError } from '../errors.js';
import { testImapLogin } from '../mail/imap.js';
import { PRESETS } from '../mail/providers.js';
import { requireAuth } from '../session.js';
import type { StoredAccount } from '../store.js';

export function oauthRoutes(ctx: AppContext): Router {
  const router = Router();
  const { store, config, msOauth, drive } = ctx;

  const appUrl = (params: Record<string, string>): string => {
    const base = config.baseUrl.href.endsWith('/') ? config.baseUrl.href : `${config.baseUrl.href}/`;
    return `${base}#/accounts?${new URLSearchParams(params).toString()}`;
  };

  // Start nur fuer angemeldete Nutzer (Navigation innerhalb der App, Cookie wird gesendet).
  router.get('/microsoft/start', requireAuth(config, store), (req, res) => {
    const label = typeof req.query.label === 'string' ? req.query.label.trim().slice(0, 60) : '';
    res.redirect(msOauth.start(label));
  });

  // Der Ruecksprung kommt von Microsoft, daher ohne SameSite=Strict-Cookie.
  // Abgesichert ueber den einmaligen, serverseitig gespeicherten state-Wert plus PKCE.
  router.get('/microsoft/callback', async (req, res) => {
    const { state, code, error, error_description: description } = req.query;
    try {
      if (typeof error === 'string') {
        throw new HttpError(400, typeof description === 'string' ? description.split('\n')[0]! : error);
      }
      if (typeof state !== 'string' || typeof code !== 'string') {
        throw new HttpError(400, 'Unvollstaendige Antwort von Microsoft.');
      }
      const result = await msOauth.finish(state, code);
      const sameAddress = store.listAccounts().filter((a) => a.email === result.email);
      if (sameAddress.some((a) => a.provider !== 'microsoft')) {
        throw new HttpError(
          409,
          `${result.email} ist bereits als anderes Konto (Gmail oder eigenes Postfach) verbunden. Dieses zuerst entfernen.`,
        );
      }
      const existing = sameAddress[0];
      const account: StoredAccount = {
        id: existing?.id ?? randomUUID(),
        label: existing?.label ?? result.label,
        email: result.email,
        fromName: existing?.fromName ?? '',
        signature: existing?.signature ?? '',
        provider: 'microsoft',
        user: result.email,
        imap: PRESETS.microsoft.imap,
        smtp: PRESETS.microsoft.smtp,
        secretEnc: store.encryptSecret({ type: 'oauth', refreshToken: result.refreshToken }),
        createdAt: existing?.createdAt ?? new Date().toISOString(),
        enabled: true,
      };
      store.saveAccount(account);
      msOauth.forget(account.id);
      ctx.imap.drop(account.id);
      try {
        await testImapLogin(account.imap, await ctx.resolveAuth(account), config.mailTlsInsecure);
      } catch (err) {
        res.redirect(
          appUrl({
            ms: 'warn',
            msg: `Konto gespeichert, aber IMAP-Anmeldung fehlgeschlagen: ${describeMailError(err)}`,
          }),
        );
        return;
      }
      res.redirect(appUrl({ ms: 'ok', msg: result.email }));
    } catch (err) {
      const msg = err instanceof HttpError ? err.message : 'Unerwarteter Fehler bei der Microsoft-Anmeldung.';
      if (!(err instanceof HttpError)) console.error('[oauth]', err);
      res.redirect(appUrl({ ms: 'error', msg }));
    }
  });

  // Google Drive verbinden (eine Verbindung fuer die ganze App).
  router.get('/google/start', requireAuth(config, store), (_req, res) => {
    res.redirect(drive.start());
  });

  router.get('/google/callback', async (req, res) => {
    const { state, code, error } = req.query;
    try {
      if (typeof error === 'string') {
        throw new HttpError(400, error === 'access_denied' ? 'Zugriff auf Google Drive abgelehnt.' : error);
      }
      if (typeof state !== 'string' || typeof code !== 'string') {
        throw new HttpError(400, 'Unvollstaendige Antwort von Google.');
      }
      const result = await drive.finish(state, code);
      res.redirect(appUrl({ drive: 'ok', msg: result.email }));
    } catch (err) {
      const msg = err instanceof HttpError ? err.message : 'Unerwarteter Fehler bei der Google-Anmeldung.';
      if (!(err instanceof HttpError)) console.error('[oauth/google]', err);
      res.redirect(appUrl({ drive: 'error', msg }));
    }
  });

  return router;
}
