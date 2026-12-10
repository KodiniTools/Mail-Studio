import { describe, expect, it } from 'vitest';
import type { DigestItem } from '../src/types';
import { groupDigest, splitSignature } from '../src/utils';

describe('Claude-Helfer', () => {
  it('splitSignature trennt Text und Signatur', () => {
    expect(splitSignature('Hallo\n\n-- \nDinko Ramić', 'Dinko Ramić')).toEqual({
      body: 'Hallo',
      block: '\n\n-- \nDinko Ramić',
    });
    expect(splitSignature('\n\n-- \nDinko Ramić', 'Dinko Ramić')).toEqual({ body: '', block: '\n\n-- \nDinko Ramić' });
    expect(splitSignature('Hallo ohne Signatur', 'Dinko Ramić')).toEqual({ body: 'Hallo ohne Signatur', block: '' });
    expect(splitSignature('Hallo', '')).toEqual({ body: 'Hallo', block: '' });
  });

  it('groupDigest sortiert nach Dringlichkeit, laesst leere Gruppen weg, Verdacht zuerst', () => {
    const item = (uid: number, category: DigestItem['category'], suspicious = false): DigestItem => ({
      uid,
      category,
      suspicious,
      summary: '',
      action: '',
      subject: '',
      from: null,
      date: null,
      hasAttachments: false,
    });
    const groups = groupDigest([item(1, 'werbung'), item(2, 'antwort'), item(3, 'aufgabe'), item(4, 'aufgabe', true)]);
    expect(groups.map((g) => [g.category, g.items.map((i) => i.uid)])).toEqual([
      ['antwort', [2]],
      ['aufgabe', [4, 3]],
      ['werbung', [1]],
    ]);
    expect(groups[0]?.label).toBe('Braucht eine Antwort');
    expect(groupDigest([])).toEqual([]);
  });
});
