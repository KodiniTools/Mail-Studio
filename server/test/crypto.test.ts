import { describe, expect, it } from 'vitest';
import { decrypt, encrypt, hashPassword, randomHex, verifyPassword } from '../src/crypto.js';

describe('crypto', () => {
  const key = randomHex(32);

  it('verschluesselt und entschluesselt', () => {
    const token = encrypt('geheim äöü', key);
    expect(token).not.toContain('geheim');
    expect(decrypt(token, key)).toBe('geheim äöü');
  });

  it('erkennt Manipulation und falschen Schluessel', () => {
    const token = encrypt('geheim', key);
    const parts = token.split('.');
    parts[3] = Buffer.from('anders').toString('base64url');
    expect(() => decrypt(parts.join('.'), key)).toThrow();
    expect(() => decrypt(token, randomHex(32))).toThrow();
    expect(() => decrypt('kaputt', key)).toThrow();
  });

  it('prueft Passwoerter', () => {
    const hash = hashPassword('ein-langes-passwort');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('ein-langes-passwort', hash)).toBe(true);
    expect(verifyPassword('falsch', hash)).toBe(false);
    expect(verifyPassword('x', 'unsinn')).toBe(false);
  });
});
