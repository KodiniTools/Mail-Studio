export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Uebersetzt typische Fehler von IMAP/SMTP in verstaendliche Meldungen. */
export function describeMailError(err: unknown): string {
  const e = err as {
    message?: string;
    code?: string;
    authenticationFailed?: boolean;
    responseText?: string;
    response?: string;
  };
  if (e.authenticationFailed || e.code === 'EAUTH') {
    return 'Anmeldung am Mailserver fehlgeschlagen. Benutzername, Passwort bzw. App-Passwort pruefen.';
  }
  switch (e.code) {
    case 'ENOTFOUND':
    case 'EDNS':
      return 'Mailserver nicht gefunden. Hostnamen pruefen.';
    case 'ECONNREFUSED':
      return 'Mailserver lehnt die Verbindung ab. Port pruefen.';
    case 'ETIMEDOUT':
    case 'ETIMEOUT':
    case 'ESOCKET':
    case 'ECONNECTION':
      return 'Zeitueberschreitung oder Verbindungsfehler zum Mailserver. Host, Port und TLS-Einstellung pruefen.';
    default:
      return e.responseText || e.response || e.message || 'Unbekannter Fehler am Mailserver';
  }
}
