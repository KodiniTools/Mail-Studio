import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

const SCRYPT_N = 1 << 15;
const SCRYPT_OPTS = { N: SCRYPT_N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 } as const;

/** AES-256-GCM. Ausgabe: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encrypt(plain: string, keyHex: string): string {
  const key = Buffer.from(keyHex, 'hex');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(token: string, keyHex: string): string {
  const [version, ivB64, tagB64, ctB64] = token.split('.');
  if (version !== 'v1' || !ivB64 || !tagB64 || ctB64 === undefined) {
    throw new Error('Unbekanntes Format der verschluesselten Daten');
  }
  const key = Buffer.from(keyHex, 'hex');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64url')), decipher.final()]).toString('utf8');
}

/** Format: scrypt$<N>$<salt>$<hash> */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32, SCRYPT_OPTS);
  return `scrypt$${SCRYPT_N}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [algo, nStr, saltB64, hashB64] = stored.split('$');
  const n = Number(nStr);
  if (algo !== 'scrypt' || !Number.isInteger(n) || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64url');
  const actual = scryptSync(password, Buffer.from(saltB64, 'base64url'), expected.length, {
    ...SCRYPT_OPTS,
    N: n,
  });
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function hmacSign(data: string, secretHex: string): string {
  return createHmac('sha256', Buffer.from(secretHex, 'hex')).update(data).digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function randomHex(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}
