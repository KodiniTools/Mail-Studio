import { ClaudeRunner, type AiRunner } from './ai/claude.js';
import type { AppContext } from './app.js';
import type { AppConfig } from './config.js';
import { HttpError } from './errors.js';
import { ImapService, type MailAuth } from './mail/imap.js';
import { GoogleDrive } from './drive/googleDrive.js';
import { MicrosoftOAuth } from './mail/oauthMicrosoft.js';
import { Store, type StoredAccount } from './store.js';

/** Verdrahtet alle Dienste. Tests koennen einzelne Teile ueber overrides ersetzen. */
export function createContext(
  config: AppConfig,
  overrides: { ai?: AiRunner; driveFetch?: typeof fetch } = {},
): AppContext {
  const store = new Store(config.dataDir, config.masterKey);
  const msOauth = new MicrosoftOAuth(config, store);

  const resolveAuth = async (account: StoredAccount): Promise<MailAuth> => {
    if (account.provider === 'microsoft') {
      return { user: account.user, accessToken: await msOauth.accessTokenFor(account) };
    }
    const secret = store.readSecret(account);
    if (secret.type !== 'password') throw new HttpError(500, 'Konto hat keine Passwort-Zugangsdaten.');
    return { user: account.user, pass: secret.pass };
  };

  const imap = new ImapService({ resolveAuth, tlsInsecure: config.mailTlsInsecure });
  const ai = overrides.ai ?? new ClaudeRunner(config.anthropicApiKey, config.anthropicModel);
  const drive = new GoogleDrive(config, store, overrides.driveFetch);
  return { config, store, imap, msOauth, ai, resolveAuth, drive };
}
