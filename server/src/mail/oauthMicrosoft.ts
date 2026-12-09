import { createHash } from 'node:crypto';
import type { AppConfig } from '../config.js';
import { randomToken } from '../crypto.js';
import { HttpError } from '../errors.js';
import type { Store, StoredAccount } from '../store.js';

const SCOPES = [
  'openid',
  'email',
  'profile',
  'offline_access',
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'https://outlook.office.com/SMTP.Send',
].join(' ');

const PENDING_TTL_MS = 10 * 60 * 1000;
const HTTP_TIMEOUT_MS = 15_000;

interface Pending {
  verifier: string;
  label: string;
  createdAt: number;
}

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
}

export interface OAuthResult {
  email: string;
  label: string;
  refreshToken: string;
}

export class MicrosoftOAuth {
  private readonly pending = new Map<string, Pending>();
  private readonly tokens = new Map<string, { accessToken: string; expiresAt: number }>();
  /** Laufende Erneuerungen pro Konto: parallele Anfragen teilen sich eine, damit Microsoft nur einmal rotiert. */
  private readonly refreshing = new Map<string, Promise<string>>();

  constructor(
    private readonly config: AppConfig,
    private readonly store: Store,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.config.ms.clientId && this.config.ms.clientSecret);
  }

  get redirectUri(): string {
    return new URL('api/oauth/microsoft/callback', this.withSlash(this.config.baseUrl)).toString();
  }

  private withSlash(url: URL): string {
    return url.href.endsWith('/') ? url.href : `${url.href}/`;
  }

  private endpoint(kind: 'authorize' | 'token'): string {
    return `https://login.microsoftonline.com/${encodeURIComponent(this.config.ms.tenant)}/oauth2/v2.0/${kind}`;
  }

  /** Startet den Ablauf und liefert die Adresse der Microsoft-Anmeldeseite. */
  start(label: string): string {
    if (!this.isConfigured())
      throw new HttpError(400, 'Microsoft-Anmeldung ist nicht eingerichtet (MS_CLIENT_ID/MS_CLIENT_SECRET).');
    const now = Date.now();
    for (const [key, p] of this.pending) {
      if (now - p.createdAt > PENDING_TTL_MS) this.pending.delete(key);
    }
    const state = randomToken(24);
    const verifier = randomToken(48);
    this.pending.set(state, { verifier, label, createdAt: now });
    const url = new URL(this.endpoint('authorize'));
    url.searchParams.set('client_id', this.config.ms.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('response_mode', 'query');
    url.searchParams.set('scope', SCOPES);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('prompt', 'select_account');
    return url.toString();
  }

  async finish(state: string, code: string): Promise<OAuthResult> {
    const pending = this.pending.get(state);
    this.pending.delete(state);
    if (!pending || Date.now() - pending.createdAt > PENDING_TTL_MS) {
      throw new HttpError(400, 'Anmeldevorgang abgelaufen oder unbekannt. Bitte erneut starten.');
    }
    const token = await this.requestToken({
      grant_type: 'authorization_code',
      code,
      redirect_uri: this.redirectUri,
      code_verifier: pending.verifier,
    });
    if (!token.refresh_token) throw new HttpError(502, 'Microsoft hat kein Refresh-Token geliefert.');
    const email = emailFromIdToken(token.id_token);
    if (!email) throw new HttpError(502, 'E-Mail-Adresse konnte nicht aus der Microsoft-Antwort gelesen werden.');
    return { email, label: pending.label || email, refreshToken: token.refresh_token };
  }

  /** Liefert ein gueltiges Access-Token und erneuert es bei Bedarf. */
  async accessTokenFor(account: StoredAccount): Promise<string> {
    const cached = this.tokens.get(account.id);
    if (cached && cached.expiresAt - Date.now() > 60_000) return cached.accessToken;
    const running = this.refreshing.get(account.id);
    if (running) return running;
    const refresh = this.refresh(account).finally(() => {
      if (this.refreshing.get(account.id) === refresh) this.refreshing.delete(account.id);
    });
    this.refreshing.set(account.id, refresh);
    return refresh;
  }

  private async refresh(account: StoredAccount): Promise<string> {
    // Frisch aus dem Store lesen: ein vorheriger Refresh kann das Token bereits rotiert haben.
    const secret = this.store.readSecret(this.store.getAccount(account.id) ?? account);
    if (secret.type !== 'oauth') throw new HttpError(500, 'Konto hat keine OAuth-Zugangsdaten');
    const token = await this.requestToken({
      grant_type: 'refresh_token',
      refresh_token: secret.refreshToken,
    });
    if (token.refresh_token && token.refresh_token !== secret.refreshToken) {
      // Microsoft rotiert Refresh-Tokens: das neue sofort sichern.
      const fresh = this.store.getAccount(account.id);
      if (fresh) {
        this.store.saveAccount({
          ...fresh,
          secretEnc: this.store.encryptSecret({ type: 'oauth', refreshToken: token.refresh_token }),
        });
      }
    }
    this.tokens.set(account.id, {
      accessToken: token.access_token,
      expiresAt: Date.now() + token.expires_in * 1000,
    });
    return token.access_token;
  }

  forget(accountId: string): void {
    this.tokens.delete(accountId);
    this.refreshing.delete(accountId);
  }

  private async requestToken(params: Record<string, string>): Promise<TokenResponse> {
    const body = new URLSearchParams({
      client_id: this.config.ms.clientId,
      client_secret: this.config.ms.clientSecret,
      scope: SCOPES,
      ...params,
    });
    let res: Response;
    try {
      res = await this.fetchImpl(this.endpoint('token'), {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch {
      throw new HttpError(502, 'Microsoft-Anmeldedienst nicht erreichbar.');
    }
    const json = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & {
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !json.access_token || typeof json.expires_in !== 'number') {
      const reason = json.error_description?.split('\n')[0] ?? json.error ?? `HTTP ${res.status}`;
      throw new HttpError(
        502,
        `Microsoft-Anmeldung fehlgeschlagen: ${reason}. Falls das Konto lange nicht genutzt wurde, bitte neu verbinden.`,
      );
    }
    return json as TokenResponse;
  }
}

/** Das id_token kommt direkt per TLS vom Token-Endpunkt, daher keine Signaturpruefung noetig. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  const payload = idToken?.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: string;
      preferred_username?: string;
    };
    const value = claims.email ?? claims.preferred_username;
    return value && value.includes('@') ? value.toLowerCase() : null;
  } catch {
    return null;
  }
}
