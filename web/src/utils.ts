import type { Address, ComposeDraft, DigestCategory, DigestItem, MailDesign, MessageDetail } from './types';

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

export function formatAddress(a: Address | null): string {
  if (!a) return '(unbekannt)';
  return a.name ? `${a.name} <${a.address}>` : a.address;
}

export function displayName(a: Address | null): string {
  if (!a) return '(unbekannt)';
  return a.name || a.address;
}

/** "Name <a@b.ch>, c@d.ch; e@f.ch" -> reine Adressen plus Liste der ungueltigen Eintraege. */
export function parseAddressList(input: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const raw of input.split(/[,;\n]/)) {
    const part = raw.trim();
    if (!part) continue;
    const match = /<([^<>]+)>\s*$/.exec(part);
    const address = (match?.[1] ?? part).trim();
    if (EMAIL_RE.test(address)) {
      if (!valid.includes(address.toLowerCase())) valid.push(address.toLowerCase());
    } else {
      invalid.push(part);
    }
  }
  return { valid, invalid };
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

export function formatListDate(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' });
  }
  if (d.getFullYear() === now.getFullYear()) {
    return d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit' });
  }
  return d.toLocaleDateString('de-CH', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function formatFullDate(iso: string | null): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString('de-CH', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function prefixSubject(subject: string, prefix: 'Re' | 'Fwd'): string {
  const re = prefix === 'Re' ? /^\s*(re|aw|antw)\s*:/i : /^\s*(fwd?|wg|weitergeleitet)\s*:/i;
  return re.test(subject) ? subject.trim() : `${prefix}: ${subject.trim()}`;
}

export function quoteText(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .trimEnd()
    .split('\n')
    .map((line) => (line.startsWith('>') ? `>${line}` : `> ${line}`))
    .join('\n');
}

function signatureBlock(signature: string): string {
  return signature.trim() ? `\n\n-- \n${signature.trim()}` : '';
}

/** Trennt den eigenen Text von der angehaengten Signatur, damit Claude nur den Text bearbeitet. */
export function splitSignature(text: string, signature: string): { body: string; block: string } {
  const block = signatureBlock(signature);
  const trimmed = text.trimEnd();
  if (block && trimmed.endsWith(block.trimEnd())) {
    return { body: trimmed.slice(0, trimmed.length - block.trimEnd().length).trim(), block };
  }
  return { body: text.trim(), block: '' };
}

export const DIGEST_LABELS: Record<DigestCategory, string> = {
  antwort: 'Braucht eine Antwort',
  aufgabe: 'Zu erledigen',
  info: 'Zur Kenntnis',
  werbung: 'Werbung und Newsletter',
};

export const DIGEST_ORDER: DigestCategory[] = ['antwort', 'aufgabe', 'info', 'werbung'];

export function groupDigest(items: DigestItem[]): { category: DigestCategory; label: string; items: DigestItem[] }[] {
  return DIGEST_ORDER.map((category) => ({
    category,
    label: DIGEST_LABELS[category],
    // Verdaechtige Mails stehen in ihrer Gruppe oben.
    items: items.filter((i) => i.category === category).sort((a, b) => Number(b.suspicious) - Number(a.suspicious)),
  })).filter((g) => g.items.length > 0);
}

/** IBAN in Vierergruppen, wie auf Einzahlungsscheinen. */
export function formatIban(iban: string): string {
  return iban
    .replace(/\s/g, '')
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, '$1 ');
}

/** Betrag mit Schweizer Tausendertrennung, z. B. "CHF 1’234.50". */
export function formatAmount(amount: number | null, currency: string): string {
  if (amount === null) return `${currency} ?`;
  const [int, dec] = amount.toFixed(2).split('.');
  return `${currency} ${int!.replace(/\B(?=(\d{3})+(?!\d))/g, '’')}.${dec}`;
}

export type DueState = 'overdue' | 'soon' | 'later' | 'none';

/** Faelligkeit relativ zu heute (lokales Datum): ueberfaellig, innert 7 Tagen, spaeter, ohne Datum. */
export function dueState(dueDate: string, now: Date = new Date()): DueState {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return 'none';
  const [y, m, d] = dueDate.split('-').map(Number) as [number, number, number];
  const due = new Date(y, m - 1, d);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((due.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return 'overdue';
  return days <= 7 ? 'soon' : 'later';
}

/** Offene Summen je Waehrung; Rechnungen ohne Betrag zaehlen nicht mit. */
export function openTotals(list: { amount: number | null; currency: string; status: string }[]): string[] {
  const sums = new Map<string, number>();
  for (const i of list) {
    if (i.status !== 'open' || i.amount === null) continue;
    sums.set(i.currency, Math.round(((sums.get(i.currency) ?? 0) + i.amount) * 100) / 100);
  }
  return [...sums].map(([currency, sum]) => formatAmount(sum, currency));
}

export interface ComposeContext {
  accountId: string;
  ownEmail: string;
  signature: string;
}

export function newDraft(ctx: ComposeContext): ComposeDraft {
  return {
    mode: 'new',
    accountId: ctx.accountId,
    to: '',
    cc: '',
    bcc: '',
    subject: '',
    text: signatureBlock(ctx.signature),
    quoted: '',
    originalAttachments: [],
    forwardAttachments: false,
    styled: false,
  };
}

/** body: optionaler Antworttext (z. B. von Claude), der ueber dem Zitat steht. */
export function replyDraft(msg: MessageDetail, ctx: ComposeContext, all: boolean, body = ''): ComposeDraft {
  const own = ctx.ownEmail.toLowerCase();
  const target = msg.replyTo.length ? msg.replyTo : msg.from ? [msg.from] : [];
  const to = target.map((a) => a.address);
  const cc = all
    ? [...msg.to, ...msg.cc]
        .map((a) => a.address)
        .filter((a, i, list) => a.toLowerCase() !== own && !to.includes(a) && list.indexOf(a) === i)
    : [];
  const intro = `Am ${formatFullDate(msg.date)} schrieb ${formatAddress(msg.from)}:`;
  return {
    mode: 'reply',
    accountId: ctx.accountId,
    to: to.join(', '),
    cc: cc.join(', '),
    bcc: '',
    subject: prefixSubject(msg.subject, 'Re'),
    text: `${body.trim()}${signatureBlock(ctx.signature)}`,
    quoted: `${intro}\n${quoteText(msg.text)}`,
    original: { folder: msg.folder, uid: msg.uid },
    originalAttachments: [],
    forwardAttachments: false,
    styled: false,
  };
}

/**
 * Nachfass-Mail zu einer eigenen gesendeten Mail: geht an dieselben Empfaenger,
 * im selben Verlauf (In-Reply-To auf die eigene Mail).
 */
export function followupDraft(msg: MessageDetail, ctx: ComposeContext, body = ''): ComposeDraft {
  const own = ctx.ownEmail.toLowerCase();
  const pick = (list: Address[]): string[] =>
    list.map((a) => a.address).filter((a, i, all) => a.toLowerCase() !== own && all.indexOf(a) === i);
  const to = pick(msg.to);
  const cc = pick(msg.cc).filter((a) => !to.includes(a));
  return {
    ...replyDraft(msg, ctx, false, body),
    to: to.join(', '),
    cc: cc.join(', '),
  };
}

export function forwardDraft(msg: MessageDetail, ctx: ComposeContext): ComposeDraft {
  const header = [
    '---------- Weitergeleitete Nachricht ----------',
    `Von: ${formatAddress(msg.from)}`,
    `Datum: ${formatFullDate(msg.date)}`,
    `Betreff: ${msg.subject}`,
    `An: ${msg.to.map(formatAddress).join(', ')}`,
  ].join('\n');
  const attachments = msg.attachments.filter((a) => !a.inline).map((a) => a.filename);
  return {
    mode: 'forward',
    accountId: ctx.accountId,
    to: '',
    cc: '',
    bcc: '',
    subject: prefixSubject(msg.subject, 'Fwd'),
    text: signatureBlock(ctx.signature),
    quoted: `${header}\n\n${msg.text.trimEnd()}`,
    original: { folder: msg.folder, uid: msg.uid },
    originalAttachments: attachments,
    forwardAttachments: attachments.length > 0,
    styled: false,
  };
}

/** Fertiger Nachrichtentext: eigener Teil, darunter das Zitat. */
export function finalText(draft: Pick<ComposeDraft, 'text' | 'quoted'>): string {
  const own = draft.text.trimEnd();
  const quoted = draft.quoted.trim();
  return quoted ? `${own}\n\n${quoted}\n` : `${own}\n`;
}

export const SPECIAL_FOLDER_NAMES: Record<string, string> = {
  '\\Inbox': 'Posteingang',
  '\\Sent': 'Gesendet',
  '\\Drafts': 'Entwürfe',
  '\\Trash': 'Papierkorb',
  '\\Junk': 'Spam',
  '\\Archive': 'Archiv',
  '\\All': 'Alle Nachrichten',
  '\\Flagged': 'Markiert',
};

export function folderLabel(folder: { path: string; name: string; specialUse: string | null }): string {
  return (folder.specialUse && SPECIAL_FOLDER_NAMES[folder.specialUse]) || folder.name || folder.path;
}

export type PreviewKind = 'pdf' | 'image' | 'text' | 'none';

const PREVIEW_IMAGES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const PREVIEW_TEXT = ['text/plain', 'text/csv', 'text/markdown', 'application/json', 'text/calendar'];

/**
 * Nur Typen, die der Browser gefahrlos anzeigen kann.
 * HTML und SVG bewusst nicht: sie koennten Skripte im Kontext der App ausfuehren.
 */
export function previewKind(contentType: string): PreviewKind {
  const type = contentType.toLowerCase().split(';')[0]!.trim();
  if (type === 'application/pdf') return 'pdf';
  if (PREVIEW_IMAGES.includes(type)) return 'image';
  if (PREVIEW_TEXT.includes(type)) return 'text';
  return 'none';
}

/** Vollstaendiges Dokument fuer das sandbox-iframe, mit eigener strenger CSP. */
export function mailFrameDocument(html: string, allowRemoteImages: boolean): string {
  const img = allowRemoteImages ? 'data: https: http:' : 'data:';
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${img}; style-src 'unsafe-inline'; font-src data:">`,
    // about:srcdoc als Basis: Sprungmarken (#abschnitt) bleiben im Dokument statt auf die App-URL zu zeigen.
    '<base href="about:srcdoc" target="_blank">',
    '<style>html{background:#fff}body{margin:16px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#14213a;overflow-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}a{color:#0f5aa8}img[data-blocked]{display:inline-block;min-width:24px;min-height:24px;border:1px dashed #b9b4a8;background:#f0eee8;font-size:11px!important;line-height:1.3!important;color:#6b6b6b!important;overflow:hidden;overflow-wrap:normal;word-break:normal}blockquote{margin:0 0 0 8px;padding-left:12px;border-left:3px solid #e2dfd7}</style>',
    '</head><body>',
    html,
    '</body></html>',
  ].join('');
}

/** Standard-Design, gleich wie auf dem Server (defaultDesign in server/src/mail/branded.ts). */
export function defaultDesign(brandName: string): MailDesign {
  return {
    brandName,
    logo: '',
    headerBg: '#0a1324',
    headerText: '#f2eee2',
    accent: '#8f6320',
    text: '#14213a',
    background: '#f6f5f1',
  };
}

/** Offene Platzhalter wie {{Name}} im Text. */
export function openPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{\{\s*([^{}\n]{1,40}?)\s*\}\}/g)].map((m) => m[1]!))];
}
