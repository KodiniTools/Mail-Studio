import { createHash } from 'node:crypto';
import type { AppConfig } from '../config.js';
import { randomToken } from '../crypto.js';
import { HttpError } from '../errors.js';
import { emailFromIdToken } from '../mail/oauthMicrosoft.js';
import type { Store } from '../store.js';

/**
 * drive.file: Mail-Studio sieht in Google Drive nur Dateien und Ordner, die es selbst angelegt hat.
 * Der Rest des Drives bleibt unsichtbar.
 */
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SCOPES = ['openid', 'email', DRIVE_SCOPE].join(' ');
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const DRIVE_ROOT = 'Mail-Studio';

const PENDING_TTL_MS = 10 * 60 * 1000;
const HTTP_TIMEOUT_MS = 20_000;
const UPLOAD_TIMEOUT_MS = 120_000;

interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  id_token?: string;
  expires_in: number;
  /** Tatsaechlich erteilte Bereiche, durch Leerzeichen getrennt. */
  scope?: string;
}

export interface DriveUpload {
  id: string;
  name: string;
  webViewLink: string;
}

/** Ungueltige Zeichen in Ordner- und Dateinamen entfernen, Laenge begrenzen. */
export function cleanName(value: string, max = 120): string {
  return (
    value
      // eslint-disable-next-line no-control-regex -- Steuerzeichen sind in Dateinamen unzulaessig
      .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+/, '')
      .slice(0, max)
      .trim()
  );
}

/** "Rechnungen / 2026 /Swisscom" -> ["Rechnungen", "2026", "Swisscom"]; hoechstens 4 Ebenen, ohne "..". */
export function splitFolderPath(path: string): string[] {
  return path
    .split('/')
    .map((p) => cleanName(p, 80))
    .filter((p) => p && p !== '.' && p !== '..')
    .slice(0, 4);
}

/** Behaelt die Endung der Originaldatei, falls der neue Name keine (oder eine andere) hat. */
export function withExtension(name: string, original: string): string {
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(original)?.[0] ?? '';
  const clean = cleanName(name) || cleanName(original) || 'Anhang';
  if (!ext || clean.toLowerCase().endsWith(ext.toLowerCase())) return clean;
  return `${clean.replace(/\.[A-Za-z0-9]{1,8}$/, '')}${ext}`;
}

