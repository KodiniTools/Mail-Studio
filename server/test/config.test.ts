import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = {
  APP_BASE_URL: 'https://mail.example.ch',
  APP_MASTER_KEY: 'a'.repeat(64),
  SESSION_SECRET: 'b'.repeat(64),
};

describe('Konfiguration: TRUST_PROXY', () => {
  it('Standard ist loopback', () => {
    expect(loadConfig(base).trustProxy).toBe('loopback');
  });

  it('akzeptiert Listen, Zahlen und false', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: 'loopback, uniquelocal' }).trustProxy).toBe('loopback,uniquelocal');
    expect(loadConfig({ ...base, TRUST_PROXY: '10.0.0.0/8,::1' }).trustProxy).toBe('10.0.0.0/8,::1');
    expect(loadConfig({ ...base, TRUST_PROXY: '1' }).trustProxy).toBe(1);
    expect(loadConfig({ ...base, TRUST_PROXY: 'false' }).trustProxy).toBe(false);
  });

  it('lehnt true und Unsinn ab', () => {
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'true' })).toThrow(/TRUST_PROXY/);
    expect(() => loadConfig({ ...base, TRUST_PROXY: 'loopback;rm' })).toThrow(/TRUST_PROXY/);
  });
});
