# Mail-Studio

Privater Web-Mailclient für den eigenen VPS: mehrere Postfächer verbinden, E-Mails samt Anhängen in der App öffnen, mit Claude zusammenfassen, beantworten, überarbeiten oder übersetzen und anschließend selbst senden.

- **Frontend:** Vue 3 (`<script setup>`), TypeScript strict, Pinia, Vue Router, Tailwind 4, Vite
- **Backend:** Node.js (ab 20), Express 5, TypeScript, `imapflow`, `nodemailer`, `mailparser`, `@anthropic-ai/sdk`
- **Betrieb:** ein Node-Prozess unter PM2 liefert API und Frontend aus, Nginx davor (TLS)

## Was die App macht

| Bereich | Verhalten |
|---|---|
| Konten | Beliebig viele Postfächer, einzeln pausierbar (Zugangsdaten bleiben gespeichert): Gmail (App-Passwort), Outlook / Microsoft 365 (Anmeldung bei Microsoft, OAuth 2), eigene Domain über IMAP/SMTP (z. B. Hostinger) |
| Lesen | Live per IMAP aus dem Postfach. Auf dem VPS liegt keine Mail-Datenbank; geöffnete Mails bleiben höchstens 5 Minuten im Arbeitsspeicher |
| Anhänge | PDF, Bilder und Textdateien öffnen direkt in der App, alles andere als Download |
| Claude | Zusammenfassen, Antwort entwerfen, neue Mail aus Stichworten schreiben, überarbeiten, übersetzen, Anhänge auswerten (PDF, Bilder, Text). Claude sendet nie selbst |
| Überblick | Sortiert die neuesten ungelesenen Mails eines Ordners nach „Braucht eine Antwort“, „Zu erledigen“, „Zur Kenntnis“ und „Werbung“, mit Warnung bei Betrugsverdacht. Die Mails bleiben ungelesen |
| Rechnungen | „Rechnung auslesen“ holt Betrag, IBAN, Referenz und Fälligkeit aus Mail und PDF (auch QR-Rechnung) in die Liste „Zu zahlen“. Warnt bei falscher Prüfziffer, mehreren IBAN, und wenn ein Absender plötzlich eine andere IBAN nennt als bei früheren Rechnungen |
| Termine | „Termine und Fristen“ sucht Termine und Fristen in Mail und Anhang. „In Kalender“ lädt eine .ics-Datei für Outlook, Apple oder Google Kalender, mit Erinnerung. Auch für die Fälligkeit offener Rechnungen |
| Nachfassen | Listet gesendete Mails der letzten 60 Tage, auf die seit 3/5/7/14 Tagen keine Antwort kam. „Erinnerung entwerfen“ öffnet eine von Claude vorformulierte Nachfass-Mail an dieselben Empfänger, „Erledigt“ blendet eine Mail dauerhaft aus |
| Papierkorb | Löschen verschiebt in den Papierkorb. Nur dort gibt es „Endgültig löschen“ für markierte Mails und „Papierkorb leeren“, jeweils mit Rückfrage |
| Google Drive | „In Drive“ speichert Anhänge einer Mail in den Ordner „Mail-Studio“ im eigenen Drive. Claude schlägt Unterordner und Dateinamen vor, beides lässt sich ändern. Mehrere Mails in der Liste anhaken und „In Drive“ wählen speichert die Anhänge aller markierten Mails in einem Durchgang (bis 25 Mails, je ein Vorschlag pro Mail). Mails, deren Anhänge schon in Drive liegen, sind in der Liste grün hinterlegt und werden beim Sammelspeichern übersprungen. Die App sieht nur Dateien, die sie selbst angelegt hat |
| Senden | Neu, Antworten, Allen antworten, Weiterleiten (mit Original-Anhängen), eigene Anhänge bis 25 MB |
| Zugang | Passwort + 6-stelliger Code (TOTP), Sitzung als HttpOnly-Cookie |

## Annahmen

1. Die App läuft unter einer **eigenen Subdomain** (`mail.kodinitools.com`), nicht als Unterordner von kodinitools.com. Grund: eigener Origin, getrennt von den öffentlichen Tools. Die App läuft technisch auch unter einem Unterpfad (relative Pfade, Hash-Routing), empfohlen ist es nicht.
2. Ein einziger Benutzer. Keine Benutzerverwaltung.
3. Oberfläche nur auf Deutsch (private App). Design nach dem KodiniTools-System, Dunkel als Standard.
4. E-Mails werden als reiner Text geschrieben. Empfangene HTML-Mails werden vollständig dargestellt.

## Lokal starten

