import { describe, expect, it } from 'vitest';
import type { MessageDetail } from '../src/types';
import { followupDraft } from '../src/utils';

const msg: MessageDetail = {
  uid: 9,
  folder: 'Sent',
  subject: 'Offerte Fenster',
  from: { name: 'Ich', address: 'ich@b.ch' },
  to: [
    { name: 'Petra', address: 'petra@firma.ch' },
    { name: 'Ich', address: 'ICH@b.ch' },
  ],
  cc: [
    { name: 'Max', address: 'max@firma.ch' },
    { name: 'Petra', address: 'petra@firma.ch' },
  ],
  replyTo: [],
  date: '2026-12-01T10:00:00Z',
  messageId: '<a@me>',
  references: [],
  html: null,
  blockedImages: 0,
  text: 'Bitte um Offerte.',
  seen: true,
  flagged: false,
  answered: false,
  attachments: [],
};

describe('followupDraft', () => {
  it('geht an die urspruenglichen Empfaenger, nicht an mich, im selben Verlauf', () => {
    const d = followupDraft(msg, { accountId: 'acc', ownEmail: 'ich@b.ch', signature: 'Ich' }, 'Kurze Erinnerung.');
    expect(d.to).toBe('petra@firma.ch');
    expect(d.cc).toBe('max@firma.ch');
    expect(d.subject).toBe('Re: Offerte Fenster');
    expect(d.mode).toBe('reply');
    expect(d.original).toEqual({ folder: 'Sent', uid: 9 });
    expect(d.text).toBe('Kurze Erinnerung.\n\n-- \nIch');
    expect(d.quoted).toContain('> Bitte um Offerte.');
  });
});
