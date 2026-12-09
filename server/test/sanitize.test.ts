import { describe, expect, it } from 'vitest';
import { htmlToPlainText, sanitizeMailHtml } from '../src/mail/sanitize.js';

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
    const input = '<img src="https://tracker.example/p.gif" alt="x"><img src="http://a.example/b.png"><img src="data:image/png;base64,AAAA">';
    const blocked = sanitizeMailHtml(input, { allowRemoteImages: false });
    expect(blocked.blockedImages).toBe(2);
    expect(blocked.html).not.toContain('tracker.example');
    expect(blocked.html).toContain('data:image/png;base64,AAAA');
    const allowed = sanitizeMailHtml(input, { allowRemoteImages: true });
    expect(allowed.blockedImages).toBe(0);
    expect(allowed.html).toContain('https://tracker.example/p.gif');
  });

  it('entfernt externe url() aus CSS, solange Bilder gesperrt sind', () => {
    const input = '<style>.a{background:url("https://t.example/x.png")}</style><div style="background-image:url(https://t.example/y.png)">a</div>';
    expect(sanitizeMailHtml(input, { allowRemoteImages: false }).html).not.toContain('t.example');
    expect(sanitizeMailHtml(input, { allowRemoteImages: true }).html).toContain('t.example');
  });

  it('macht Links sicher und entfernt relative Ziele', () => {
    const { html } = sanitizeMailHtml('<a href="https://example.com">a</a><a href="/api/auth/logout">b</a><img src="/api/x">', {
      allowRemoteImages: true,
    });
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).not.toContain('/api/');
  });

  it('htmlToPlainText', () => {
    expect(htmlToPlainText('<p>Hallo <b>Welt</b></p><script>x</script>')).toBe('Hallo Welt');
  });
});
