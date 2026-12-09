import type { Provider, ServerEndpoint } from '../store.js';

export interface ProviderPreset {
  imap: ServerEndpoint;
  smtp: ServerEndpoint;
}

export const PRESETS: Record<Exclude<Provider, 'imap'>, ProviderPreset> = {
  gmail: {
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
  },
  microsoft: {
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
  },
};
