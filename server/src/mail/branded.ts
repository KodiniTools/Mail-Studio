/**
 * Gestaltete HTML-Fassung ausgehender Mails.
 *
 * Geschrieben wird weiter als Text. Eine kleine Auszeichnung steuert das Layout:
 *   # Titel                  -> Ueberschrift in der Akzentfarbe
 *   - Punkt                  -> Liste (ganzer Absatz)
 *   Bezeichnung: Wert        -> Infobox (ganzer Absatz, mindestens 2 Zeilen)
 *   [Knopftext](https://...) -> Knopf (eigene Zeile)
 * Alles wird escaped; es gibt keinen Weg, eigenes HTML einzuschleusen.
 */

export interface MailDesign {
  /** Name in der Kopfzeile, z. B. Firmenname. */
  brandName: string;
  /** Logo als data:-URL (PNG, JPEG oder GIF) oder leer. */
  logo: string;
  headerBg: string;
  headerText: string;
  /** Titel und Knoepfe. */
  accent: string;
  text: string;
  /** Flaeche um die Mail herum. */
  background: string;
}

export const LOGO_CID = 'brand-logo@mail-studio';
export const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
export const LOGO_DATA_URL = /^data:(image\/(?:png|jpeg|gif));base64,([A-Za-z0-9+/]+={0,2})$/;

export function defaultDesign(brandName: string): MailDesign {
  return {
    brandName,
    logo: '',
    headerBg: '#0a1324',
    headerText: '#f2eee2',
    accent: '#8f6320',
    text: '#14213a',
    background: '#f6f5f1',
  };
}

export function parseLogo(logo: string): { contentType: string; content: Buffer } | null {
  const m = LOGO_DATA_URL.exec(logo);
  return m ? { contentType: m[1]!, content: Buffer.from(m[2]!, 'base64') } : null;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const URL_RE = /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)]/g;
const BUTTON_RE = /^\[([^\]\n]{1,80})\]\((https?:\/\/[^\s)]+)\)$/;
const PAIR_RE = /^([^:\n]{1,40}):[ \t]+(\S.*)$/;
const FONT = 'font-family:Arial,Helvetica,sans-serif;';

/** Text mit Zeilenumbruechen und klickbaren Links. Links auf dem Rohtext finden, jedes Stueck einzeln escapen. */
function inline(text: string, link: string): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    out += esc(text.slice(last, m.index));
    out += `<a href="${esc(m[0])}" style="color:${link};text-decoration:underline">${esc(m[0])}</a>`;
    last = m.index + m[0].length;
  }
  return (out + esc(text.slice(last))).replace(/\n/g, '<br>');
}

/** Weiss oder Dunkel, je nachdem was auf der Flaeche besser lesbar ist. */
export function readableOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const l = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return l > 0.4 ? '#14213a' : '#ffffff';
}