```bash
npm run install:all

# Backend: legt server/.env mit Zufallsschlüsseln an, setzt Passwort und 2FA
cd server
npm run build
npm run setup            # bei der Adresse http://localhost:5173 eingeben
npm run dev              # API auf http://127.0.0.1:3090

# Frontend (zweites Terminal)
cd web
npm run dev              # http://localhost:5173, leitet /api an das Backend weiter
```

Die Schrift `Supreme-Regular.woff2` gehört nach `web/public/fonts/`. Ohne die Datei nutzt die App Arial.

## Auf dem VPS einrichten (einmalig)

Der Server baut direkt aus dem Repo. Befehle einzeln ausführen, nicht als Block einfügen: `npm run setup` erwartet zwischendurch Eingaben.

```bash
# 1. DNS: A-Record mail -> IP des VPS, prüfen mit
dig +short mail.kodinitools.com

# 2. Code holen und bauen (Node 20 oder neuer)
git clone https://github.com/KodiniTools/Mail-Studio.git /var/www/mail-studio
cd /var/www/mail-studio/server && npm ci --no-audit --no-fund && npm run build
cd /var/www/mail-studio/web && npm ci --no-audit --no-fund && npm run build
```

```bash
# 3. Einrichten: fragt Adresse, Claude-Schlüssel (unsichtbar), Passwort und 2FA ab
cd /var/www/mail-studio/server
npm run setup
```

```bash
# 4. Starten
pm2 start ../deploy/ecosystem.config.cjs && pm2 save
curl -s http://127.0.0.1:3090/api/health      # erwartet: {"ok":true}
```

```bash
# 5. Nginx: erst ohne SSL, den HTTPS-Teil trägt certbot ein
cp /var/www/mail-studio/deploy/nginx-mail-studio-proxy.conf /etc/nginx/snippets/mail-studio-proxy.conf
echo 'limit_req_zone $binary_remote_addr zone=mailstudio_login:10m rate=10r/m;' > /etc/nginx/conf.d/mail-studio-limit.conf
cp /var/www/mail-studio/deploy/nginx-mail-studio.conf /etc/nginx/sites-available/mail-studio
ln -s /etc/nginx/sites-available/mail-studio /etc/nginx/sites-enabled/mail-studio
nginx -t && systemctl reload nginx
certbot --nginx -d mail.kodinitools.com
```

Der Login funktioniert erst über HTTPS, weil das Sitzungs-Cookie nur verschlüsselt gesetzt wird.

### Updates

```powershell
git push
ssh root@DEINE-IP "bash /var/www/mail-studio/deploy/update.sh"
```

`update.sh` holt den Stand aus `main`, baut, startet neu und prüft, ob die App antwortet. Die `.env` und `server/data/` bleiben unberührt.

Ist das Repo privat, braucht der Server einen Deploy-Key:

```bash
ssh-keygen -t ed25519 -f ~/.ssh/mail_studio_deploy -N "" -C "vps-mail-studio"
cat ~/.ssh/mail_studio_deploy.pub     # auf GitHub: Repo -> Settings -> Deploy keys (ohne Schreibrecht)
cd /var/www/mail-studio
git remote set-url origin git@github.com:KodiniTools/Mail-Studio.git
git config core.sshCommand "ssh -i ~/.ssh/mail_studio_deploy -o IdentitiesOnly=yes"
git pull --ff-only
```

Alternativ ohne Git auf dem Server: `deploy\deploy.ps1` baut lokal und lädt per SCP hoch (`powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server root@DEINE-IP`).

### Claude-Schlüssel nachträglich setzen oder ersetzen

Fragt den Schlüssel unsichtbar ab, er landet weder im Verlauf noch auf dem Bildschirm:

```bash
read -rs -p "Neuen Schluessel einfuegen und Enter: " K && sed -i -E "s#^(ANTHROPIC_API_KEY=.*)\$#ANTHROPIC_API_KEY=$K#" /var/www/mail-studio/server/.env && unset K && echo " eingetragen"
pm2 restart mail-studio --update-env
```

Falls auf dem VPS Traefik statt Nginx die Ports 80/443 hält: dort eine Route für `mail.kodinitools.com` auf `http://127.0.0.1:3090` anlegen. Der Node-Prozess braucht nur `X-Forwarded-For` und `X-Forwarded-Proto`.

