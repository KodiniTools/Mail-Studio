import path from 'node:path';
import { z } from 'zod';

const hex32 = z.string().regex(/^[0-9a-fA-F]{64}$/, 'muss 64 Hex-Zeichen (32 Byte) sein');

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3090),
  HOST: z.string().default('127.0.0.1'),
  APP_BASE_URL: z.string().url(),
  APP_MASTER_KEY: hex32,
  SESSION_SECRET: hex32,
  SESSION_HOURS: z.coerce.number().int().min(1).max(720).default(12),
  DATA_DIR: z.string().default('./data'),
  WEB_DIST: z.string().default('../web/dist'),
  ANTHROPIC_API_KEY: z.string().default(''),
  ANTHROPIC_MODEL: z.string().default('claude-sonnet-5-5'),
  MS_CLIENT_ID: z.string().default(''),
  MS_CLIENT_SECRET: z.string().default(''),
  MS_TENANT: z.string().default('common'),
  /** Google Drive (Anhaenge speichern); OAuth-Client vom Typ Webanwendung. */
  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  /**
   * Welchen Proxys X-Forwarded-For geglaubt wird (Express "trust proxy").
   * Kommaliste aus loopback, linklocal, uniquelocal, IPs und CIDRs, oder Anzahl Hops, oder false.
   * "true" ist bewusst nicht erlaubt: dann koennte jeder die IP der Login-Sperre faelschen.
   */
  TRUST_PROXY: z
    .string()
    .trim()
    .default('loopback')
    .refine(
      (v) =>
        /^(false|0|\d+)$/.test(v) ||
        v.split(',').every((p) => /^(loopback|linklocal|uniquelocal|[0-9a-fA-F.:]+(\/\d{1,3})?)$/.test(p.trim())),
      'erwartet loopback/linklocal/uniquelocal, IPs/CIDRs (kommagetrennt), eine Zahl oder false',
    ),
  /** Nur fuer lokale Tests: TLS-Zertifikate der Mailserver nicht pruefen. */
  MAIL_TLS_INSECURE: z.enum(['0', '1']).default('0'),
});

export interface AppConfig {
  port: number;
  host: string;
  baseUrl: URL;
  masterKey: string;
  sessionSecret: string;
  sessionHours: number;
  dataDir: string;
  webDist: string;
  anthropicApiKey: string;
  anthropicModel: string;
  ms: { clientId: string; clientSecret: string; tenant: string };
  google: { clientId: string; clientSecret: string };
  mailTlsInsecure: boolean;
  trustProxy: false | number | string;
}

function parseTrustProxy(value: string): false | number | string {
  if (value === 'false' || value === '0') return false;
  if (/^\d+$/.test(value)) return Number(value);
  return value
    .split(',')
    .map((p) => p.trim())
    .join(',');
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Ungueltige Konfiguration (.env):\n${lines.join('\n')}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    host: e.HOST,
    baseUrl: new URL(e.APP_BASE_URL),
    masterKey: e.APP_MASTER_KEY,
    sessionSecret: e.SESSION_SECRET,
    sessionHours: e.SESSION_HOURS,
    dataDir: path.resolve(e.DATA_DIR),
    webDist: path.resolve(e.WEB_DIST),
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    anthropicModel: e.ANTHROPIC_MODEL,
    ms: { clientId: e.MS_CLIENT_ID, clientSecret: e.MS_CLIENT_SECRET, tenant: e.MS_TENANT },
    google: { clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET },
    mailTlsInsecure: e.MAIL_TLS_INSECURE === '1',
    trustProxy: parseTrustProxy(e.TRUST_PROXY),
  };
}
