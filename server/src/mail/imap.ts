import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from 'imapflow';
import { simpleParser, type ParsedMail } from 'mailparser';
import { HttpError } from '../errors.js';
import { MessageCache } from './messageCache.js';
import type { ServerEndpoint, StoredAccount } from '../store.js';
import { parseMessageIds, type ReceivedMail, type SentMail } from './followup.js';

export type MailAuth = { user: string; pass: string } | { user: string; accessToken: string };

export interface FolderInfo {
  path: string;
  name: string;
  specialUse: string | null;
  selectable: boolean;
  total: number;
  unseen: number;
}

export interface AddressInfo {
  name: string;
  address: string;
}

export interface MessageSummary {
  uid: number;
  subject: string;
  from: AddressInfo | null;
  to: AddressInfo[];
  date: string | null;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  hasAttachments: boolean;
  size: number;
  /** Message-ID aus dem Kopf; bleibt ueber Ordner hinweg gleich (anders als die UID). */
  messageId: string | null;
}

export interface UnseenText extends MessageSummary {
  /** Textteil der Mail, gekuerzt. Anhaenge werden dafuer nicht geladen. */
  text: string;
}

export interface MessagePage {
  total: number;
  page: number;
  pageSize: number;
  items: MessageSummary[];
}

export interface CachedMessage {
  parsed: ParsedMail;
  flags: Set<string>;
  size: number;
}

const IDLE_CLOSE_MS = 3 * 60 * 1000;
const MAX_MESSAGE_BYTES = 50 * 1024 * 1024;
const CACHE_TTL_MS = 5 * 60 * 1000;
/**
 * Obergrenze fuer geoeffnete Mails im Arbeitsspeicher, gemessen an der Rohgroesse.
 * Geparst belegt eine Mail grob das Ein- bis Zweifache; zusammen mit dem Grundbedarf
 * bleibt der Prozess so unter max_memory_restart (400 MB) in deploy/ecosystem.config.cjs.
 */
export const DEFAULT_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const SPECIAL_ORDER = ['\\Inbox', '\\Drafts', '\\Sent', '\\Archive', '\\Junk', '\\Trash'];

export interface ImapDeps {
  resolveAuth: (account: StoredAccount) => Promise<MailAuth>;
  tlsInsecure: boolean;
  /** Nur fuer Tests: Obergrenze des Mail-Caches in Bytes. */
  cacheMaxBytes?: number;
  /** Nur fuer Tests: ersetzt den Aufbau der IMAP-Verbindung. */
  createClient?: (endpoint: ServerEndpoint, auth: MailAuth, tlsInsecure: boolean) => ImapFlow;
  /** Nur fuer Tests: Wartezeit vor dem zweiten Verbindungsversuch. */
  retryDelayMs?: number;
}

function buildClient(endpoint: ServerEndpoint, auth: MailAuth, tlsInsecure: boolean): ImapFlow {
  return new ImapFlow({
    host: endpoint.host,
    port: endpoint.port,
    secure: endpoint.secure,
    auth,
    logger: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 5 * 60 * 1000,
    ...(tlsInsecure ? { tls: { rejectUnauthorized: false } } : {}),
  });
}

/** Prueft Zugangsdaten, ohne die Verbindung zu behalten. */
export async function testImapLogin(endpoint: ServerEndpoint, auth: MailAuth, tlsInsecure: boolean): Promise<void> {
  const client = buildClient(endpoint, auth, tlsInsecure);
  client.on('error', () => undefined);
  try {
    await client.connect();
  } finally {
    await client.logout().catch(() => client.close());
  }
}

const TRANSIENT_CODES = new Set([
  'CONNECT_TIMEOUT',
  'GREETING_TIMEOUT',
  'UPGRADE_TIMEOUT',
  // imapflow: Gegenstelle schliesst waehrend des Verbindungsaufbaus
  'ClosedAfterConnectTLS',
  'ClosedAfterConnectText',
  'EConnectionClosed',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'EAI_AGAIN',
  'EPIPE',
]);

export function isTransientConnectError(err: unknown): boolean {
  const e = err as { code?: string; authenticationFailed?: boolean } | null | undefined;
  return e?.authenticationFailed !== true && typeof e?.code === 'string' && TRANSIENT_CODES.has(e.code);
}

