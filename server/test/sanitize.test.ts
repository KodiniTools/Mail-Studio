import { describe, expect, it } from 'vitest';
import { extractBodyBackground, htmlToPlainText, sanitizeMailHtml } from '../src/mail/sanitize.js';

describe('sanitizeMailHtml', () => {
  it('entfernt Skripte, Event-Attribute, Formulare und Frames', () => {
    const { html } = sanitizeMailHtml(
      '<p onclick="x()">Hallo</p><script>alert(1)</script><iframe src="https://x"></iframe>' +
        '<form action="https://x"><input name="a"></form><a href="javascript:alert(1)">klick</a>',
      { allowRemoteImages: true },
    );
    expect(html).toContain('<p>Hallo</p>');
    expect(html).not.toMatch(/script|onclick|iframe|<form|<input|javascript:/i);
  });

  it('blockiert externe Bilder und zaehlt sie', () => {
    const input =
      '<img src="https://tracker.example/p.gif" alt="x"><img src="http://a.example/b.png"><img src="data:image/png;base64,AAAA">';
    const blocked = sanitizeMailHtml(input, { allowRemoteImages: false });
    expect(blocked.blockedImages).toBe(2);
    expect(blocked.html).not.toContain('tracker.example');
    expect(blocked.html).toContain('data:image/png;base64,AAAA');
    const allowed = sanitizeMailHtml(input, { allowRemoteImages: true });
    expect(allowed.blockedImages).toBe(0);
    expect(allowed.html).toContain('https://tracker.example/p.gif');
  });

  it('entfernt externe url() aus CSS, solange Bilder gesperrt sind', () => {
    const input =
      '<style>.a{background:url("https://t.example/x.png")}</style><div style="background-image:url(https://t.example/y.png)">a</div>';
    expect(sanitizeMailHtml(input, { allowRemoteImages: false }).html).not.toContain('t.example');
    expect(sanitizeMailHtml(input, { allowRemoteImages: true }).html).toContain('t.example');
  });

  it('macht Links sicher und entfernt relative Ziele', () => {
    const { html } = sanitizeMailHtml(
      '<a href="https://example.com">a</a><a href="/api/auth/logout">b</a><img src="/api/x">',
      {
        allowRemoteImages: true,
      },
    );
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).not.toContain('/api/');
  });

  it('htmlToPlainText', () => {
    expect(htmlToPlainText('<p>Hallo <b>Welt</b></p><script>x</script>')).toBe('Hallo Welt');
    expect(htmlToPlainText('<html><head><title>Betreff</title></head><body>Text</body></html>')).toBe('Text');
  });

  it('uebernimmt den Text aus title und noscript nicht in den Inhalt', () => {
    const { html } = sanitizeMailHtml(
      '<html><head><title>Rechnung 4711</title></head><body><noscript>ohne JS</noscript><p>Hallo</p></body></html>',
      { allowRemoteImages: false },
    );
    expect(html).toBe('<p>Hallo</p>');
  });

  it('erhaelt Sprungmarken innerhalb der Mail, aber keine relativen Links', () => {
    const { html } = sanitizeMailHtml(
      '<a href="#teil-2">Sprung</a><h2 id="teil-2">Teil 2</h2><a href="#x y">kaputt</a>',
      {
        allowRemoteImages: false,
      },
    );
    expect(html).toContain('<a href="#teil-2" target="_self">Sprung</a>');
    expect(html).toContain('<h2 id="teil-2">');
    expect(html).toContain('<a target="_blank" rel="noopener noreferrer nofollow">kaputt</a>');
  });

  it('erhaelt strike, nowrap und Barrierefreiheits-Attribute', () => {
    const { html } = sanitizeMailHtml(
      '<table role="presentation"><tr><td nowrap aria-label="Betrag">CHF 1</td></tr></table><strike>alt</strike><span aria-hidden="true">x</span>',
      { allowRemoteImages: false },
    );
    expect(html).toContain('role="presentation"');
    expect(html).toMatch(/<td nowrap[^>]*aria-label="Betrag"/);
    expect(html).toContain('<strike>alt</strike>');
    expect(html).toContain('aria-hidden="true"');
  });

  it('ersetzt url() nur in CSS, nicht im sichtbaren Text', () => {
    const { html } = sanitizeMailHtml(
      '<p>Beispiel: url(//example.com/x)</p><p style="background:url(https://t.example/a.png)">a</p>',
      { allowRemoteImages: false },
    );
    expect(html).toContain('Beispiel: url(//example.com/x)');
    expect(html).not.toContain('t.example');
  });

  it('schaltet Dark-Mode-Regeln der Mail ab, weil der Rahmen immer hell ist', () => {
    const { html } = sanitizeMailHtml(
      '<style>@media (prefers-color-scheme: dark){body{background:#000}}</style><p>prefers-color-scheme: dark im Text</p>',
      { allowRemoteImages: true },
    );
    expect(html).toContain('@media (prefers-color-scheme: no-dark)');
    expect(html).toContain('<p>prefers-color-scheme: dark im Text</p>');
  });

  it('uebernimmt die Hintergrundfarbe des body als Regel', () => {
    const { html } = sanitizeMailHtml('<html><body bgcolor="#1d2b44"><p>x</p></body></html>', {
      allowRemoteImages: false,
    });
    expect(html.startsWith('<style>html,body{background-color:#1d2b44}</style>')).toBe(true);
    expect(extractBodyBackground('<body style="margin:0; background-color: rgb(244, 243, 241)">')).toBe(
      'rgb(244, 243, 241)',
    );
    expect(extractBodyBackground('<body style="background:url(x.png) #333" bgcolor=white>')).toBe('white');
    expect(extractBodyBackground('<body bgcolor="red;}</style><script>">')).toBeNull();
    expect(extractBodyBackground('<p>kein body</p>')).toBeNull();
  });
});
