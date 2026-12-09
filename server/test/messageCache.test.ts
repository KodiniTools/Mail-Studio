import { describe, expect, it } from 'vitest';
import { MessageCache } from '../src/mail/messageCache.js';

describe('MessageCache', () => {
  it('haelt die Byte-Obergrenze ein und verdraengt die aeltesten Eintraege', () => {
    const cache = new MessageCache<string>(100, 60_000);
    cache.set('a', 'A', 40);
    cache.set('b', 'B', 40);
    cache.set('c', 'C', 40);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe('B');
    expect(cache.get('c')).toBe('C');
    expect(cache.bytes).toBe(80);
  });

  it('speichert nichts, was allein groesser als die Obergrenze ist, und behaelt den Rest', () => {
    const cache = new MessageCache<string>(100, 60_000);
    cache.set('a', 'A', 30);
    cache.set('riesig', 'X', 101);
    expect(cache.get('riesig')).toBeUndefined();
    expect(cache.get('a')).toBe('A');
    expect(cache.bytes).toBe(30);
  });

  it('ueberschreibt einen Schluessel ohne doppelte Zaehlung', () => {
    const cache = new MessageCache<string>(100, 60_000);
    cache.set('a', 'A1', 60);
    cache.set('a', 'A2', 70);
    expect(cache.get('a')).toBe('A2');
    expect(cache.bytes).toBe(70);
    expect(cache.size).toBe(1);
  });

  it('laesst Eintraege nach der Ablaufzeit verfallen und gibt ihre Bytes frei', () => {
    let now = 0;
    const cache = new MessageCache<string>(100, 1000, () => now);
    cache.set('a', 'A', 50);
    now = 999;
    expect(cache.get('a')).toBe('A');
    now = 1000;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.bytes).toBe(0);
  });

  it('raeumt abgelaufene Eintraege beim Schreiben weg, statt frische zu verdraengen', () => {
    let now = 0;
    const cache = new MessageCache<string>(100, 1000, () => now);
    cache.set('alt', 'A', 60);
    now = 500;
    cache.set('frisch', 'F', 30);
    now = 1200;
    cache.set('neu', 'N', 60);
    expect(cache.get('frisch')).toBe('F');
    expect(cache.get('neu')).toBe('N');
    expect(cache.bytes).toBe(90);
  });

  it('loescht gezielt nach Praefix', () => {
    const cache = new MessageCache<string>(100, 60_000);
    cache.set('k1\u0000INBOX\u00001', 'x', 10);
    cache.set('k2\u0000INBOX\u00001', 'y', 10);
    cache.deleteWhere((key) => key.startsWith('k1\u0000'));
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(10);
  });
});
