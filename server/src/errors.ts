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
    case 'ClosedAfterConnectTLS':
    case 'ClosedAfterConnectText':
    case 'EConnectionClosed':
      return 'Der Mailserver hat die Verbindung geschlossen. Bitte erneut versuchen.';
    case 'CONNECT_TIMEOUT':
    case 'GREETING_TIMEOUT':
    case 'UPGRADE_TIMEOUT':
      return 'Der Mailserver hat nicht rechtzeitig geantwortet. Bitte erneut versuchen.';
    case 'ETIMEDOUT':
    case 'ETIMEOUT':
    case 'ESOCKET':
    case 'ECONNECTION':
      return 'Zeitueberschreitung oder Verbindungsfehler zum Mailserver. Host, Port und TLS-Einstellung pruefen.';
    default:
      return e.responseText || e.response || e.message || 'Unbekannter Fehler am Mailserver';
  }
}
