export type Provider = 'gmail' | 'microsoft' | 'imap';

export interface ServerEndpoint {
  host: string;
  port: number;
  secure: boolean;
}

/** Gestaltung ausgehender HTML-Mails, pro Konto. Farben als #rrggbb. */
export interface MailDesign {
  brandName: string;
  /** data:-URL (PNG, JPEG, GIF) oder leer. */
  logo: string;
  headerBg: string;
  headerText: string;
  accent: string;
  text: string;
  background: string;
}

export interface Account {
  id: string;
  label: string;
  email: string;
  fromName: string;
  signature: string;
  /** null = Standard-Design. */
  design: MailDesign | null;
  provider: Provider;
  user: string;
  imap: ServerEndpoint;
  smtp: ServerEndpoint;
  createdAt: string;
  /** false = pausiert: bleibt gespeichert, erscheint aber nicht im Postfach. */
  enabled: boolean;
}

export interface Folder {
  path: string;
  name: string;
  specialUse: string | null;
  selectable: boolean;
  total: number;
  unseen: number;
}

export interface Address {
  name: string;
  address: string;
}

export interface MessageSummary {
  uid: number;
  subject: string;
  from: Address | null;
  to: Address[];
  date: string | null;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  hasAttachments: boolean;
  size: number;
  /** Anhaenge dieser Mail wurden bereits in Google Drive gespeichert. */
  driveSaved?: boolean;
}

export interface MessagePage {
  total: number;
  page: number;
  pageSize: number;
  items: MessageSummary[];
}

export interface AttachmentInfo {
  index: number;
  filename: string;
  contentType: string;
  size: number;
  inline: boolean;
}

export interface MessageDetail {
  uid: number;
  folder: string;
  subject: string;
  from: Address | null;
  to: Address[];
  cc: Address[];
  replyTo: Address[];
  date: string | null;
  messageId: string | null;
  references: string[];
  html: string | null;
  blockedImages: number;
  text: string;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  attachments: AttachmentInfo[];
}

export interface Features {
  ai: boolean;
  microsoft: boolean;
  /** Google Drive ist auf dem Server eingerichtet (verbunden sein muss es noch nicht). */
  drive: boolean;
}

export interface DriveStatus {
  configured: boolean;
  connected: boolean;
  email: string | null;
  root: string;
  recentFolders: string[];
}

export interface DriveSuggestion {
  subject: string;
  from: string;
  folder: string;
  files: { index: number; name: string; original: string; size: number }[];
  byClaude: boolean;
}

/** Eine markierte Mail fuer „Anhänge in Drive“. */
export interface DriveBulkMail {
  uid: number;
  subject: string;
  /** null = unbekannt (Mail steht auf einer anderen Seite der Liste). */
  hasAttachments: boolean | null;
  /** Bereits in Drive gespeichert: wird im Sammel-Dialog uebersprungen. */
  driveSaved?: boolean;
}

export interface DriveSaveResult {
  folder: string;
  files: { index: number; id: string; name: string; webViewLink: string }[];
}

export interface MeResponse {
  authenticated: boolean;
  setupDone: boolean;
  features: Features;
}

export type AiAction = 'summarize' | 'reply' | 'rewrite' | 'translate' | 'attachments' | 'compose' | 'followup';

export interface AiRequest {
  action: AiAction;
  accountId: string;
  source?: { folder: string; uid: number };
  instruction?: string;
  draft?: string;
  language?: string;
  tone?: string;
  /** Empfaenger einer neuen Mail, fuer die Anrede. */
  recipients?: string;
  includeAttachments?: boolean;
}

export interface AiResponse {
  text: string;
  /** Nur bei "compose": von Claude vorgeschlagener Betreff. */
  subject: string | null;
  usedAttachments: string[];
  skippedAttachments: { filename: string; reason: string }[];
}

export type DigestCategory = 'antwort' | 'aufgabe' | 'info' | 'werbung';

export interface DigestItem {
  uid: number;
  category: DigestCategory;
  summary: string;
  action: string;
  suspicious: boolean;
  subject: string;
  from: Address | null;
  date: string | null;
  hasAttachments: boolean;
}

export interface DigestResponse {
  /** Alle ungelesenen Mails im Ordner; ausgewertet werden nur die neuesten. */
  totalUnseen: number;
  items: DigestItem[];
}

export interface InvoiceWarning {
  level: 'danger' | 'warn';
  text: string;
}

/** Von Claude ausgelesene Zahlungsangaben, vom Server geprueft. */
export interface InvoiceExtraction {
  isInvoice: boolean;
  creditor: string;
  creditorCountry: string;
  amount: number | null;
  currency: string;
  iban: string;
  ibansFound: { iban: string; source: 'mail' | 'anhang' }[];
  reference: string;
  dueDate: string;
  invoiceNumber: string;
  suspicious: boolean;
  suspiciousReason: string;
}

export interface InvoiceExtractResponse {
  invoice: InvoiceExtraction;
  warnings: InvoiceWarning[];
  sender: { name: string; address: string };
  subject: string;
  usedAttachments: string[];
  skippedAttachments: { filename: string; reason: string }[];
  /** Ist diese Mail schon in der Liste, deren id. */
  savedId: string | null;
}

export interface Invoice {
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
  dueDate: string;
  invoiceNumber: string;
  warnings: InvoiceWarning[];
  status: 'open' | 'paid';
  createdAt: string;
  paidAt?: string;
}

export type InvoiceInput = Omit<Invoice, 'id' | 'status' | 'createdAt' | 'paidAt'>;

/** Termin oder Frist aus einer Mail, von Claude ausgelesen. */
export interface MailEvent {
  kind: 'termin' | 'frist';
  title: string;
  date: string;
  start: string;
  end: string;
  location: string;
  notes: string;
}

export interface EventsResponse {
  events: MailEvent[];
  subject: string;
  usedAttachments: string[];
}

/** Gesendete Mail ohne Antwort. */
export interface FollowupItem {
  uid: number;
  messageId: string;
  subject: string;
  date: string;
  to: Address[];
  cc: Address[];
  daysWaiting: number;
}

export interface FollowupResponse {
  /** null = kein Gesendet-Ordner gefunden. */
  sentFolder: string | null;
  items: FollowupItem[];
}

export type ComposeMode = 'new' | 'reply' | 'forward';

export interface ComposeDraft {
  mode: ComposeMode;
  accountId: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  /** Eigener Text samt Signatur. Nur dieser Teil geht an Claude. */
  text: string;
  /** Zitat der Ursprungsmail; wird beim Senden unten angehaengt. */
  quoted: string;
  original?: { folder: string; uid: number };
  /** Anhaenge der Ursprungsmail, die beim Weiterleiten mitgehen koennen. */
  originalAttachments: string[];
  forwardAttachments: boolean;
  /** Zusaetzlich gestaltete HTML-Fassung mit dem Design des Kontos senden. */
  styled: boolean;
}

export interface SendResponse {
  ok: boolean;
  messageId: string;
  savedToSent: boolean;
  warning: string | null;
}
