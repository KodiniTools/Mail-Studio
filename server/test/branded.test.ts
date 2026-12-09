import { describe, expect, it } from 'vitest';
import { defaultDesign, markupToPlain, parseLogo, readableOn, renderBrandedHtml } from '../src/mail/branded.js';

const design = { ...defaultDesign('Muster AG'), accent: '#aa3300', headerBg: '#112233' };

describe('Gestaltete Mail', () => {
  it('setzt Kopfzeile, Titel, Infobox, Liste und Knopf aus der Auszeichnung', () => {
    const html = renderBrandedHtml(
      '# Ihre Offerte\n\nGuten Tag\n\nOfferte-Nr.: OF-1\nTotal: CHF 4250.00\n\n- Konzept\n- Umsetzung\n\n[Offerte bestätigen](https://muster.ch/ok)\n\n-- \nMuster AG\nhttps://muster.ch',
      '',
      design,
      null,
    );
    expect(html).toContain('background:#112233');
    expect(html).toContain('>Muster AG</td>');
    expect(html).toMatch(/<h1[^>]*color:#aa3300[^>]*>Ihre Offerte<\/h1>/);
    expect(html).toContain('>Offerte-Nr.</td>');
    expect(html).toContain('<li');
    expect(html).toContain('href="https://muster.ch/ok"');
    expect(html).toContain('>Offerte bestätigen</a>');
    // Signatur landet in der Fusszeile, mit klickbarem Link
    expect(html).toContain('<a href="https://muster.ch"');
  });

  it('escaped Text und Links, eigenes HTML wird nie ausgefuehrt', () => {
    const html = renderBrandedHtml(
      '<script>alert(1)</script> siehe <https://x.ch/?a=1&b=2>\n\n[Klick](https://x.ch/"onmouseover=alert(1))',
      '',
      design,
      null,
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('href="https://x.ch/?a=1&amp;b=2"');
    expect(html).not.toMatch(/"onmouseover/);
  });

  it('nutzt das Logo nur ueber die uebergebene Quelle und laesst leere Kopfzeile weg', () => {
    expect(renderBrandedHtml('Hallo', '', design, 'cid:logo')).toContain('src="cid:logo"');
    const noHeader = renderBrandedHtml('Hallo', '', { ...design, brandName: '' }, null);
    expect(noHeader).not.toContain('background:#112233');
  });

  it('haengt das Zitat grau an', () => {
    const html = renderBrandedHtml('Danke!', 'Am Mo schrieb X:\n> Frage', design, null);
    expect(html).toContain('border-left:3px solid');
    expect(html).toContain('&gt; Frage');
  });

  it('Textfassung und Hilfsfunktionen', () => {
    expect(markupToPlain('# Titel\n\n[Ansehen](https://x.ch)\nText')).toBe('Titel\n\nAnsehen: https://x.ch\nText');
    expect(readableOn('#ffffff')).toBe('#14213a');
    expect(readableOn('#0a1324')).toBe('#ffffff');
    expect(parseLogo('data:image/png;base64,iVBORw0KGgo=')?.contentType).toBe('image/png');
    expect(parseLogo('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(parseLogo('https://x.ch/logo.png')).toBeNull();
  });
});
