/**
 * Kalendereintraege (iCalendar, RFC 5545) fuer Termine und Fristen.
 * Zeiten sind "floating": der Kalender zeigt sie in seiner eigenen Zeitzone,
 * also genau so, wie sie in der Mail stehen.
 */

export interface CalendarEvent {
  kind: 'termin' | 'frist';
  title: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM oder leer = ganztaegig */
  start: string;
  /** HH:MM oder leer = eine Stunde */
  end: string;
  location: string;
  notes: string;
}

/** Text-Werte escapen: Backslash, Semikolon, Komma, Zeilenumbruch. */
export function escapeText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Zeilen nach 75 Bytes (UTF-8) falten; Folgezeilen beginnen mit einem Leerzeichen. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = enc.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const pad = (n: number): string => String(n).padStart(2, '0');

function localStamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
}

function dateStamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

function utcStamp(d: Date): string {
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}

function parseLocal(date: string, time: string): Date {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time ? (time.split(':').map(Number) as [number, number]) : [0, 0];
  return new Date(y, m - 1, d, hh, mm);
}

export function buildIcs(event: CalendarEvent, opts: { uid: string; now?: Date }): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(event.date)) throw new Error('Ungueltiges Datum');
  const now = opts.now ?? new Date();
  const allDay = event.kind === 'frist' || !/^\d{2}:\d{2}$/.test(event.start);
  const start = parseLocal(event.date, allDay ? '' : event.start);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mail-Studio//DE',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${opts.uid}`,
    `DTSTAMP:${utcStamp(now)}`,
  ];
  if (allDay) {
    const next = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    lines.push(`DTSTART;VALUE=DATE:${dateStamp(start)}`, `DTEND;VALUE=DATE:${dateStamp(next)}`);
  } else {
    let end = /^\d{2}:\d{2}$/.test(event.end) ? parseLocal(event.date, event.end) : null;
    if (!end || end <= start) end = new Date(start.getTime() + 60 * 60 * 1000);
    lines.push(`DTSTART:${localStamp(start)}`, `DTEND:${localStamp(end)}`);
  }
  const title = event.kind === 'frist' ? `Frist: ${event.title}` : event.title;
  lines.push(`SUMMARY:${escapeText(title)}`);
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
  if (event.notes) lines.push(`DESCRIPTION:${escapeText(event.notes)}`);
  // Ganztaegig: Erinnerung am Vortag um 9 Uhr; mit Uhrzeit: eine Stunde vorher.
  lines.push(
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeText(title)}`,
    `TRIGGER:${allDay ? '-PT15H' : '-PT1H'}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  );
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** Dateiname ohne Sonderzeichen, z. B. "2026-12-31-besichtigung-bern.ics". */
export function icsFileName(event: CalendarEvent): string {
  const slug = event.title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `${event.date}${slug ? `-${slug}` : ''}.ics`;
}

/** Laedt die .ics-Datei im Browser herunter; Kalender-Apps oeffnen sie mit einem Klick. */
export function downloadIcs(event: CalendarEvent): void {
  const uid = `${crypto.randomUUID()}@mail-studio`;
  const blob = new Blob([buildIcs(event, { uid })], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = icsFileName(event);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
