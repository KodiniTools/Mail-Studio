import { describe, expect, it } from 'vitest';
import { buildIcs, escapeText, foldLine, icsFileName, type CalendarEvent } from '../src/ics';

const now = new Date(Date.UTC(2026, 11, 10, 8, 0, 0));
const base: CalendarEvent = {
  kind: 'termin',
  title: 'Besichtigung',
  date: '2026-12-15',
  start: '09:30',
  end: '',
  location: 'Bern, Bahnhofplatz 1',
  notes: 'Schluessel mitbringen;\nzweite Zeile',
};

describe('iCalendar', () => {
  it('Termin mit Uhrzeit: lokale Zeit, eine Stunde Standarddauer, Erinnerung 1 h vorher', () => {
    const ics = buildIcs(base, { uid: 'x@mail-studio', now });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('DTSTART:20261215T093000\r\n');
    expect(ics).toContain('DTEND:20261215T103000\r\n');
    expect(ics).toContain('DTSTAMP:20261210T080000Z\r\n');
    expect(ics).toContain('LOCATION:Bern\\, Bahnhofplatz 1\r\n');
    expect(ics).toContain('DESCRIPTION:Schluessel mitbringen\\;\\nzweite Zeile\r\n');
    expect(ics).toContain('TRIGGER:-PT1H');
    expect(ics).not.toMatch(/[^\r]\n/);
  });

  it('Ende vor Beginn oder ueber Mitternacht wird korrigiert', () => {
    expect(buildIcs({ ...base, start: '23:30', end: '22:00' }, { uid: 'u', now })).toContain('DTEND:20261216T003000');
    expect(buildIcs({ ...base, end: '11:15' }, { uid: 'u', now })).toContain('DTEND:20261215T111500');
  });

  it('Frist: ganztaegig, auch ueber den Monatswechsel, Erinnerung am Vortag', () => {
    const ics = buildIcs(
      { ...base, kind: 'frist', title: 'Zahlung', date: '2026-12-31', start: '10:00' },
      { uid: 'u', now },
    );
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101\r\n');
    expect(ics).toContain('SUMMARY:Frist: Zahlung\r\n');
    expect(ics).toContain('TRIGGER:-PT15H');
    expect(() => buildIcs({ ...base, date: '31.12.2026' }, { uid: 'u', now })).toThrow();
  });

  it('faltet lange Zeilen nach 75 Bytes, ohne UTF-8-Zeichen zu zerteilen', () => {
    const line = `SUMMARY:${'ä'.repeat(60)}`;
    const folded = foldLine(line);
    const enc = new TextEncoder();
    for (const part of folded.split('\r\n')) expect(enc.encode(part).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(line);
    expect(escapeText('a\\b')).toBe('a\\\\b');
  });

  it('Dateiname ohne Sonderzeichen', () => {
    expect(icsFileName({ ...base, title: 'Übergabe Wohnung / Zürich!' })).toBe(
      '2026-12-15-ubergabe-wohnung-zurich.ics',
    );
    expect(icsFileName({ ...base, title: '!!!' })).toBe('2026-12-15.ics');
  });
});
