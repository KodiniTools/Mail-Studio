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

/** Rechnung in der Liste „Zu zahlen“. Verweist auf die Mail, aus der sie stammt. */
export interface StoredInvoice {
  id: string;
  accountId: string;
  folder: string;
  uid: number;
  sender: { name: string; address: string };
  subject: string;
  creditor: string;
  amount: number | null;
  currency: string;
  iban: string;
  reference: string;
  /** YYYY-MM-DD oder leer. */
  dueDate: string;
  invoiceNumber: string;
  /** Warnungen zum Zeitpunkt des Auslesens, damit sie in der Liste sichtbar bleiben. */
  warnings: { level: 'danger' | 'warn'; text: string }[];
  status: 'open' | 'paid';
  createdAt: string;
  paidAt?: string;
}

/** Obergrenze, damit store.json nicht unbegrenzt waechst. */
export const MAX_INVOICES = 2000;

interface StoreFile {
  version: 1;
  auth: AuthData | null;
  accounts: StoredAccount[];
  /** Fehlt in aelteren Dateien. */
  invoices?: StoredInvoice[];
  /** Beim Nachfassen als erledigt markiert: "kontoId\u0000Message-ID". Fehlt in aelteren Dateien. */
  followupDismissed?: string[];
  /** Verbindung zu Google Drive (eine fuer die ganze App). */
  drive?: DriveConnection | null;
  /** Zuletzt genutzte Drive-Ordner, damit Claude gleich sortiert. Neueste zuerst. */
  driveRecentFolders?: string[];
  /** Mails, deren Anhaenge in Drive gespeichert wurden: "<accountId>\u0000<Message-ID>". */
  driveSaved?: string[];
}

export interface DriveConnection {
  email: string;
  /** Refresh-Token, AES-256-GCM-verschluesselt. */
  refreshTokenEnc: string;
  connectedAt: string;
}

/** Obergrenze der erledigten Nachfass-Eintraege; die aeltesten fallen weg. */
export const MAX_DISMISSED = 2000;
/** Message-ID ohne spitze Klammern: IMAP-Envelope und mailparser liefern sie nicht immer gleich. */
export function normalizeMessageId(id: string): string {
  return id.trim().replace(/^<|>$/g, '');
}

/** Aelteste Eintraege fallen heraus; reicht fuer mehrere Jahre. */
const MAX_DRIVE_SAVED = 5000;

const EMPTY: StoreFile = { version: 1, auth: null, accounts: [], invoices: [], followupDismissed: [] };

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
    return {
      version: 1,
      auth: raw.auth ?? null,
      accounts: raw.accounts,
      invoices: Array.isArray(raw.invoices) ? raw.invoices : [],
      followupDismissed: Array.isArray(raw.followupDismissed) ? raw.followupDismissed : [],
      drive: raw.drive ?? null,
      driveRecentFolders: Array.isArray(raw.driveRecentFolders) ? raw.driveRecentFolders : [],
      driveSaved: Array.isArray(raw.driveSaved) ? raw.driveSaved : [],
    };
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
    // Rechnungen eines entfernten Kontos verweisen auf Mails, die nicht mehr erreichbar sind.
    this.data.invoices = (this.data.invoices ?? []).filter((i) => i.accountId !== id);
    this.data.followupDismissed = (this.data.followupDismissed ?? []).filter((k) => !k.startsWith(`${id}\u0000`));
    this.data.driveSaved = (this.data.driveSaved ?? []).filter((k) => !k.startsWith(`${id}\u0000`));
    this.persist();
    return true;
  }

  listInvoices(): StoredInvoice[] {
    return (this.data.invoices ?? []).map((i) => structuredClone(i));
  }

  getInvoice(id: string): StoredInvoice | undefined {
    const found = (this.data.invoices ?? []).find((i) => i.id === id);
    return found ? structuredClone(found) : undefined;
  }

  /** Neu anlegen oder ersetzen (gleiche id). */
  saveInvoice(invoice: StoredInvoice): void {
    const list = (this.data.invoices ??= []);
    const idx = list.findIndex((i) => i.id === invoice.id);
    if (idx >= 0) list[idx] = structuredClone(invoice);
    else {
      if (list.length >= MAX_INVOICES) throw new Error('Rechnungsliste voll');
      list.push(structuredClone(invoice));
    }
    this.persist();
  }

  deleteInvoice(id: string): boolean {
    const list = this.data.invoices ?? [];
    const next = list.filter((i) => i.id !== id);
    if (next.length === list.length) return false;
    this.data.invoices = next;
    this.persist();
    return true;
  }

  /** Message-IDs, die beim Nachfassen fuer dieses Konto als erledigt gelten. */
  dismissedFollowups(accountId: string): Set<string> {
    const prefix = `${accountId}\u0000`;
    return new Set(
      (this.data.followupDismissed ?? []).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)),
    );
  }

  dismissFollowup(accountId: string, messageId: string): void {
    const key = `${accountId}\u0000${messageId}`;
    const list = (this.data.followupDismissed ??= []);
    if (list.includes(key)) return;
    list.push(key);
    if (list.length > MAX_DISMISSED) list.splice(0, list.length - MAX_DISMISSED);
    this.persist();
  }

  getDrive(): DriveConnection | null {
    return this.data.drive ? { ...this.data.drive } : null;
  }

  setDrive(drive: DriveConnection): void {
    this.data.drive = { ...drive };
    this.persist();
  }

  clearDrive(): void {
    this.data.drive = null;
    this.persist();
  }

  driveRecentFolders(): string[] {
    return [...(this.data.driveRecentFolders ?? [])];
  }

  /** Merkt sich einen genutzten Ordner (hoechstens 40, neueste zuerst). */
  rememberDriveFolder(path: string): void {
    const list = (this.data.driveRecentFolders ?? []).filter((p) => p !== path);
    this.data.driveRecentFolders = [path, ...list].slice(0, 40);
    this.persist();
  }

  /** Message-IDs (normalisiert) dieses Kontos, deren Anhaenge bereits in Drive liegen. */
  driveSavedIds(accountId: string): Set<string> {
    const prefix = `${accountId}\u0000`;
    return new Set((this.data.driveSaved ?? []).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)));
  }

  markDriveSaved(accountId: string, messageId: string): void {
    const key = `${accountId}\u0000${normalizeMessageId(messageId)}`;
    const list = (this.data.driveSaved ??= []);
    if (list.includes(key)) return;
    list.push(key);
    if (list.length > MAX_DRIVE_SAVED) list.splice(0, list.length - MAX_DRIVE_SAVED);
    this.persist();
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
