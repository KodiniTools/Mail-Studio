/**
 * Nachfassen: gesendete Mails, auf die noch keine Antwort kam.
 * Reine Logik ohne IMAP, damit sie sich testen laesst.
 */

export interface FollowupAddress {
  name: string;
  address: string;
}

export interface SentMail {
  uid: number;
  messageId: string | null;
  subject: string;
  date: string | null;
  to: FollowupAddress[];
  cc: FollowupAddress[];
  /** Message-IDs, auf die diese Mail antwortet (In-Reply-To + References). */
  refs: string[];
}

export interface ReceivedMail {
  from: string;
  subject: string;
  date: string | null;
  refs: string[];
}

export interface FollowupItem {
  uid: number;
  messageId: string;
  subject: string;
  date: string;
  to: FollowupAddress[];
  cc: FollowupAddress[];
  daysWaiting: number;
}

const DAY = 24 * 60 * 60 * 1000;
const AUTOMATED = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)[@+.-]/i;

/** "Re: AW: Fwd:  Offerte" -> "offerte" */
export function normalizeSubject(subject: string): string {
  let s = subject.trim();
  for (;;) {
    const next = s.replace(/^\s*(re|aw|antw|wg|fw|fwd|sv|vs|odp|r)\s*(\[\d+\])?\s*:\s*/i, '');
    if (next === s) break;
    s = next;
  }
  return s.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** Message-IDs aus einem In-Reply-To- oder References-Wert. */
export function parseMessageIds(value: string | null | undefined): string[] {
  return [...(value ?? '').matchAll(/<[^<>\s]+>/g)].map((m) => m[0]);
}

/**
 * Gesendete Mails, die mindestens minDays alt sind und auf die keine Antwort kam.
 * Als beantwortet gilt eine Mail, wenn
 * - eine empfangene Mail per In-Reply-To/References auf sie verweist, oder
 * - ein Empfaenger danach mit gleichem Betreff geschrieben hat (Mailprogramme ohne Threading), oder
 * - ich selbst spaeter im selben Verlauf nachgeschrieben habe (dann zaehlt die neuere Mail).
 */
export function findUnanswered(
  sent: SentMail[],
  received: ReceivedMail[],
  opts: { ownEmail: string; minDays: number; now: Date; dismissed: Set<string> },
): FollowupItem[] {
  const own = opts.ownEmail.toLowerCase();
  const repliedTo = new Set<string>();
  for (const r of received) for (const id of r.refs) repliedTo.add(id);
  const superseded = new Set<string>();
  for (const s of sent) for (const id of s.refs) superseded.add(id);

  const bySenderSubject = new Map<string, number>();
  for (const r of received) {
    const key = `${r.from.toLowerCase()}\u0000${normalizeSubject(r.subject)}`;
    const t = r.date ? Date.parse(r.date) : NaN;
    if (Number.isFinite(t)) bySenderSubject.set(key, Math.max(bySenderSubject.get(key) ?? 0, t));
  }

  const out: FollowupItem[] = [];
  for (const s of sent) {
    if (!s.messageId || !s.date) continue;
    if (opts.dismissed.has(s.messageId) || repliedTo.has(s.messageId) || superseded.has(s.messageId)) continue;
    const sentAt = Date.parse(s.date);
    if (!Number.isFinite(sentAt)) continue;
    const daysWaiting = Math.floor((opts.now.getTime() - sentAt) / DAY);
    if (daysWaiting < opts.minDays) continue;

    const recipients = [...s.to, ...s.cc].filter((a) => a.address && a.address.toLowerCase() !== own);
    const real = recipients.filter((a) => !AUTOMATED.test(a.address));
    if (real.length === 0) continue;

    const subject = normalizeSubject(s.subject);
    const answeredBySubject = subject
      ? real.some((a) => (bySenderSubject.get(`${a.address.toLowerCase()}\u0000${subject}`) ?? 0) > sentAt)
      : false;
    if (answeredBySubject) continue;

    out.push({ uid: s.uid, messageId: s.messageId, subject: s.subject, date: s.date, to: s.to, cc: s.cc, daysWaiting });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}