Die Login-Sperre zählt Fehlversuche pro Client-IP und liest diese aus `X-Forwarded-For`, aber nur von Proxys, denen `TRUST_PROXY` in der `.env` vertraut (Standard `loopback`). Erreicht Traefik die App aus einem Docker-Netz (Absender z. B. `172.17.0.1`), `TRUST_PROXY=loopback,uniquelocal` setzen und `pm2 restart mail-studio --update-env`. Sonst teilen sich alle Besucher eine IP, und fünf Fehlversuche eines Fremden sperren auch dich aus.

## Postfächer verbinden

**Gmail:** Im Google-Konto die 2‑Faktor-Authentifizierung einschalten (`myaccount.google.com` → „Sicherheit und Anmeldung“), dann unter `myaccount.google.com/apppasswords` ein App-Passwort erzeugen und in der App eintragen. Jedes Google-Konto braucht sein eigenes. Ein neues Google-Passwort macht alle App-Passwörter ungültig. Bei Google-Workspace-Konten kann der Administrator App-Passwörter gesperrt haben.

**Eigene Domain / Hostinger:** In der App „Eigenes Postfach“ wählen. Der Knopf „Hostinger-Werte einsetzen“ trägt `imap.hostinger.com:993` und `smtp.hostinger.com:465` ein.

**Outlook / Microsoft 365:** Microsoft lässt für IMAP und SMTP kein Passwort mehr zu. Einmalig eine App-Registrierung anlegen:

1. `entra.microsoft.com` → App-Registrierungen → Neue Registrierung
2. Unterstützte Kontotypen: „Konten in einem beliebigen Organisationsverzeichnis und persönliche Microsoft-Konten“
3. Umleitungs-URI (Typ **Web**): `https://mail.kodinitools.com/api/oauth/microsoft/callback`
4. API-Berechtigungen → Microsoft Graph → Delegiert: `IMAP.AccessAsUser.All`, `SMTP.Send`, `offline_access`, `openid`, `email`, `profile`
5. Zertifikate & Geheimnisse → Neuer geheimer Clientschlüssel
6. Auf dem Server eintragen und neu starten:

```bash
cd /var/www/mail-studio/server
sed -i 's|^MS_CLIENT_ID=.*|MS_CLIENT_ID=ANWENDUNGS-ID|; s|^MS_CLIENT_SECRET=.*|MS_CLIENT_SECRET=GEHEIMER-WERT|' .env
pm2 restart mail-studio --update-env
```

`MS_TENANT=common` erlaubt Geschäfts- und Privatkonten. Nur Privatkonten: `consumers`.

**Google Drive (optional):** Eine Verbindung für die ganze App, unabhängig von den Postfächern. Einmalig in der Google Cloud anlegen:

1. `console.cloud.google.com` → neues Projekt → „APIs und Dienste“ → Bibliothek → **Google Drive API** aktivieren
2. „OAuth-Zustimmungsbildschirm“: Nutzertyp „Extern“, Bereich `.../auth/drive.file` hinzufügen. Danach **„App veröffentlichen“** (Status „In Produktion“), sonst läuft die Verbindung nach 7 Tagen ab. Für `drive.file` ist keine Google-Prüfung nötig
3. „Anmeldedaten“ → OAuth-Client-ID → Typ **Webanwendung**, autorisierte Weiterleitungs-URI: `https://mail.kodinitools.com/api/oauth/google/callback`
4. Auf dem Server eintragen und neu starten:

```bash
cd /var/www/mail-studio/server
grep -q '^GOOGLE_CLIENT_ID=' .env || printf 'GOOGLE_CLIENT_ID=\nGOOGLE_CLIENT_SECRET=\n' >> .env
sed -i 's|^GOOGLE_CLIENT_ID=.*|GOOGLE_CLIENT_ID=CLIENT-ID|; s|^GOOGLE_CLIENT_SECRET=.*|GOOGLE_CLIENT_SECRET=CLIENT-SECRET|' .env
pm2 restart mail-studio --update-env
```

5. In der App unter Konten → „Google Drive verbinden“. Danach erscheint bei Mails mit Anhang der Knopf „In Drive“.

**Pausieren und Entfernen:** „Pausieren“ nimmt ein Konto aus dem Postfach, behält aber die Zugangsdaten; „Aktivieren“ holt es mit einem Klick zurück. „Entfernen“ löscht das Konto samt Zugangsdaten endgültig.

## Sicherheit

