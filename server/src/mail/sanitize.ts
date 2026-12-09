import sanitizeHtml from 'sanitize-html';

export interface SanitizeResult {
  html: string;
  /** Anzahl nicht geladener externer Bilder (Schutz vor Zaehlpixeln). */
  blockedImages: number;
}

const REMOTE_CSS_URL = /url\(\s*(['"]?)\s*(?:https?:)?\/\/[^)]*\)/gi;

/**
 * Entfernt alles Aktive (Skripte, Formulare, Event-Attribute, Frames) aus Mail-HTML.
 * Externe Bilder werden nur geladen, wenn allowRemoteImages gesetzt ist.
 * Das Ergebnis wird im Frontend zusaetzlich in einem iframe mit sandbox und eigener CSP angezeigt.
 */
export function sanitizeMailHtml(input: string, opts: { allowRemoteImages: boolean }): SanitizeResult {
  let blockedImages = 0;

  let html = sanitizeHtml(input, {
    allowedTags: [
      ...sanitizeHtml.defaults.allowedTags,
      'img', 'style', 'center', 'font', 'h1', 'h2', 'u', 'del', 'ins', 'address',
    ],
    allowVulnerableTags: true,
    allowedAttributes: {
      '*': [
        'style', 'class', 'align', 'valign', 'width', 'height', 'bgcolor', 'color', 'dir', 'lang',
        'title', 'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'face', 'size',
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

  if (!opts.allowRemoteImages) {
    html = html.replace(REMOTE_CSS_URL, 'none');
  }
  return { html, blockedImages };
}

/** Notbehelf fuer Mails ohne Textteil. */
export function htmlToPlainText(html: string): string {
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
