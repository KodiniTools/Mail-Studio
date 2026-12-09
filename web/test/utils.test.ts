import { describe, expect, it } from 'vitest';
import type { MessageDetail } from '../src/types';
import {
  finalText,
  folderLabel,
  formatSize,
  forwardDraft,
  mailFrameDocument,
  openPlaceholders,
  parseAddressList,
  prefixSubject,
  previewKind,
  quoteText,
  replyDraft,
} from '../src/utils';

const ctx = { accountId: 'a1', ownEmail: 'ich@example.com', signature: 'Dinko Ramić' };

const msg: MessageDetail = {
  uid: 7,
  folder: 'INBOX',
  subject: 'Offerte',
  from: { name: 'Kundin', address: 'kundin@example.org' },
  to: [
    { name: '', address: 'Ich@Example.com' },
    { name: 'Kollege', address: 'kollege@example.org' },
  ],
  cc: [{ name: '', address: 'chef@example.org' }],
  replyTo: [],
  date: '2026-12-01T10:00:00.000Z',
  messageId: '<m1@example.org>',
  references: [],
  html: null,
  blockedImages: 0,
  text: 'Guten Tag\n> altes Zitat\n',
  seen: true,
  flagged: false,
  answered: false,
  attachments: [
    { index: 0, filename: 'logo.png', contentType: 'image/png', size: 10, inline: true },
    { index: 1, filename: 'offerte.pdf', contentType: 'application/pdf', size: 2048, inline: false },
  ],
};

describe('parseAddressList', () => {
  it('trennt an Komma, Semikolon und Zeilenumbruch, liest "Name <adresse>"', () => {
    expect(parseAddressList('A <a@b.ch>, c@d.ch; E@F.ch\n')).toEqual({
      valid: ['a@b.ch', 'c@d.ch', 'e@f.ch'],
      invalid: [],
    });
  });
  it('meldet ungueltige Eintraege und entfernt Doppelte', () => {
    expect(parseAddressList('a@b.ch, kaputt, a@b.ch, x@y')).toEqual({ valid: ['a@b.ch'], invalid: ['kaputt', 'x@y'] });
    expect(parseAddressList('  ')).toEqual({ valid: [], invalid: [] });
  });
});

describe('Entwuerfe', () => {
  it('Antwort: Empfaenger, Betreff, Signatur und Zitat getrennt vom eigenen Text', () => {
    const d = replyDraft(msg, ctx, false, 'Danke, passt.');
    expect(d.to).toBe('kundin@example.org');
    expect(d.cc).toBe('');
    expect(d.subject).toBe('Re: Offerte');
    expect(d.text).toBe('Danke, passt.\n\n-- \nDinko Ramić');
    expect(d.quoted).toContain('schrieb Kundin <kundin@example.org>:');
    expect(d.quoted).toContain('> Guten Tag\n>> altes Zitat');
    expect(d.original).toEqual({ folder: 'INBOX', uid: 7 });
    expect(finalText(d)).toBe(`${d.text}\n\n${d.quoted}\n`);
  });

  it('Allen antworten laesst die eigene Adresse weg', () => {
    const d = replyDraft(msg, ctx, true);
    expect(d.cc).toBe('kollege@example.org, chef@example.org');
  });

  it('Antwort geht an Reply-To, wenn vorhanden', () => {
    const d = replyDraft({ ...msg, replyTo: [{ name: '', address: 'antwort@example.org' }] }, ctx, false);
    expect(d.to).toBe('antwort@example.org');
  });

  it('Weiterleitung: Kopfzeilen im Zitat, nur echte Anhaenge', () => {
    const d = forwardDraft(msg, ctx);
    expect(d.subject).toBe('Fwd: Offerte');
    expect(d.to).toBe('');
    expect(d.originalAttachments).toEqual(['offerte.pdf']);
    expect(d.forwardAttachments).toBe(true);
    expect(d.quoted).toContain('Betreff: Offerte');
  });

  it('Praefixe werden nicht verdoppelt', () => {
    expect(prefixSubject('Re: Offerte', 'Re')).toBe('Re: Offerte');
    expect(prefixSubject('AW: Offerte', 'Re')).toBe('AW: Offerte');
    expect(prefixSubject('WG: Offerte', 'Fwd')).toBe('WG: Offerte');
    expect(prefixSubject('Offerte', 'Fwd')).toBe('Fwd: Offerte');
  });

  it('finalText ohne Zitat', () => {
    expect(finalText({ text: 'Hallo\n\n', quoted: '' })).toBe('Hallo\n');
    expect(quoteText('a\r\nb')).toBe('> a\n> b');
  });
});

describe('Anzeige', () => {
  it('Vorschau nur fuer harmlose Typen', () => {
    expect(previewKind('application/pdf')).toBe('pdf');
    expect(previewKind('image/PNG; name=x')).toBe('image');
    expect(previewKind('text/plain')).toBe('text');
    expect(previewKind('text/html')).toBe('none');
    expect(previewKind('image/svg+xml')).toBe('none');
    expect(previewKind('application/zip')).toBe('none');
  });

  it('iframe-Dokument sperrt Skripte immer und externe Bilder bis zur Freigabe', () => {
    const blocked = mailFrameDocument('<p>x</p>', false);
    expect(blocked).toContain("default-src 'none'; img-src data:;");
    expect(blocked).not.toContain('script-src');
    expect(mailFrameDocument('<p>x</p>', true)).toContain('img-src data: https: http:;');
  });

  it('iframe-Dokument bricht nur ueberlange Woerter um, nicht jede Zelle', () => {
    const doc = mailFrameDocument('<p>x</p>', false);
    expect(doc).toContain('overflow-wrap:break-word');
    expect(doc).not.toContain('overflow-wrap:anywhere');
  });

  it('Alt-Text blockierter Bilder bleibt klein und sprengt die Bildbox nicht', () => {
    const doc = mailFrameDocument('<img data-blocked="1" alt="Produktbild">', false);
    expect(doc).toMatch(/img\[data-blocked\]\{[^}]*font-size:11px!important[^}]*overflow:hidden/);
  });

  it('iframe-Dokument loest Sprungmarken im eigenen Dokument auf', () => {
    expect(mailFrameDocument('<p>x</p>', false)).toContain('<base href="about:srcdoc" target="_blank">');
  });

  it('Groessen und Ordnernamen', () => {
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(2048)).toBe('2 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5,0 MB');
    expect(folderLabel({ path: 'INBOX', name: 'INBOX', specialUse: '\\Inbox' })).toBe('Posteingang');
    expect(folderLabel({ path: 'Kunden/2026', name: '2026', specialUse: null })).toBe('2026');
  });

  it('findet offene Platzhalter aus Vorlagen', () => {
    expect(openPlaceholders('Guten Tag {{Name}}, Betrag {{ Betrag 1 }} und {{Name}}')).toEqual(['Name', 'Betrag 1']);
    expect(openPlaceholders('Keine Platzhalter, nur {einfache} Klammern')).toEqual([]);
  });
});
