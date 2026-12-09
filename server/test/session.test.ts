import { describe, expect, it } from 'vitest';
import { randomHex } from '../src/crypto.js';
import { createSessionToken, LoginLimiter, verifySessionToken } from '../src/session.js';

describe('session', () => {
  const secret = randomHex(32);

  it('gueltiges Token', () => {
    const token = createSessionToken({ exp: 2000, epoch: 3 }, secret);
    expect(verifySessionToken(token, secret, 3, 1000)).toBe(true);
  });

  it('abgelaufen, falsche Epoche, manipuliert, fremder Schluessel', () => {
    const token = createSessionToken({ exp: 2000, epoch: 3 }, secret);
    expect(verifySessionToken(token, secret, 3, 2000)).toBe(false);
    expect(verifySessionToken(token, secret, 4, 1000)).toBe(false);
    expect(verifySessionToken(token, randomHex(32), 3, 1000)).toBe(false);
    expect(verifySessionToken(undefined, secret, 3, 1000)).toBe(false);
    expect(verifySessionToken('a.b', secret, 3, 1000)).toBe(false);
    const forged = `${Buffer.from(JSON.stringify({ exp: 9e15, epoch: 3 })).toString('base64url')}.${token.split('.')[1]}`;
    expect(verifySessionToken(forged, secret, 3, 1000)).toBe(false);
  });

  it('LoginLimiter sperrt nach 5 Fehlversuchen und gibt nach dem Fenster wieder frei', () => {
    const limiter = new LoginLimiter(5, 1000);
    for (let i = 0; i < 4; i += 1) limiter.fail('ip', 0);
    expect(limiter.isBlocked('ip', 10)).toBe(false);
    limiter.fail('ip', 10);
    expect(limiter.isBlocked('ip', 20)).toBe(true);
    expect(limiter.isBlocked('andere', 20)).toBe(false);
    expect(limiter.isBlocked('ip', 1500)).toBe(false);
    limiter.fail('ip', 1600);
    limiter.reset('ip');
    expect(limiter.isBlocked('ip', 1700)).toBe(false);
  });
});
