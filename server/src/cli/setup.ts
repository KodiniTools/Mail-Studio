/**
 * Einrichtung auf dem Server: erzeugt bei Bedarf die .env mit Zufallsschluesseln,
 * setzt das Login-Passwort und richtet die Zwei-Faktor-Anmeldung (TOTP) ein.
 *
 *   npm run setup
 */
import fs from 'node:fs';
import readline from 'node:readline';
import dotenv from 'dotenv';
import QRCode from 'qrcode';
import { loadConfig } from '../config.js';
import { hashPassword, randomHex } from '../crypto.js';
import { Store } from '../store.js';
import { generateTotpSecret, otpauthUrl, verifyTotp } from '../totp.js';

const ENV_FILE = '.env';

function ask(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const anyRl = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WritableStream };
      let prompted = false;
      anyRl._writeToOutput = (s: string) => {
        if (!prompted) {
          anyRl.output.write(s);
          prompted = true;
        }
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function ensureEnv(): Promise<void> {
  if (fs.existsSync(ENV_FILE)) return;
  console.log('Keine .env gefunden, lege eine neue an.\n');
  const baseUrl =
    process.env.SETUP_BASE_URL ??
    ((await ask('Oeffentliche Adresse der App [https://mail.kodinitools.com]: ')).trim() ||
      'https://mail.kodinitools.com');
  // Eine versehentlich eingefuegte Befehlszeile darf nicht als Adresse in der .env landen.
  if (!URL.canParse(baseUrl) || !/^https?:$/.test(new URL(baseUrl).protocol)) {
    throw new Error(`"${baseUrl}" ist keine gueltige Adresse (erwartet: https://...). Setup erneut starten.`);
  }
  // Gleich hier abfragen: so muss die .env spaeter nicht von Hand angefasst werden.
  const apiKey =
    process.env.SETUP_BASE_URL !== undefined
      ? ''
      : (await ask('Claude-API-Schluessel (Eingabe unsichtbar, leer = spaeter eintragen): ', true)).trim();
  if (apiKey && !/^sk-ant-[A-Za-z0-9_-]+$/.test(apiKey)) {
    throw new Error(
      'Das sieht nicht nach einem Claude-API-Schluessel aus (erwartet: sk-ant-...). Setup erneut starten.',
    );
  }
  const content = [
    '# Mail-Studio: Konfiguration. Diese Datei niemals ins Git-Repo legen.',
    'PORT=3090',
    'HOST=127.0.0.1',
    `APP_BASE_URL=${baseUrl}`,
    '',
    '# Schluessel fuer die verschluesselte Ablage der Postfach-Zugangsdaten.',
    '# Geht er verloren, muessen alle Konten neu verbunden werden.',
    `APP_MASTER_KEY=${randomHex(32)}`,
    `SESSION_SECRET=${randomHex(32)}`,
    'SESSION_HOURS=12',
    '',
    'DATA_DIR=./data',
    'WEB_DIST=../web/dist',
    '',
    '# Claude (https://console.anthropic.com)',
    `ANTHROPIC_API_KEY=${apiKey}`,
    'ANTHROPIC_MODEL=claude-sonnet-5-5',
    '',
    '# Microsoft 365 / Outlook.com (App-Registrierung in Entra ID), siehe README',
    'MS_CLIENT_ID=',
    'MS_CLIENT_SECRET=',
    'MS_TENANT=common',
    '',
  ].join('\n');
  fs.writeFileSync(ENV_FILE, content, { mode: 0o600 });
  console.log(`.env angelegt (${baseUrl}).${apiKey ? '' : ' Der Claude-Schluessel fehlt noch, siehe README.'}\n`);
}

async function main(): Promise<void> {
  await ensureEnv();
  dotenv.config({ path: ENV_FILE });
  const config = loadConfig();
  const store = new Store(config.dataDir, config.masterKey);

  const existing = store.getAuth();
  if (existing && process.env.SETUP_FORCE !== '1') {
    const answer = (await ask('Login ist bereits eingerichtet. Passwort und 2FA neu setzen? (j/N): ')).trim();
    if (answer.toLowerCase() !== 'j') {
      console.log('Nichts geaendert.');
      return;
    }
  }

  let password = process.env.SETUP_PASSWORD ?? '';
  while (password.length < 12) {
    password = await ask('Neues Passwort (mindestens 12 Zeichen): ', true);
    if (password.length < 12) {
      console.log('Zu kurz.');
      continue;
    }
    const repeat = await ask('Passwort wiederholen: ', true);
    if (repeat !== password) {
      console.log('Die Eingaben stimmen nicht ueberein.');
      password = '';
    }
  }

  const secret = generateTotpSecret();
  const url = otpauthUrl(secret, config.baseUrl.host, 'Mail-Studio');
  console.log('\nZwei-Faktor-Anmeldung: diesen Code mit einer Authenticator-App scannen');
  console.log('(Aegis, Google Authenticator, Microsoft Authenticator, 1Password ...):\n');
  console.log(await QRCode.toString(url, { type: 'terminal', small: true }));
  console.log(`Manuelle Eingabe: ${secret}\n`);

  if (process.env.SETUP_SKIP_VERIFY !== '1') {
    for (;;) {
      const code = (await ask('Aktuellen 6-stelligen Code aus der App eingeben: ')).trim();
      if (verifyTotp(secret, code) !== null) break;
      console.log('Code stimmt nicht. Uhrzeit des Servers und der App pruefen und erneut versuchen.');
    }
  }

  store.setAuth({
    passwordHash: hashPassword(password),
    totpSecretEnc: store.encryptValue(secret),
    lastTotpCounter: -1,
    // Hoeherer Stand als zuvor: alle bestehenden Sitzungen werden ungueltig.
    sessionEpoch: (existing?.sessionEpoch ?? 0) + 1,
  });
  console.log('Fertig. Login ist eingerichtet.');
  console.log('Erster Start:      pm2 start ../deploy/ecosystem.config.cjs && pm2 save');
  console.log('Laeuft die App schon: pm2 restart mail-studio --update-env');
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