/**
 * Bueroklammer in der Mailliste, aus der BODYSTRUCTURE (ohne die Mail zu laden).
 * Bilder mit Content-ID unterhalb von multipart/related sind eingebettet (Logo, Signatur) und zaehlen
 * nicht: dieselbe Regel wie isEmbeddedPart in der Leseansicht, damit Liste und Mail uebereinstimmen.
 */
export function hasAttachment(node: MessageStructureObject | undefined, inRelated = false): boolean {
  if (!node) return false;
  const type = node.type?.toLowerCase() ?? '';
  if (node.childNodes?.length) {
    const related = inRelated || type === 'multipart/related';
    return node.childNodes.some((child) => hasAttachment(child, related));
  }
  if (inRelated && node.id && type.startsWith('image/')) return false;
  if (node.disposition?.toLowerCase() === 'attachment') return true;
  // Wie mailparser in der Leseansicht: jeder Nicht-Text-Teil ist ein Anhang, auch mit "inline"
  // (iPhone und Apple Mail schicken Fotos und PDFs so) und auch ohne Dateinamen.
  return type !== '' && !type.startsWith('text/') && !type.startsWith('multipart/');
}

function toAddress(a: { name?: string; address?: string } | undefined): AddressInfo | null {
  if (!a?.address) return null;
  return { name: a.name ?? '', address: a.address };
}

/** Sucht den Textteil einer Mail: bevorzugt text/plain, sonst text/html. */
export function findTextPart(root: MessageStructureObject | undefined): { part: string; html: boolean } | null {
  let plain: string | null = null;
  let html: string | null = null;
  const walk = (node: MessageStructureObject | undefined): void => {
    if (!node) return;
    if (node.childNodes?.length) {
      node.childNodes.forEach(walk);
      return;
    }
    if (node.disposition?.toLowerCase() === 'attachment') return;
    const type = node.type?.toLowerCase();
    // Einteilige Mails haben keine Teilnummer; der Inhalt ist dann Teil "1".
    if (type === 'text/plain' && plain === null) plain = node.part ?? '1';
    else if (type === 'text/html' && html === null) html = node.part ?? '1';
  };
  walk(root);
  if (plain !== null) return { part: plain, html: false };
  if (html !== null) return { part: html, html: true };
  return null;
}

async function readStream(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  return Buffer.concat(chunks);
}

function toSummary(msg: FetchMessageObject): MessageSummary {
  const env = msg.envelope;
  const flags = msg.flags ?? new Set<string>();
  const date = env?.date ?? msg.internalDate;
  return {
    uid: msg.uid,
    subject: env?.subject ?? '(kein Betreff)',
    from: toAddress(env?.from?.[0]),
    to: (env?.to ?? []).map(toAddress).filter((a): a is AddressInfo => a !== null),
    date: date ? new Date(date).toISOString() : null,
    seen: flags.has('\\Seen'),
    flagged: flags.has('\\Flagged'),
    answered: flags.has('\\Answered'),
    hasAttachments: hasAttachment(msg.bodyStructure),
    size: msg.size ?? 0,
    messageId: env?.messageId || null,
  };
}

export class ImapService {
  private readonly clients = new Map<string, Promise<ImapFlow>>();
  private readonly idleTimers = new Map<string, NodeJS.Timeout>();
  private readonly cache: MessageCache<CachedMessage>;
  private readonly specialFolders = new Map<string, { sent: string | null; trash: string | null; at: number }>();

  constructor(private readonly deps: ImapDeps) {
    this.cache = new MessageCache(deps.cacheMaxBytes ?? DEFAULT_CACHE_MAX_BYTES, CACHE_TTL_MS);
  }