/** Literal fuer die Drive-Suchsprache: Backslash und Apostroph escapen. */
function q(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

export class GoogleDrive {
  private readonly pending = new Map<string, { verifier: string; createdAt: number }>();
  private token: { accessToken: string; expiresAt: number } | null = null;
  private refreshing: Promise<string> | null = null;
  /** Ordnerpfad -> Drive-ID, damit nicht jeder Upload neu sucht. */
  private readonly folderIds = new Map<string, string>();

  constructor(
    private readonly config: AppConfig,
    private readonly store: Store,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.config.google.clientId && this.config.google.clientSecret);
  }

  get redirectUri(): string {
    const base = this.config.baseUrl.href.endsWith('/') ? this.config.baseUrl.href : `${this.config.baseUrl.href}/`;
    return new URL('api/oauth/google/callback', base).toString();
  }

  /** Adresse der Google-Anmeldeseite (PKCE + einmaliger state). */
  start(): string {
    if (!this.isConfigured()) {
      throw new HttpError(400, 'Google Drive ist nicht eingerichtet (GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET).');
    }
    const now = Date.now();
    for (const [key, p] of this.pending) if (now - p.createdAt > PENDING_TTL_MS) this.pending.delete(key);
    const state = randomToken(24);
    const verifier = randomToken(48);
    this.pending.set(state, { verifier, createdAt: now });
    const url = new URL(AUTH_URL);
    url.searchParams.set('client_id', this.config.google.clientId);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('redirect_uri', this.redirectUri);
    url.searchParams.set('scope', SCOPES);
    url.searchParams.set('state', state);
    url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
    url.searchParams.set('code_challenge_method', 'S256');
    // offline + consent: nur so liefert Google ein Refresh-Token.
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent select_account');
    url.searchParams.set('include_granted_scopes', 'true');
    return url.toString();
  }

  async finish(state: string, code: string): Promise<{ email: string }> {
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
    // Google zeigt den Drive-Zugriff als abwaehlbares Kaestchen: ohne Haken fehlt der Bereich im Token.
    if (!(token.scope ?? '').split(/\s+/).includes(DRIVE_SCOPE)) {
      throw new HttpError(
        403,
        'Google hat den Zugriff auf Drive nicht erteilt. Bitte erneut verbinden und auf der Google-Seite das Kästchen für Google Drive anhaken.',
      );
    }
    if (!token.refresh_token)
      throw new HttpError(502, 'Google hat kein Refresh-Token geliefert. Bitte erneut verbinden.');
    const email = emailFromIdToken(token.id_token);
    if (!email) throw new HttpError(502, 'E-Mail-Adresse konnte nicht aus der Google-Antwort gelesen werden.');
    this.store.setDrive({
      email,
      refreshTokenEnc: this.store.encryptValue(token.refresh_token),
      connectedAt: new Date().toISOString(),
    });
    this.token = { accessToken: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
    this.folderIds.clear();
    return { email };
  }

  /** Trennt die Verbindung und widerruft das Token bei Google (Fehler dabei sind egal). */
  async disconnect(): Promise<void> {
    const drive = this.store.getDrive();
    this.store.clearDrive();
    this.token = null;
    this.folderIds.clear();
    if (!drive) return;
    try {
      await this.fetchImpl(REVOKE_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: this.store.decryptValue(drive.refreshTokenEnc) }),
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch {
      /* Verbindung ist lokal getrennt; Google laesst ungenutzte Tokens ohnehin verfallen. */
    }
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - Date.now() > 60_000) return this.token.accessToken;
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async refresh(): Promise<string> {
    const drive = this.store.getDrive();
    if (!drive) throw new HttpError(409, 'Google Drive ist nicht verbunden. Unter „Konten“ verbinden.');
    const token = await this.requestToken({
      grant_type: 'refresh_token',
      refresh_token: this.store.decryptValue(drive.refreshTokenEnc),
    });
    this.token = { accessToken: token.access_token, expiresAt: Date.now() + token.expires_in * 1000 };
    return token.access_token;
  }

  private async requestToken(params: Record<string, string>): Promise<TokenResponse> {
    const body = new URLSearchParams({
      client_id: this.config.google.clientId,
      client_secret: this.config.google.clientSecret,
      ...params,
    });
    let res: Response;
    try {
      res = await this.fetchImpl(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
      });
    } catch {
      throw new HttpError(502, 'Google-Anmeldedienst nicht erreichbar.');
    }
    const json = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & {
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !json.access_token || typeof json.expires_in !== 'number') {
      if (json.error === 'invalid_grant') {
        throw new HttpError(
          409,
          'Die Google-Drive-Verbindung ist abgelaufen oder wurde widerrufen. Bitte neu verbinden.',
        );
      }
      throw new HttpError(
        502,
        `Google-Anmeldung fehlgeschlagen: ${json.error_description ?? json.error ?? res.status}`,
      );
    }
    return json as TokenResponse;
  }

  /** Aufruf der Drive-API mit Token; ein 401 fuehrt zu genau einem Token-Neubezug. */
  private async api(url: string, init: RequestInit = {}, timeoutMs = HTTP_TIMEOUT_MS): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      const headers = new Headers(init.headers);
      headers.set('authorization', `Bearer ${await this.accessToken()}`);
      let res: Response;
      try {
        res = await this.fetchImpl(url, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        throw new HttpError(502, 'Google Drive nicht erreichbar.');
      }
      if (res.status === 401 && attempt === 0) {
        this.token = null;
        continue;
      }
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        if (res.status === 403 && /storage quota/i.test(json.error?.message ?? '')) {
          throw new HttpError(507, 'Google Drive ist voll.');
        }
        throw new HttpError(502, `Google Drive: ${json.error?.message ?? `HTTP ${res.status}`}`);
      }
      return res;
    }
  }

  private async findChild(parentId: string, name: string, folder: boolean): Promise<string | null> {
    const query = [
      `name = ${q(name)}`,
      `${q(parentId)} in parents`,
      'trashed = false',
      folder ? `mimeType = '${FOLDER_MIME}'` : `mimeType != '${FOLDER_MIME}'`,
    ].join(' and ');
    const url = new URL(FILES_URL);
    url.searchParams.set('q', query);
    url.searchParams.set('fields', 'files(id)');
    url.searchParams.set('pageSize', '1');
    url.searchParams.set('spaces', 'drive');
    const res = await this.api(url.toString());
    const json = (await res.json()) as { files?: { id: string }[] };
    return json.files?.[0]?.id ?? null;
  }

  private async createFolder(parentId: string, name: string): Promise<string> {
    const res = await this.api(`${FILES_URL}?fields=id`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
    });
    return ((await res.json()) as { id: string }).id;
  }

  /** Legt "Mail-Studio/<segmente>" an, soweit noch nicht vorhanden, und liefert die ID des letzten Ordners. */
  async ensureFolder(segments: string[]): Promise<string> {
    let parent = 'root';
    const full = [DRIVE_ROOT, ...segments];
    for (let i = 0; i < full.length; i += 1) {
      const key = full.slice(0, i + 1).join('/');
      const cached = this.folderIds.get(key);
      if (cached) {
        parent = cached;
        continue;
      }
      const name = full[i]!;
      const id = (await this.findChild(parent, name, true)) ?? (await this.createFolder(parent, name));
      this.folderIds.set(key, id);
      parent = id;
    }
    return parent;
  }

  /** Freier Dateiname im Ordner: "Rechnung.pdf", sonst "Rechnung (2).pdf" usw. */
  private async freeName(folderId: string, name: string): Promise<string> {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    for (let n = 1; n <= 50; n += 1) {
      const candidate = n === 1 ? name : `${stem} (${n})${ext}`;
      if (!(await this.findChild(folderId, candidate, false))) return candidate;
    }
    return `${stem} (${Date.now()})${ext}`;
  }

  /** Laedt eine Datei hoch (resumable: ein Aufruf fuer Metadaten, einer fuer den Inhalt). */
  async upload(folderId: string, name: string, mimeType: string, content: Buffer): Promise<DriveUpload> {
    const finalName = await this.freeName(folderId, name);
    const init = await this.api(`${UPLOAD_URL}?uploadType=resumable&fields=id,name,webViewLink`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'x-upload-content-type': mimeType,
        'x-upload-content-length': String(content.length),
      },
      body: JSON.stringify({ name: finalName, parents: [folderId] }),
    });
    const location = init.headers.get('location');
    if (!location || !location.startsWith('https://www.googleapis.com/')) {
      throw new HttpError(502, 'Google Drive hat keine Upload-Adresse geliefert.');
    }
    const res = await this.api(
      location,
      { method: 'PUT', headers: { 'content-type': mimeType }, body: new Uint8Array(content) },
      UPLOAD_TIMEOUT_MS,
    );
    const json = (await res.json()) as Partial<DriveUpload>;
    if (!json.id) throw new HttpError(502, 'Google Drive hat den Upload nicht bestaetigt.');
    return {
      id: json.id,
      name: json.name ?? finalName,
      webViewLink: json.webViewLink ?? `https://drive.google.com/file/d/${json.id}/view`,
    };
  }
}
