import fs from 'node:fs';
import path from 'node:path';
import { decrypt, encrypt } from './crypto.js';
import type { MailDesign } from './mail/branded.js';

export type Provider = 'gmail' | 'microsoft' | 'imap';

export interface ServerEndpoint {
  host: string;
  port: number;
  /** true = TLS ab Verbindungsaufbau (993/465), false = STARTTLS (587/143). */
  secure: boolean;
}

export type AccountSecret = { type: 'password'; pass: string } | { type: 'oauth'; refreshToken: string };

export interface StoredAccount {
  id: string;
  label: string;
  email: string;
  fromName: string;
  signature: string;
  /** Gestaltung fuer HTML-Mails; fehlt bei aelteren Konten. */
  design?: MailDesign;
  provider: Provider;
  user: string;
  imap: ServerEndpoint;
  smtp: ServerEndpoint;
  /** AccountSecret als JSON, AES-256-GCM-verschluesselt. */
  secretEnc: string;
  createdAt: string;
  /** false = pausiert: Zugangsdaten bleiben gespeichert, das Konto wird nicht abgefragt. Fehlt = aktiv. */
  enabled?: boolean;
}

export interface AuthData {
  passwordHash: string;
  totpSecretEnc: string;
  lastTotpCounter: number;
  /** Wird beim Abmelden erhoeht und macht damit alle alten Sitzungen ungueltig. */
  sessionEpoch: number;
}

interface StoreFile {
  version: 1;
  auth: AuthData | null;
  accounts: StoredAccount[];
}

const EMPTY: StoreFile = { version: 1, auth: null, accounts: [] };

export class Store {
  private readonly file: string;
  private data: StoreFile;

  constructor(
    dataDir: string,
    private readonly masterKey: string,
  ) {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.file = path.join(dataDir, 'store.json');
    this.data = this.read();
  }

  private read(): StoreFile {
    if (!fs.existsSync(this.file)) return structuredClone(EMPTY);
    const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<StoreFile>;
    if (raw.version !== 1 || !Array.isArray(raw.accounts)) {
      throw new Error(`Unbekanntes Format in ${this.file}`);
    }
    return { version: 1, auth: raw.auth ?? null, accounts: raw.accounts };
  }

  /** Atomar: erst temporaere Datei, dann umbenennen. */
  private persist(): void {
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  getAuth(): AuthData | null {
    return this.data.auth ? { ...this.data.auth } : null;
  }

  setAuth(auth: AuthData): void {
    this.data.auth = { ...auth };
    this.persist();
  }

  updateAuth(patch: Partial<AuthData>): void {
    if (!this.data.auth) throw new Error('Kein Login eingerichtet');
    this.data.auth = { ...this.data.auth, ...patch };
    this.persist();
  }

  listAccounts(): StoredAccount[] {
    return this.data.accounts.map((a) => ({ ...a }));
  }

  getAccount(id: string): StoredAccount | undefined {
    const found = this.data.accounts.find((a) => a.id === id);
    return found ? { ...found } : undefined;
  }

  saveAccount(account: StoredAccount): void {
    const idx = this.data.accounts.findIndex((a) => a.id === account.id);
    if (idx >= 0) this.data.accounts[idx] = { ...account };
    else this.data.accounts.push({ ...account });
    this.persist();
  }

  deleteAccount(id: string): boolean {
    const before = this.data.accounts.length;
    this.data.accounts = this.data.accounts.filter((a) => a.id !== id);
    if (this.data.accounts.length === before) return false;
    this.persist();
    return true;
  }

  encryptSecret(secret: AccountSecret): string {
    return encrypt(JSON.stringify(secret), this.masterKey);
  }

  readSecret(account: StoredAccount): AccountSecret {
    return JSON.parse(decrypt(account.secretEnc, this.masterKey)) as AccountSecret;
  }

  encryptValue(value: string): string {
    return encrypt(value, this.masterKey);
  }

  decryptValue(value: string): string {
    return decrypt(value, this.masterKey);
  }
}
