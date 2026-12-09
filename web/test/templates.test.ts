import { describe, expect, it } from 'vitest';
import { TEMPLATES } from '../src/templates';
import { openPlaceholders } from '../src/utils';

describe('Vorlagen', () => {
  it('haben eindeutige ids, Titel und Platzhalter', () => {
    expect(new Set(TEMPLATES.map((t) => t.id)).size).toBe(TEMPLATES.length);
    for (const t of TEMPLATES) {
      expect(t.body.startsWith('# ')).toBe(true);
      expect(openPlaceholders(t.body).length).toBeGreaterThan(0);
      // Keine Signatur in der Vorlage: die kommt aus dem Konto.
      expect(t.body).not.toContain('\n-- \n');
    }
  });
});