- **Zugangsdaten der Postfächer** liegen AES-256-GCM-verschlüsselt in `server/data/store.json`. Der Schlüssel (`APP_MASTER_KEY`) steht nur in der `.env`. Beide Dateien haben die Rechte `600`. Geht der Schlüssel verloren, müssen alle Konten neu verbunden werden.
- **Login:** Passwort (scrypt) plus TOTP, jeder Code gilt nur einmal, 5 Fehlversuche sperren die IP für 15 Minuten (zusätzlich Nginx-Limit). Abmelden macht alle Sitzungen ungültig.
- **CSRF:** Cookie mit `SameSite=Strict`, schreibende Anfragen brauchen einen eigenen Header und den passenden Origin.
- **Mail-HTML** wird serverseitig bereinigt und im Browser in einem `iframe` mit `sandbox` und eigener Content-Security-Policy gezeigt: keine Skripte, kein Zugriff auf die App. Externe Bilder (Zählpixel) lädt die App erst auf Klick.
- **Anhänge** liefert der Server immer als Download ohne Typ aus. Die Vorschau erzeugt das Frontend nur für PDF, PNG/JPEG/GIF/WebP und Text. HTML und SVG werden nie gerendert.
- **Claude:** Mailinhalte gelten im Prompt als Daten, nicht als Anweisungen. Claude hat keine Werkzeuge und kann nichts senden. Anhänge gehen nur an die API, wenn „Anhänge mitschicken“ oder „Anhänge auswerten“ gewählt ist.
- **Überblick:** überträgt nur den Textteil von höchstens 30 ungelesenen Mails (je bis 1500 Zeichen), nie Anhänge. Absender, Betreff und Datum in der Ergebnisliste stammen vom Mailserver, nicht aus der Antwort von Claude. Kosten mit Claude Sonnet etwa 3 US-Cent pro Überblick mit 15 Mails.
- **Rechnungen:** Die Liste „Zu zahlen“ liegt in `server/data/store.json` (Rechte `600`). IBAN-Prüfziffer, Vergleich mit früheren IBAN desselben Absenders und QR-Referenz prüft der Server selbst, nicht Claude. Die App zahlt nichts, sie zeigt nur an.
- **Datenschutz:** Was an Claude geschickt wird (Mailtext, gewählte Anhänge), verlässt den VPS Richtung Anthropic-API. Alles andere bleibt zwischen Browser, VPS und Mailanbieter.

## Tests und Codequalität

```bash
npm run lint                          # ESLint (typgeprüft) für Server und Web
npm run format:check                  # Prettier; npm run format formatiert
npm test                              # Backend und Frontend, ohne Netz
cd server && npx tsx test/integration.ts   # Durchlauf gegen echtes IMAP/SMTP (lokal)
```

Der Integrationslauf braucht `pip install pymap` und ein selbstsigniertes Zertifikat:

```bash
openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/imap-key.pem -out /tmp/imap-cert.pem -days 2 -subj "/CN=localhost"
```

## Aufbau

```
server/src
  index.ts, app.ts, context.ts   Start, Express-App, Verdrahtung
  config.ts, store.ts            .env-Prüfung, verschlüsselte JSON-Ablage
  crypto.ts, totp.ts, session.ts Verschlüsselung, 2FA, Sitzung, CSRF, Login-Sperre
  mail/imap.ts                   Verbindungen, Ordner, Listen, Nachrichten, Verschieben
  mail/smtp.ts                   MIME-Aufbau und Versand
  mail/sanitize.ts               Bereinigung von Mail-HTML
  mail/followup.ts               Nachfassen: welche gesendete Mail als unbeantwortet gilt
  mail/oauthMicrosoft.ts         Microsoft-Anmeldung, Token-Erneuerung
  ai/claude.ts                   Prompt-Aufbau, Auswahl der Anhänge, API-Aufruf
  ai/digest.ts                   Überblick: Prompt und Prüfung der Antwort
  ai/invoice.ts                  Rechnungen: Prompt, IBAN-Prüfung, Warnungen
  ai/events.ts                   Termine und Fristen: Prompt und Prüfung der Antwort
  routes/                        auth, accounts, mail, ai, invoices, oauth
  cli/setup.ts                   npm run setup
web/src
  api.ts, types.ts, utils.ts     API-Client mit Timeout/Abbruch, Typen, Hilfsfunktionen
  stores/                        auth, mail (Pinia)
  views/                         Login, Postfach, Konten
  components/                    Liste, Leser, Mail-iframe, Anhang-Ansicht, Claude, Verfassen
deploy/                          Nginx, PM2, deploy.ps1
```

## Bekannte Grenzen

- Kein Entwurfsspeicher: ein geschlossener Entwurf ist weg (die App fragt vorher nach).
- Suche nur in Betreff, Absender und Empfänger des gewählten Ordners.
- Kein gemeinsamer Posteingang über alle Konten, keine Push-Benachrichtigung; Aktualisieren per Knopf.
- Schreiben nur als Text, keine HTML-Formatierung.
