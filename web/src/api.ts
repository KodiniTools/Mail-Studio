import type {
  Account,
  AiRequest,
  AiResponse,
  DigestResponse,
  DriveSaveResult,
  DriveStatus,
  DriveSuggestion,
  EventsResponse,
  FollowupResponse,
  Invoice,
  InvoiceExtractResponse,
  InvoiceInput,
  Folder,
  MailDesign,
  MeResponse,
  MessageDetail,
  MessagePage,
  SendResponse,
  ServerEndpoint,
} from './types';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Relativ zur Seite: funktioniert unter einer Subdomain und unter einem Unterpfad. */
const API_BASE = new URL('api/', document.baseURI).toString();

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: () => void): void {
  onUnauthorized = handler;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  json?: unknown;
  form?: FormData;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Bei der Login-Anfrage soll ein 401 nicht als abgelaufene Sitzung gelten. */
  skipUnauthorizedHandler?: boolean;
}

function combineSignals(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

async function rawRequest(path: string, opts: RequestOptions = {}): Promise<Response> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (method !== 'GET') headers['X-Requested-With'] = 'mail-studio';
  if (opts.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.json);
  } else if (opts.form) {
    body = opts.form;
  }

  let res: Response;
  try {
    res = await fetch(API_BASE + path, {
      method,
      headers,
      body,
      credentials: 'same-origin',
      signal: combineSignals(opts.timeoutMs ?? 30_000, opts.signal),
    });
  } catch (err) {
    if (opts.signal?.aborted) throw new ApiError(0, 'Abgebrochen.');
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new ApiError(0, 'Zeitüberschreitung: Der Server hat nicht rechtzeitig geantwortet.');
    }
    throw new ApiError(0, 'Server nicht erreichbar. Bitte Verbindung prüfen.');
  }

  if (!res.ok) {
    let message = `Fehler ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      /* keine JSON-Antwort */
    }
    if (res.status === 401 && !opts.skipUnauthorizedHandler) onUnauthorized?.();
    throw new ApiError(res.status, message);
  }
  return res;
}

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await rawRequest(path, opts);
  return (await res.json()) as T;
}

const enc = encodeURIComponent;

export interface NewAccountInput {
  provider: 'gmail' | 'imap';
  label: string;
  email: string;
  fromName: string;
  signature: string;
  user?: string;
  password: string;
  imap?: ServerEndpoint;
  smtp?: ServerEndpoint;
}

export const api = {
  me: () => request<MeResponse>('auth/me'),
  login: (password: string, code: string) =>
    request<{ ok: true }>('auth/login', { method: 'POST', json: { password, code }, skipUnauthorizedHandler: true }),
  logout: () => request<{ ok: true }>('auth/logout', { method: 'POST', json: {} }),

  accounts: () => request<{ accounts: Account[] }>('accounts'),
  // Der Verbindungstest gegen IMAP und SMTP kann dauern.
  createAccount: (input: NewAccountInput) =>
    request<{ account: Account }>('accounts', { method: 'POST', json: input, timeoutMs: 60_000 }),
  updateAccount: (
    id: string,
    patch: Partial<Pick<Account, 'label' | 'fromName' | 'signature' | 'design' | 'enabled'>> & { password?: string },
  ) => request<{ account: Account }>(`accounts/${enc(id)}`, { method: 'PATCH', json: patch, timeoutMs: 60_000 }),
  /** HTML der gestalteten Fassung; design = noch nicht gespeicherter Stand. */
  preview: (id: string, input: { body: string; quoted?: string; design?: MailDesign }, signal?: AbortSignal) =>
    request<{ html: string }>(`accounts/${enc(id)}/preview`, { method: 'POST', json: input, signal }),
  testAccount: (id: string) =>
    request<{ ok: true }>(`accounts/${enc(id)}/test`, { method: 'POST', json: {}, timeoutMs: 60_000 }),
  deleteAccount: (id: string) => request<{ ok: true }>(`accounts/${enc(id)}`, { method: 'DELETE' }),
  microsoftStartUrl: (label: string) => `${API_BASE}oauth/microsoft/start?label=${enc(label)}`,

  folders: (id: string, signal?: AbortSignal) =>
    request<{ folders: Folder[] }>(`accounts/${enc(id)}/folders`, { signal, timeoutMs: 45_000 }),
  messages: (id: string, folder: string, page: number, q: string, signal?: AbortSignal) =>
    request<MessagePage>(
      `accounts/${enc(id)}/messages?folder=${enc(folder)}&page=${page}&pageSize=40${q ? `&q=${enc(q)}` : ''}`,
      { signal, timeoutMs: 60_000 },
    ),
  message: (id: string, folder: string, uid: number, images: boolean, signal?: AbortSignal) =>
    request<{ message: MessageDetail }>(
      `accounts/${enc(id)}/messages/${uid}?folder=${enc(folder)}${images ? '&images=1' : ''}`,
      { signal, timeoutMs: 120_000 },
    ),
  attachment: async (id: string, folder: string, uid: number, index: number, signal?: AbortSignal): Promise<Blob> => {
    const res = await rawRequest(`accounts/${enc(id)}/messages/${uid}/attachments/${index}?folder=${enc(folder)}`, {
      signal,
      timeoutMs: 120_000,
    });
    return res.blob();
  },
  setSeen: (id: string, folder: string, uid: number, seen: boolean) =>
    request<{ ok: true }>(`accounts/${enc(id)}/messages/${uid}/seen`, { method: 'POST', json: { folder, seen } }),
  trash: (id: string, folder: string, uid: number) =>
    request<{ ok: true }>(`accounts/${enc(id)}/messages/${uid}/trash`, { method: 'POST', json: { folder } }),
  trashMany: (id: string, folder: string, uids: number[]) =>
    request<{ ok: true; count: number }>(`accounts/${enc(id)}/messages/trash`, {
      method: 'POST',
      json: { folder, uids },
      timeoutMs: 120_000,
    }),
  /** Endgueltig loeschen; der Server erlaubt das nur im Papierkorb. */
  deleteMany: (id: string, folder: string, uids: number[]) =>
    request<{ ok: true; count: number }>(`accounts/${enc(id)}/messages/delete`, {
      method: 'POST',
      json: { folder, uids },
      timeoutMs: 120_000,
    }),
  emptyTrash: (id: string) =>
    request<{ ok: true; count: number }>(`accounts/${enc(id)}/trash/empty`, {
      method: 'POST',
      json: {},
      timeoutMs: 120_000,
    }),
  moveMany: (id: string, folder: string, uids: number[], destination: string) =>
    request<{ ok: true; count: number }>(`accounts/${enc(id)}/messages/move`, {
      method: 'POST',
      json: { folder, uids, destination },
      timeoutMs: 120_000,
    }),
  /** Gesendete Mails ohne Antwort seit mindestens days Tagen. */
  followups: (id: string, days: number, signal?: AbortSignal) =>
    request<FollowupResponse>(`accounts/${enc(id)}/followups?days=${days}`, { signal, timeoutMs: 120_000 }),
  dismissFollowup: (id: string, messageId: string) =>
    request<{ ok: true }>(`accounts/${enc(id)}/followups/dismiss`, { method: 'POST', json: { messageId } }),
  driveStatus: (signal?: AbortSignal) => request<DriveStatus>('drive/status', { signal }),
  driveStartUrl: () => `${API_BASE}oauth/google/start`,
  driveDisconnect: () => request<{ ok: true }>('drive', { method: 'DELETE' }),
  driveSuggest: (accountId: string, folder: string, uid: number, signal?: AbortSignal) =>
    request<DriveSuggestion>('drive/suggest', {
      method: 'POST',
      json: { accountId, folder, uid },
      signal,
      timeoutMs: 120_000,
    }),
  /** Laedt die Anhaenge vom Mailserver und weiter nach Google Drive; grosse Dateien brauchen Zeit. */
  driveSave: (input: {
    accountId: string;
    folder: string;
    uid: number;
    path: string;
    items: { index: number; name: string }[];
  }) => request<DriveSaveResult>('drive/save', { method: 'POST', json: input, timeoutMs: 170_000 }),
  send: (id: string, payload: unknown, files: File[]) => {
    const form = new FormData();
    form.set('payload', JSON.stringify(payload));
    for (const file of files) form.append('attachments', file, file.name);
    return request<SendResponse>(`accounts/${enc(id)}/send`, { method: 'POST', form, timeoutMs: 180_000 });
  },

  ai: (input: AiRequest, signal?: AbortSignal) =>
    request<AiResponse>('ai/process', { method: 'POST', json: input, signal, timeoutMs: 150_000 }),
  /** Zahlungsangaben aus Mail und Anhaengen auslesen (speichert nichts). */
  extractInvoice: (accountId: string, folder: string, uid: number, signal?: AbortSignal) =>
    request<InvoiceExtractResponse>('ai/invoice', {
      method: 'POST',
      json: { accountId, folder, uid },
      signal,
      timeoutMs: 150_000,
    }),
  /** Termine und Fristen aus Mail und Anhaengen. */
  extractEvents: (accountId: string, folder: string, uid: number, signal?: AbortSignal) =>
    request<EventsResponse>('ai/events', {
      method: 'POST',
      json: { accountId, folder, uid },
      signal,
      timeoutMs: 150_000,
    }),
  invoices: (signal?: AbortSignal) => request<{ invoices: Invoice[] }>('invoices', { signal }),
  saveInvoice: (input: InvoiceInput) => request<{ invoice: Invoice }>('invoices', { method: 'POST', json: input }),
  setInvoiceStatus: (id: string, status: Invoice['status']) =>
    request<{ invoice: Invoice }>(`invoices/${enc(id)}`, { method: 'PATCH', json: { status } }),
  deleteInvoice: (id: string) => request<{ ok: true }>(`invoices/${enc(id)}`, { method: 'DELETE' }),
  /** Ueberblick ueber ungelesene Mails; Claude braucht bei 30 Mails laenger als bei einer. */
  digest: (accountId: string, folder: string, limit: number, signal?: AbortSignal) =>
    request<DigestResponse>('ai/digest', {
      method: 'POST',
      json: { accountId, folder, limit },
      signal,
      timeoutMs: 170_000,
    }),
};
