import 'dotenv/config';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createContext } from './context.js';

const config = loadConfig();
const ctx = createContext(config);
const app = createApp(ctx);

const server = app.listen(config.port, config.host, () => {
  console.log(`[mail-studio] laeuft auf http://${config.host}:${config.port} (oeffentlich: ${config.baseUrl.origin})`);
  if (!ctx.store.getAuth()) console.warn('[mail-studio] Login noch nicht eingerichtet: "npm run setup" ausfuehren.');
  if (!ctx.ai.isConfigured()) console.warn('[mail-studio] ANTHROPIC_API_KEY fehlt: KI-Funktionen sind aus.');
  if (config.mailTlsInsecure) console.warn('[mail-studio] MAIL_TLS_INSECURE=1: nur fuer lokale Tests!');
});

function shutdown(signal: string): void {
  console.log(`[mail-studio] ${signal} empfangen, beende ...`);
  void ctx.imap.closeAll();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => {
  console.error('[unhandledRejection]', reason);
});