  private async getClient(account: StoredAccount): Promise<ImapFlow> {
    for (;;) {
      const existing = this.clients.get(account.id);
      if (!existing) break;
      const client = await existing.catch(() => null);
      if (client?.usable) return client;
      // Ein paralleler Aufruf hat die tote Verbindung schon ersetzt: dessen neue nutzen, nicht schliessen.
      if (this.clients.get(account.id) !== existing) continue;
      this.drop(account.id);
      break;
    }
    const created = (async () => {
      const auth = await this.deps.resolveAuth(account);
      for (let attempt = 0; ; attempt += 1) {
        const client = (this.deps.createClient ?? buildClient)(account.imap, auth, this.deps.tlsInsecure);
        const onGone = (): void => {
          if (this.clients.get(account.id) === created) this.clients.delete(account.id);
        };
        client.on('error', onGone);
        client.on('close', onGone);
        try {
          await client.connect();
          return client;
        } catch (err) {
          client.close();
          // Einzelne Haenger beim Verbindungsaufbau kommen vor: genau ein zweiter Versuch.
          // Abgelehnte Zugangsdaten werden nie wiederholt (Schutz vor Kontosperren).
          if (attempt === 0 && isTransientConnectError(err)) {
            await new Promise((resolve) => setTimeout(resolve, this.deps.retryDelayMs ?? 500));
            continue;
          }
          throw err;
        }
      }
    })();
    this.clients.set(account.id, created);
    try {
      return await created;
    } catch (err) {
      if (this.clients.get(account.id) === created) this.clients.delete(account.id);
      throw err;
    }
  }

  private touch(accountId: string): void {
    const old = this.idleTimers.get(accountId);
    if (old) clearTimeout(old);
    const timer = setTimeout(() => this.drop(accountId), IDLE_CLOSE_MS);
    timer.unref();
    this.idleTimers.set(accountId, timer);
  }

  /** Schliesst die Verbindung eines Kontos (z. B. nach Loeschen oder Passwortwechsel). */
  drop(accountId: string): void {
    const timer = this.idleTimers.get(accountId);
    if (timer) clearTimeout(timer);
    this.idleTimers.delete(accountId);
    const pending = this.clients.get(accountId);
    this.clients.delete(accountId);
    this.specialFolders.delete(accountId);
    void pending?.then((client) => client.logout().catch(() => client.close())).catch(() => undefined);
  }

  forgetCache(accountId: string): void {
    this.cache.deleteWhere((key) => key.startsWith(`${accountId}\u0000`));
  }

  closeAll(): Promise<void> {
    for (const id of [...this.clients.keys()]) this.drop(id);
    return Promise.resolve();
  }

