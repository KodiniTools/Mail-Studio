import sanitizeHtml from 'sanitize-html';

export interface SanitizeResult {
  html: string;
  /** Anzahl nicht geladener externer Bilder (Schutz vor Zaehlpixeln). */
  blockedImages: number;
}

const REMOTE_CSS_URL = /url\(\s*(['"]?)\s*(?:https?:)?\/\/[^)]*\)/gi;
/** Dark-Mode-Regeln der Mail: der Rahmen zeigt Mails immer hell an, sonst entstehen Mischflaechen. */
const DARK_MEDIA = /prefers-color-scheme\s*:\s*dark/gi;
/** Nur CSS-Inhalte bearbeiten, nie sichtbaren Text. Die Ausgabe von sanitize-html quotet Attribute immer mit ". */
const STYLE_BLOCK = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
const STYLE_ATTR = /(\sstyle=")([^"]*)(")/gi;
/** Erlaubte Farbwerte fuer den uebernommenen body-Hintergrund. */
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|[a-z]{3,20}|rgba?\(\s*[\d.\s,%]+\))$/i;
const FRAGMENT_HREF = /^#[\w.:-]+$/;
const NON_TEXT_TAGS = ['script', 'style', 'textarea', 'option', 'noscript', 'title'];

/**
 * Entfernt alles Aktive (Skripte, Formulare, Event-Attribute, Frames) aus Mail-HTML.
 * Externe Bilder werden nur geladen, wenn allowRemoteImages gesetzt ist.
 * Das Ergebnis wird im Frontend zusaetzlich in einem iframe mit sandbox und eigener CSP angezeigt.
 */
export function sanitizeMailHtml(input: string, opts: { allowRemoteImages: boolean }): SanitizeResult {
  let blockedImages = 0;
  const bodyBackground = extractBodyBackground(input);

  let html = sanitizeHtml(input, {
    // title und noscript: Inhalt nicht als Text in die Mail uebernehmen.
    nonTextTags: NON_TEXT_TAGS,
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'img',
      'style',
      'center',
      'font',
      'h1',
      'h2',
      'u',
      'del',
      'ins',
      'address',
      'strike',
    ],
    allowVulnerableTags: true,
    allowedAttributes: {
      '*': [
        'style',
        'class',
        'align',
        'valign',
        'width',
        'height',
        'bgcolor',
        'color',
        'dir',
        'lang',
        'title',
        'border',
        'cellpadding',
        'cellspacing',
        'colspan',
        'rowspan',
        'face',
        'size',
        'id',
        'nowrap',
        'role',
        'aria-hidden',
        'aria-label',
      ],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'width', 'height', 'data-blocked'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'tel'],
    allowedSchemesByTag: { img: ['data', 'http', 'https'] },
    allowProtocolRelative: false,
    transformTags: {
      a: (tagName, attribs) => {
        const href = attribs.href ?? '';
        // Sprungmarke innerhalb der Mail: im selben Dokument bleiben.
        if (FRAGMENT_HREF.test(href)) return { tagName, attribs: { ...attribs, target: '_self' } };
        const out: Record<string, string> = { ...attribs, target: '_blank', rel: 'noopener noreferrer nofollow' };
        // Relative Links wuerden auf die App selbst zeigen.
        if (href && !/^(https?:|mailto:|tel:)/i.test(href)) delete out.href;
        return { tagName, attribs: out };
      },
      img: (tagName, attribs) => {
        const src = attribs.src ?? '';
        const out: Record<string, string> = { ...attribs };
        if (/^data:image\//i.test(src)) return { tagName, attribs: out };
        if (/^https?:\/\//i.test(src) && opts.allowRemoteImages) return { tagName, attribs: out };
        if (/^https?:\/\//i.test(src)) {
          blockedImages += 1;
          out['data-blocked'] = '1';
        }
        delete out.src;
        return { tagName, attribs: out };
      },
    },
  });

  const fixCss = (css: string) => {
    let out = css.replace(DARK_MEDIA, 'prefers-color-scheme: no-dark');
    if (!opts.allowRemoteImages) out = out.replace(REMOTE_CSS_URL, 'none');
    return out;
  };
  html = html
    .replace(STYLE_BLOCK, (_m, open: string, css: string, close: string) => open + fixCss(css) + close)
    .replace(STYLE_ATTR, (_m, pre: string, css: string, post: string) => pre + fixCss(css) + post);

  // body wird entfernt; seine Hintergrundfarbe als Regel fuer den Rahmen erhalten.
  if (bodyBackground) html = `<style>html,body{background-color:${bodyBackground}}</style>${html}`;
  return { html, blockedImages };
}

/** Hintergrundfarbe aus bgcolor oder style des body-Tags, nur wenn sie ein eindeutiger Farbwert ist. */
export function extractBodyBackground(input: string): string | null {
  const body = /<body\b([^>]*)>/i.exec(input)?.[1];
  if (!body) return null;
  const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(body);
  const style = attr('style');
  const css = style ? (style[1] ?? style[2] ?? style[3] ?? '') : '';
  const fromStyle = /(?:^|;)\s*background(?:-color)?\s*:\s*([^;!]+)/i.exec(css)?.[1]?.trim();
  const bg = attr('bgcolor');
  const fromAttr = bg ? (bg[1] ?? bg[2] ?? bg[3])?.trim() : undefined;
  for (const value of [fromStyle, fromAttr]) if (value && SAFE_COLOR.test(value)) return value;
  return null;
}

/** Notbehelf fuer Mails ohne Textteil. */
export function htmlToPlainText(html: string): string {
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {}, nonTextTags: NON_TEXT_TAGS })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
