import { describe, expect, it } from 'vitest';
import {
  findUnanswered,
  normalizeSubject,
  parseMessageIds,
  type ReceivedMail,
  type SentMail,
} from '../src/mail/followup.js';

const now = new Date('2026-12-10T12:00:00Z');
const daysAgo = (n: number): string => new Date(now.getTime() - n * 86_400_000).toISOString();
const sent = (patch: Partial<SentMail>): SentMail => ({
  uid: 1,
  messageId: '<a@me>',
  subject: 'Offerte Fenster',
  date: daysAgo(8),
  to: [{ name: 'Petra', address: 'petra@firma.ch' }],
  cc: [],
  refs: [],
  ...patch,
});
const opts = { ownEmail: 'ich@b.ch', minDays: 5, now, dismissed: new Set<string>() };

describe('Nachfassen', () => {
  it('normalisiert Betreffe und liest Message-IDs', () => {
    expect(normalizeSubject('AW: Re[2]: WG:  Offerte  Fenster')).toBe('offerte fenster');
    expect(normalizeSubject('Reise nach Bern')).toBe('reise nach bern');
    expect(parseMessageIds('References: <a@x> <b@y>\r\n <c@z>')).toEqual(['<a@x>', '<b@y>', '<c@z>']);
    expect(parseMessageIds(undefined)).toEqual([]);
  });

  it('listet alte Mails ohne Antwort, mit Wartezeit', () => {
    expect(findUnanswered([sent({})], [], opts)).toEqual([
      expect.objectContaining({ uid: 1, messageId: '<a@me>', daysWaiting: 8 }),
    ]);
  });

  it('zu jung, erledigt, ohne Message-ID oder nur an mich / noreply: nicht anzeigen', () => {
    expect(findUnanswered([sent({ date: daysAgo(2) })], [], opts)).toEqual([]);
    expect(findUnanswered([sent({})], [], { ...opts, dismissed: new Set(['<a@me>']) })).toEqual([]);
    expect(findUnanswered([sent({ messageId: null })], [], opts)).toEqual([]);
    expect(findUnanswered([sent({ to: [{ name: '', address: 'ICH@b.ch' }] })], [], opts)).toEqual([]);
    expect(findUnanswered([sent({ to: [{ name: '', address: 'noreply@shop.ch' }] })], [], opts)).toEqual([]);
  });

  it('Antwort per References oder per Absender + Betreff gilt als beantwortet', () => {
    const byRef: ReceivedMail = { from: 'x@y.ch', subject: 'egal', date: daysAgo(1), refs: ['<z@q>', '<a@me>'] };
    expect(findUnanswered([sent({})], [byRef], opts)).toEqual([]);
    const bySubject: ReceivedMail = {
      from: 'Petra@Firma.ch',
      subject: 'AW: Offerte Fenster',
      date: daysAgo(3),
      refs: [],
    };
    expect(findUnanswered([sent({})], [bySubject], opts)).toEqual([]);
    // Gleicher Betreff, aber VOR meiner Mail: keine Antwort.
    const older: ReceivedMail = { ...bySubject, date: daysAgo(9) };
    expect(findUnanswered([sent({})], [older], opts)).toHaveLength(1);
  });

  it('eigene spaetere Nachfass-Mail ersetzt die alte', () => {
    const second = sent({
      uid: 2,
      messageId: '<b@me>',
      subject: 'Re: Offerte Fenster',
      date: daysAgo(6),
      refs: ['<a@me>'],
    });
    const res = findUnanswered([sent({}), second], [], opts);
    expect(res.map((r) => r.uid)).toEqual([2]);
  });
});
