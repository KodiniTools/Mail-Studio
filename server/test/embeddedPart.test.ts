import { simpleParser } from 'mailparser';
import { describe, expect, it } from 'vitest';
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
