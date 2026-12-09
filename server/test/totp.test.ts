import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, generateTotpSecret, hotp, totpCounter, verifyTotp } from '../src/totp.js';

// Testvektoren aus RFC 6238 (SHA-1, Geheimnis "12345678901234567890"), auf 6 Stellen gekuerzt.
const SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('totp', () => {
  it('Base32 hin und zurueck', () => {
    expect(SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(base32Decode(SECRET).toString()).toBe('12345678901234567890');
    expect(base32Decode('gezd gnbv').toString()).toBe('12345');
    expect(() => base32Decode('1!')).toThrow();
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });

  it('stimmt mit RFC 6238 ueberein', () => {
    expect(hotp(SECRET, totpCounter(59_000))).toBe('287082');
    expect(hotp(SECRET, totpCounter(1111111109_000))).toBe('081804');
    expect(hotp(SECRET, totpCounter(1234567890_000))).toBe('005924');
  });

  it('akzeptiert +-1 Zeitfenster, sonst nichts', () => {
    const now = 1111111109_000;
    const c = totpCounter(now);
    expect(verifyTotp(SECRET, '081804', now)).toBe(c);
    expect(verifyTotp(SECRET, hotp(SECRET, c - 1), now)).toBe(c - 1);
    expect(verifyTotp(SECRET, hotp(SECRET, c + 1), now)).toBe(c + 1);
    expect(verifyTotp(SECRET, hotp(SECRET, c + 2), now)).toBeNull();
    expect(verifyTotp(SECRET, '12345', now)).toBeNull();
    expect(verifyTotp(SECRET, 'abcdef', now)).toBeNull();
  });

  it('lehnt einen bereits benutzten Code ab', () => {
    const now = 1111111109_000;
    const c = totpCounter(now);
    expect(verifyTotp(SECRET, '081804', now, c)).toBeNull();
    expect(verifyTotp(SECRET, '081804', now, c - 1)).toBe(c);
  });
});
