import { simpleParser } from 'mailparser';
import { describe, expect, it } from 'vitest';
import type { MessageStructureObject } from 'imapflow';
import { hasAttachment } from '../src/mail/imap.js';
import { isEmbeddedPart } from '../src/routes/mail.js';

describe('isEmbeddedPart', () => {
  it('PDF mit Content-ID in multipart/related ist ein echter Anhang, das Logo daneben nicht', async () => {
    const parsed = await simpleParser(
      [
        'From: Stadt <racun@example.hr>',
        'Subject: Monatsrechnung',
        'MIME-Version: 1.0',
        'Content-Type: multipart/related; boundary="r"',
        '',
        '--r',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<p>Rechnung im Anhang <img src="cid:logo@x"></p>',
        '--r',
        'Content-Type: image/png; name="logo.png"',
        'Content-ID: <logo@x>',
        'Content-Disposition: inline; filename="logo.png"',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from('png').toString('base64'),
        '--r',
        'Content-Type: application/pdf; name="racun.pdf"',
        'Content-ID: <racun@x>',
        'Content-Disposition: attachment; filename="racun.pdf"',
        'Content-Transfer-Encoding: base64',
        '',
        Buffer.from('%PDF-1.4').toString('base64'),
        '--r--',
      ].join('\r\n'),
    );
    const byName = new Map(parsed.attachments.map((a) => [a.filename, a]));
    // mailparser markiert beide als "related"; nur das Bild gilt als eingebettet.
    expect(byName.get('racun.pdf')!.related).toBe(true);
    expect(isEmbeddedPart(byName.get('racun.pdf')!)).toBe(false);
    expect(isEmbeddedPart(byName.get('logo.png')!)).toBe(true);
  });

  it('normaler Anhang ohne Content-ID bleibt ein Anhang', () => {
    expect(isEmbeddedPart({ contentType: 'image/png' })).toBe(false);
    expect(isEmbeddedPart({ related: true, contentType: 'IMAGE/JPEG' })).toBe(true);
  });
});

describe('hasAttachment (Bueroklammer in der Liste)', () => {
  const logo = {
    type: 'image/png',
    id: '<logo@x>',
    parameters: { name: 'logo.png' },
  } as unknown as MessageStructureObject;
  const pdf = {
    type: 'application/pdf',
    disposition: 'attachment',
    dispositionParameters: { filename: 'racun.pdf' },
  } as unknown as MessageStructureObject;
  const html = { type: 'text/html' } as unknown as MessageStructureObject;
  const multi = (type: string, ...childNodes: MessageStructureObject[]) =>
    ({ type, childNodes }) as unknown as MessageStructureObject;

  it('nur eingebettete Logos: keine Bueroklammer', () => {
    expect(hasAttachment(multi('multipart/related', html, logo))).toBe(false);
    // Auch verschachtelt und wenn der Absender das Logo als "attachment" kennzeichnet.
    const marked = { ...logo, disposition: 'attachment' } as unknown as MessageStructureObject;
    expect(hasAttachment(multi('multipart/mixed', multi('multipart/related', html, marked)))).toBe(false);
  });

  it('Logo plus PDF: Bueroklammer', () => {
    expect(hasAttachment(multi('multipart/mixed', multi('multipart/related', html, logo), pdf))).toBe(true);
    expect(hasAttachment(multi('multipart/related', html, logo, pdf))).toBe(true);
  });

  it('iPhone-Foto mit "inline" in multipart/mixed zaehlt, reiner Text nicht', () => {
    const photo = {
      type: 'image/jpeg',
      disposition: 'inline',
      dispositionParameters: { filename: 'PHOTO-1.jpg' },
    } as unknown as MessageStructureObject;
    const plain = { type: 'text/plain', disposition: 'inline' } as unknown as MessageStructureObject;
    expect(hasAttachment(multi('multipart/mixed', plain, photo))).toBe(true);
    expect(hasAttachment(multi('multipart/alternative', plain, html))).toBe(false);
    expect(hasAttachment(plain)).toBe(false);
    // Foto ohne Content-ID in multipart/related ist kein Logo, das im Text steht.
    expect(hasAttachment(multi('multipart/related', html, photo))).toBe(true);
  });

  it('Bild als normaler Anhang (nicht in multipart/related) zaehlt', () => {
    expect(hasAttachment(multi('multipart/mixed', html, logo))).toBe(true);
  });
});