/** Hellere Variante einer Farbe fuer Linien und Flaechen. */
function mix(hex: string, withHex: string, amount: number): string {
  const a = parseInt(hex.slice(1), 16);
  const b = parseInt(withHex.slice(1), 16);
  const ch = (v: number, s: number) => (v >> s) & 255;
  const out = [16, 8, 0].map((s) => Math.round(ch(a, s) * (1 - amount) + ch(b, s) * amount));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function renderBlocks(text: string, d: MailDesign): string {
  const soft = mix(d.text, '#ffffff', 0.94);
  const line = mix(d.text, '#ffffff', 0.85);
  const muted = mix(d.text, '#ffffff', 0.35);
  const p = (html: string) =>
    `<p style="margin:0 0 14px;${FONT}font-size:15px;line-height:1.6;color:${d.text}">${html}</p>`;
  const blocks = text
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n[ \t]*\n+/);
  return blocks
    .map((block) => {
      const lines = block.split('\n');
      if (lines.length === 1 && lines[0]!.startsWith('# ')) {
        return `<h1 style="margin:0 0 18px;${FONT}font-size:25px;line-height:1.2;font-weight:normal;color:${d.accent}">${esc(lines[0]!.slice(2).trim())}</h1>`;
      }
      if (lines.length === 1 && BUTTON_RE.test(lines[0]!.trim())) {
        const [, label, href] = BUTTON_RE.exec(lines[0]!.trim())!;
        return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 18px"><tr><td bgcolor="${d.accent}" style="border-radius:999px;background:${d.accent}"><a href="${esc(href!)}" style="display:inline-block;padding:13px 30px;${FONT}font-size:15px;text-decoration:none;border-radius:999px;color:${readableOn(d.accent)}">${esc(label!)}</a></td></tr></table>`;
      }
      if (lines.every((l) => /^[-*] /.test(l))) {
        const items = lines
          .map(
            (l) =>
              `<li style="margin:0 0 6px;${FONT}font-size:15px;line-height:1.5;color:${d.text}">${inline(l.slice(2), d.accent)}</li>`,
          )
          .join('');
        return `<ul style="margin:0 0 14px;padding-left:22px">${items}</ul>`;
      }
      if (lines.length >= 2 && lines.every((l) => PAIR_RE.test(l))) {
        const rows = lines
          .map((l) => {
            const [, k, v] = PAIR_RE.exec(l)!;
            return `<tr><td style="${FONT}font-size:13px;color:${muted};padding:5px 12px 5px 0;vertical-align:top">${esc(k!.trim())}</td><td align="right" style="${FONT}font-size:15px;color:${d.text};padding:5px 0">${inline(v!, d.accent)}</td></tr>`;
          })
          .join('');
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${soft};border:1px solid ${line};border-radius:12px;margin:4px 0 16px"><tr><td style="padding:12px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows}</table></td></tr></table>`;
      }
      return p(inline(block, d.accent));
    })
    .join('');
}

/**
 * Baut das komplette HTML-Dokument.
 * body: eigener Text samt Signatur (nach "-- "), quoted: Zitat der Ursprungsmail.
 * logoSrc: "cid:..." beim Versand, data:-URL in der Vorschau.
 */
export function renderBrandedHtml(body: string, quoted: string, d: MailDesign, logoSrc: string | null): string {
  const normalized = body.replace(/\r\n/g, '\n');
  const sigAt = normalized.lastIndexOf('\n-- \n');
  const content = sigAt >= 0 ? normalized.slice(0, sigAt) : normalized;
  const signature = sigAt >= 0 ? normalized.slice(sigAt + 5).trim() : '';
  const line = mix(d.text, '#ffffff', 0.85);
  const muted = mix(d.text, '#ffffff', 0.35);

  const logo = logoSrc
    ? `<td style="padding-right:12px"><img src="${esc(logoSrc)}" alt="" height="36" style="display:block;height:36px;width:auto;max-width:160px;border:0"></td>`
    : '';
  const brand = d.brandName.trim()
    ? `<td style="${FONT}font-size:19px;color:${d.headerText}">${esc(d.brandName.trim())}</td>`
    : '';
  const header =
    logo || brand
      ? `<tr><td bgcolor="${d.headerBg}" style="background:${d.headerBg};padding:18px 28px"><table role="presentation" cellpadding="0" cellspacing="0"><tr>${logo}${brand}</tr></table></td></tr>`
      : '';
  const footer = signature
    ? `<tr><td style="padding:18px 28px 24px;border-top:1px solid ${line}"><p style="margin:0;${FONT}font-size:13px;line-height:1.6;color:${muted}">${inline(signature, d.accent)}</p></td></tr>`
    : '';
  const quote = quoted.trim()
    ? `<tr><td style="padding:0 28px 24px"><div style="border-left:3px solid ${line};padding-left:12px;${FONT}font-size:13px;line-height:1.5;color:${muted}">${inline(quoted.trim(), d.accent)}</div></td></tr>`
    : '';

  return [
    '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"></head>',
    `<body style="margin:0;padding:0;background:${d.background}" bgcolor="${d.background}">`,
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${d.background}" style="background:${d.background}"><tr><td align="center" style="padding:24px 12px">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:8px;overflow:hidden">',
    header,
    `<tr><td style="padding:28px 28px 10px">${renderBlocks(content, d)}</td></tr>`,
    footer,
    quote,
    '</table></td></tr></table></body></html>',
  ].join('');
}

/** Textfassung derselben Mail: Auszeichnung lesbar aufloesen. */
export function markupToPlain(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => {
      if (l.startsWith('# ')) return l.slice(2).trim();
      const b = BUTTON_RE.exec(l.trim());
      return b ? `${b[1]}: ${b[2]}` : l;
    })
    .join('\n');
}
