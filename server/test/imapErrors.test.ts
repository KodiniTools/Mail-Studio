import { describe, expect, it } from 'vitest';
import { describeMailError } from '../src/errors.js';
import { isTransientConnectError } from '../src/mail/imap.js';

describe('Verbindungsfehler zum Mailserver', () => {
  it('Haenger beim Verbindungsaufbau gelten als voruebergehend', () => {
    expect(isTransientConnectError({ code: 'CONNECT_TIMEOUT' })).toBe(true);
    expect(isTransientConnectError({ code: 'GREETING_TIMEOUT' })).toBe(true);
    expect(isTransientConnectError({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransientConnectError({ code: 'ClosedAfterConnectText' })).toBe(true);
  });

  it('abgelehnte Zugangsdaten und unbekannte Fehler werden nie wiederholt', () => {
    expect(isTransientConnectError({ authenticationFailed: true, code: 'ECONNRESET' })).toBe(false);
    expect(isTransientConnectError({ code: 'ENOTFOUND' })).toBe(false);
    expect(isTransientConnectError(new Error('irgendwas'))).toBe(false);
    expect(isTransientConnectError(null)).toBe(false);
  });

  it('die Meldung ist deutsch und nennt keine Bibliotheksdetails', () => {
    const msg = describeMailError({
      code: 'CONNECT_TIMEOUT',
      message: 'Failed to establish connection in required time',
    });
    expect(msg).toBe('Der Mailserver hat nicht rechtzeitig geantwortet. Bitte erneut versuchen.');
    expect(describeMailError({ authenticationFailed: true })).toMatch(/Anmeldung am Mailserver fehlgeschlagen/);
  });
});
