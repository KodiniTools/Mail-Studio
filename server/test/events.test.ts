import { describe, expect, it } from 'vitest';
import { buildEventsPrompt, isValidDate, normalizeTime, parseEvents } from '../src/ai/events.js';
import { today } from '../src/routes/ai.js';

describe('Termine und Fristen', () => {
  it('prueft Datum und Uhrzeit', () => {
    expect(isValidDate('2026-02-28')).toBe(true);
    expect(isValidDate('2026-02-31')).toBe(false);
    expect(isValidDate('31.12.2026')).toBe(false);
    expect(normalizeTime('9:30')).toBe('09:30');
    expect(normalizeTime('14.00')).toBe('14:00');
    expect(normalizeTime('9h05')).toBe('09:05');
    expect(normalizeTime('25:00')).toBe('');
    expect(normalizeTime('nachmittags')).toBe('');
  });

  it('liest Termine und Fristen, sortiert und verwirft Unbrauchbares', () => {
    const answer = `Gefunden:\n${JSON.stringify([
      { art: 'frist', titel: 'Kuendigung Mietvertrag', datum: '2027-03-31', beginn: '10:00', notiz: 'schriftlich' },
      { art: 'termin', titel: 'Besichtigung', datum: '2026-12-15', beginn: '9:30', ende: '9:00', ort: 'Bern' },
      { art: 'termin', titel: 'ohne Datum', datum: 'naechste Woche' },
      { art: 'unbekannt', titel: '', datum: '2026-12-14' },
      'kaputt',
    ])}`;
    const events = parseEvents(answer)!;
    expect(events).toEqual([
      { kind: 'termin', title: 'Termin', date: '2026-12-14', start: '', end: '', location: '', notes: '' },
      {
        kind: 'termin',
        title: 'Besichtigung',
        date: '2026-12-15',
        start: '09:30',
        end: '',
        location: 'Bern',
        notes: '',
      },
      {
        kind: 'frist',
        title: 'Kuendigung Mietvertrag',
        date: '2027-03-31',
        start: '',
        end: '',
        location: '',
        notes: 'schriftlich',
      },
    ]);
    expect(parseEvents('[]')).toEqual([]);
    expect(parseEvents('keine Termine')).toBeNull();
  });

  it('begrenzt auf 10 Eintraege', () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ art: 'termin', titel: `T${i}`, datum: '2026-12-20' }));
    expect(parseEvents(JSON.stringify(many))).toHaveLength(10);
  });

  it('Prompt nennt das heutige Datum; today() rechnet in Schweizer Zeit', () => {
    const p = buildEventsPrompt(
      { subject: 'Treffen', from: 'a@b.ch', to: 'ich@x.ch', date: '', text: 'Dienstag 10 Uhr?', attachmentNames: [] },
      [],
      { name: '', email: 'ich@x.ch' },
      '2026-12-10',
    );
    expect(p.content.at(-1)).toMatchObject({ type: 'text', text: expect.stringContaining('Heute ist 2026-12-10') });
    expect(today(new Date('2026-12-10T23:30:00Z'))).toBe('2026-12-11');
    expect(today(new Date('2026-07-01T21:59:00Z'))).toBe('2026-07-01');
  });
});