  /** Fuehrt fn mit einer Verbindung aus; bei abgerissener Verbindung genau ein neuer Versuch. */
  private async withClient<T>(account: StoredAccount, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const client = await this.getClient(account);
      this.touch(account.id);
      try {
        return await fn(client);
      } catch (err) {
        if (attempt === 0 && !client.usable) {
          this.drop(account.id);
          continue;
        }
        throw err;
      }
    }
  }

  private async withMailbox<T>(
    account: StoredAccount,
    folder: string,
    fn: (client: ImapFlow) => Promise<T>,
  ): Promise<T> {
    return this.withClient(account, async (client) => {
      let lock;
      try {
        lock = await client.getMailboxLock(folder);
      } catch (err) {
        if (!client.usable) throw err;
        throw new HttpError(404, `Ordner "${folder}" kann nicht geoeffnet werden.`);
      }
      try {
        return await fn(client);
      } finally {
        lock.release();
      }
    });
  }

  async listFolders(account: StoredAccount): Promise<FolderInfo[]> {
    const list = await this.withClient(account, (client) =>
      client.list({ statusQuery: { messages: true, unseen: true } }),
    );
    const folders: FolderInfo[] = list.map((f) => ({
      path: f.path,
      name: f.name,
      specialUse: f.specialUse ?? null,
      selectable: !f.flags.has('\\Noselect'),
      total: f.status?.messages ?? 0,
      unseen: f.status?.unseen ?? 0,
    }));
    const rank = (f: FolderInfo): number => {
      const idx = f.specialUse ? SPECIAL_ORDER.indexOf(f.specialUse) : -1;
      return idx >= 0 ? idx : SPECIAL_ORDER.length;
    };
    folders.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path, 'de'));
    this.specialFolders.set(account.id, {
      sent: folders.find((f) => f.specialUse === '\\Sent')?.path ?? null,
      trash: folders.find((f) => f.specialUse === '\\Trash')?.path ?? null,
      at: Date.now(),
    });
    return folders;
  }

  private async special(account: StoredAccount): Promise<{ sent: string | null; trash: string | null }> {
    const cached = this.specialFolders.get(account.id);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached;
    await this.listFolders(account);
    return this.specialFolders.get(account.id) ?? { sent: null, trash: null };
  }

  async listMessages(
    account: StoredAccount,
    folder: string,
    page: number,
    pageSize: number,
    query?: string,
  ): Promise<MessagePage> {
    const fields = { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true, size: true };
    return this.withMailbox(account, folder, async (client) => {
      const items: MessageSummary[] = [];
      let total: number;
      if (query) {
        const found = await client.search(
          { deleted: false, or: [{ subject: query }, { from: query }, { to: query }] },
          { uid: true },
        );
        const uids = (found || []).slice().sort((a, b) => b - a);
        total = uids.length;
        const pageUids = uids.slice((page - 1) * pageSize, page * pageSize);
        if (pageUids.length > 0) {
          for await (const msg of client.fetch(pageUids, fields, { uid: true })) items.push(toSummary(msg));
        }
      } else {
        total = client.mailbox ? client.mailbox.exists : 0;
        const end = total - (page - 1) * pageSize;
        if (end >= 1) {
          const start = Math.max(1, end - pageSize + 1);
          for await (const msg of client.fetch(`${start}:${end}`, fields)) {
            // Server ohne MOVE-Erweiterung markieren verschobene Mails nur als geloescht.
            if (!msg.flags?.has('\\Deleted')) items.push(toSummary(msg));
          }
        }
      }
      items.sort((a, b) => b.uid - a.uid);
      return { total, page, pageSize, items };
    });
  }

  /**
   * Die neuesten ungelesenen Mails eines Ordners samt Textteil.
   * Laedt keine Anhaenge und markiert nichts als gelesen (imapflow liest per PEEK).
   */
  async listUnseenTexts(
    account: StoredAccount,
    folder: string,
    limit: number,
    maxChars: number,
    toText: (html: string) => string,
  ): Promise<{ total: number; items: UnseenText[] }> {
    return this.withMailbox(account, folder, async (client) => {
      const found = await client.search({ seen: false, deleted: false }, { uid: true });
      const all = (found || []).slice().sort((a, b) => b - a);
      const uids = all.slice(0, limit);
      if (uids.length === 0) return { total: 0, items: [] };

      // Erst alle Kopfdaten einsammeln: waehrend fetch() laeuft, darf kein zweiter Befehl gesendet werden.
      const heads: { summary: MessageSummary; text: ReturnType<typeof findTextPart> }[] = [];
      const fields = { uid: true, envelope: true, flags: true, bodyStructure: true, internalDate: true, size: true };
      for await (const msg of client.fetch(uids, fields, { uid: true })) {
        heads.push({ summary: toSummary(msg), text: findTextPart(msg.bodyStructure) });
      }
      heads.sort((a, b) => b.summary.uid - a.summary.uid);

      const items: UnseenText[] = [];
      for (const head of heads) {
        let text = '';
        if (head.text) {
          const dl = await client.download(String(head.summary.uid), head.text.part, {
            uid: true,
            maxBytes: 96 * 1024,
          });
          if (dl.content) {
            const raw = (await readStream(dl.content)).toString('utf8');
            text = (head.text.html ? toText(raw) : raw)
              .replace(/\r\n/g, '\n')
              .replace(/\n{3,}/g, '\n\n')
              .trim();
          }
        }
        items.push({ ...head.summary, text: text.length > maxChars ? `${text.slice(0, maxChars)} [...]` : text });
      }
      return { total: all.length, items };
    });
  }

  /**
   * Gesendete und empfangene Mails der letzten sinceDays Tage fuer das Nachfassen:
   * nur Kopfdaten (Umschlag und References), keine Inhalte.
   */
  async followupSources(
    account: StoredAccount,
    sinceDays: number,
    now: Date = new Date(),
  ): Promise<{ sentFolder: string | null; sent: SentMail[]; received: ReceivedMail[] }> {
    const { sent: sentFolder } = await this.special(account);
    if (!sentFolder) return { sentFolder: null, sent: [], received: [] };
    const since = new Date(now.getTime() - sinceDays * 24 * 60 * 60 * 1000);
    const fields = { uid: true, envelope: true, internalDate: true, headers: ['references'] };

    const collect = async <T>(folder: string, max: number, map: (msg: FetchMessageObject) => T): Promise<T[]> =>
      this.withMailbox(account, folder, async (client) => {
        const found = await client.search({ since, deleted: false }, { uid: true });
        const uids = (found || [])
          .slice()
          .sort((a, b) => b - a)
          .slice(0, max);
        const out: T[] = [];
        if (uids.length) for await (const msg of client.fetch(uids, fields, { uid: true })) out.push(map(msg));
        return out;
      });

    const refsOf = (msg: FetchMessageObject): string[] => [
      ...parseMessageIds(msg.envelope?.inReplyTo),
      ...parseMessageIds(msg.headers?.toString('utf8')),
    ];
    const dateOf = (msg: FetchMessageObject): string | null => {
      const d = msg.envelope?.date ?? msg.internalDate;
      return d ? new Date(d).toISOString() : null;
    };
    const addresses = (list: { name?: string; address?: string }[] | undefined) =>
      (list ?? []).flatMap((a) => (a.address ? [{ name: a.name ?? '', address: a.address }] : []));

    const sent = await collect(sentFolder, 300, (msg) => ({
      uid: msg.uid,
      messageId: msg.envelope?.messageId ?? null,
      subject: msg.envelope?.subject ?? '',
      date: dateOf(msg),
      to: addresses(msg.envelope?.to),
      cc: addresses(msg.envelope?.cc),
      refs: refsOf(msg),
    }));
    const received = await collect('INBOX', 2000, (msg) => ({
      from: msg.envelope?.from?.[0]?.address ?? '',
      subject: msg.envelope?.subject ?? '',
      date: dateOf(msg),
      refs: refsOf(msg),
    }));
    return { sentFolder, sent, received };
  }

  private cacheKey(accountId: string, folder: string, uid: number): string {
    return `${accountId}\u0000${folder}\u0000${uid}`;
  }

  /** Laedt eine Nachricht samt Anhaengen und haelt sie kurz im Speicher (nicht auf der Platte). */
  async getMessage(account: StoredAccount, folder: string, uid: number): Promise<CachedMessage> {
    const key = this.cacheKey(account.id, folder, uid);
    const hit = this.cache.get(key);
    if (hit) return hit;

    const value = await this.withMailbox(account, folder, async (client) => {
      const meta = await client.fetchOne(String(uid), { size: true, flags: true }, { uid: true });
      if (!meta) throw new HttpError(404, 'Nachricht nicht gefunden.');
      const size = meta.size ?? 0;
      if (size > MAX_MESSAGE_BYTES) {
        throw new HttpError(413, 'Nachricht ist groesser als 50 MB und wird nicht geladen.');
      }
      const full = await client.fetchOne(String(uid), { source: true }, { uid: true });
      if (!full || !full.source) throw new HttpError(404, 'Nachricht nicht gefunden.');
      const parsed = await simpleParser(full.source);
      return { parsed, flags: new Set(meta.flags ?? []), size: full.source.length };
    });

    this.cache.set(key, value, value.size);
    return value;
  }

  async setFlag(account: StoredAccount, folder: string, uid: number, flag: string, on: boolean): Promise<void> {
    await this.withMailbox(account, folder, async (client) => {
      // imapflow meldet abgelehnte Befehle als false statt als Ausnahme.
      const ok = on
        ? await client.messageFlagsAdd(String(uid), [flag], { uid: true })
        : await client.messageFlagsRemove(String(uid), [flag], { uid: true });
      if (!ok) throw new HttpError(502, 'Der Mailserver hat die Aenderung der Markierung abgelehnt.');
    });
    const hit = this.cache.peek(this.cacheKey(account.id, folder, uid));
    if (hit) {
      if (on) hit.flags.add(flag);
      else hit.flags.delete(flag);
    }
  }

  async moveToTrash(account: StoredAccount, folder: string, uid: number): Promise<void> {
    await this.trashMessages(account, folder, [uid]);
  }

  /** Verschiebt mehrere Nachrichten in einem Befehl in den Papierkorb. */
  async trashMessages(account: StoredAccount, folder: string, uids: number[]): Promise<void> {
    const { trash } = await this.special(account);
    if (!trash) throw new HttpError(400, 'Kein Papierkorb-Ordner auf dem Server gefunden.');
    if (trash === folder) throw new HttpError(400, 'Die Nachrichten liegen bereits im Papierkorb.');
    await this.moveMessages(account, folder, uids, trash);
  }

  /**
   * Loescht Nachrichten endgueltig. Nur im Papierkorb erlaubt: ueberall sonst fuehrt der Weg
   * ueber trashMessages, damit ein Versehen rueckgaengig gemacht werden kann.
   */
  async deleteMessages(account: StoredAccount, folder: string, uids: number[]): Promise<void> {
    if (uids.length === 0) return;
    const { trash } = await this.special(account);
    if (!trash || trash !== folder) {
      throw new HttpError(400, 'Endgültig löschen geht nur im Papierkorb.');
    }
    await this.withMailbox(account, folder, async (client) => {
      // imapflow meldet abgelehnte Befehle als false statt als Ausnahme.
      if (!(await client.messageDelete(uids, { uid: true }))) {
        throw new HttpError(502, 'Der Mailserver hat das endgültige Löschen abgelehnt.');
      }
    });
    for (const uid of uids) this.cache.delete(this.cacheKey(account.id, folder, uid));
  }

  /** Loescht alle Nachrichten im Papierkorb endgueltig. Gibt die Anzahl zurueck. */
  async emptyTrash(account: StoredAccount): Promise<number> {
    const { trash } = await this.special(account);
    if (!trash) throw new HttpError(400, 'Kein Papierkorb-Ordner auf dem Server gefunden.');
    const count = await this.withMailbox(account, trash, async (client) => {
      const exists = typeof client.mailbox === 'object' ? client.mailbox.exists : 0;
      if (exists === 0) return 0;
      if (!(await client.messageDelete('1:*'))) {
        throw new HttpError(502, 'Der Mailserver hat das Leeren des Papierkorbs abgelehnt.');
      }
      return exists;
    });
    const prefix = `${account.id}\u0000${trash}\u0000`;
    this.cache.deleteWhere((key) => key.startsWith(prefix));
    return count;
  }

  async moveMessage(account: StoredAccount, folder: string, uid: number, destination: string): Promise<void> {
    await this.moveMessages(account, folder, [uid], destination);
  }

  /** Verschiebt mehrere Nachrichten (UIDs) in einem IMAP-Befehl. */
  async moveMessages(account: StoredAccount, folder: string, uids: number[], destination: string): Promise<void> {
    if (uids.length === 0) return;
    if (destination === folder) throw new HttpError(400, 'Quell- und Zielordner sind gleich.');
    await this.withMailbox(account, folder, async (client) => {
      // imapflow meldet abgelehnte Befehle als false statt als Ausnahme.
      if (await client.messageMove(uids, destination, { uid: true })) return;
      // Ersatzweg fuer Server, die MOVE ablehnen: kopieren, dann die Originale entfernen.
      const copied = await client.messageCopy(uids, destination, { uid: true });
      if (!copied) throw new HttpError(502, `Der Mailserver hat das Verschieben nach "${destination}" abgelehnt.`);
      if (!(await client.messageDelete(uids, { uid: true }))) {
        throw new HttpError(
          502,
          `Kopien liegen in "${destination}", aber die Originale konnten nicht entfernt werden.`,
        );
      }
    });
    for (const uid of uids) this.cache.delete(this.cacheKey(account.id, folder, uid));
  }

  /** Legt eine gesendete Nachricht im Gesendet-Ordner ab. Gibt false zurueck, wenn es keinen gibt. */
  async appendToSent(account: StoredAccount, raw: Buffer): Promise<boolean> {
    const { sent } = await this.special(account);
    if (!sent) return false;
    const result = await this.withClient(account, (client) => client.append(sent, raw, ['\\Seen']));
    if (!result) throw new Error('Der Mailserver hat die Ablage abgelehnt.');
    return true;
  }
}
