import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api, ApiError } from '@/api';
import type { Account, ComposeDraft, Folder, MessageDetail, MessageSummary } from '@/types';

function messageOf(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Unerwarteter Fehler.';
}

export const useMailStore = defineStore('mail', () => {
  const accounts = ref<Account[]>([]);
  const accountsLoaded = ref(false);
  const accountId = ref<string | null>(null);

  const folders = ref<Folder[]>([]);
  const foldersLoading = ref(false);
  const folder = ref('INBOX');

  const items = ref<MessageSummary[]>([]);
  const total = ref(0);
  const page = ref(1);
  const pageSize = ref(40);
  const query = ref('');
  const listLoading = ref(false);

  const message = ref<MessageDetail | null>(null);
  const messageLoading = ref(false);
  const selectedUid = ref<number | null>(null);
  const showImages = ref(false);

  /** Markierte Nachrichten (UIDs) im aktuellen Ordner fuer Sammel-Aktionen. */
  const selection = ref<Set<number>>(new Set());
  const bulkBusy = ref(false);

  const error = ref<string | null>(null);
  const compose = ref<ComposeDraft | null>(null);

  // Jede Ladeaktion bricht ihre Vorgaengerin ab: so kann eine langsame alte Antwort
  // nie die Anzeige einer neueren Auswahl ueberschreiben.
  let foldersCtl: AbortController | null = null;
  let listCtl: AbortController | null = null;
  let messageCtl: AbortController | null = null;

  /** Nur aktive Konten erscheinen im Postfach und beim Verfassen. Pausierte bleiben unter „Konten“. */
  const activeAccounts = computed(() => accounts.value.filter((a) => a.enabled));
  const account = computed(() => activeAccounts.value.find((a) => a.id === accountId.value) ?? null);
  const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)));
  const currentFolder = computed(() => folders.value.find((f) => f.path === folder.value) ?? null);
  const selectedCount = computed(() => selection.value.size);
  const allOnPageSelected = computed(
    () => items.value.length > 0 && items.value.every((m) => selection.value.has(m.uid)),
  );
  /** Ziele fuer „Verschieben nach“: alle oeffenbaren Ordner ausser dem aktuellen. */
  const moveTargets = computed(() => folders.value.filter((f) => f.selectable && f.path !== folder.value));

  function clearSelection(): void {
    if (selection.value.size) selection.value = new Set();
  }

  function toggleSelect(uid: number): void {
    const next = new Set(selection.value);
    if (next.has(uid)) next.delete(uid);
    else next.add(uid);
    selection.value = next;
  }

  function toggleSelectAllOnPage(): void {
    if (allOnPageSelected.value) {
      const next = new Set(selection.value);
      for (const m of items.value) next.delete(m.uid);
      selection.value = next;
    } else {
      selection.value = new Set([...selection.value, ...items.value.map((m) => m.uid)]);
    }
  }

  function resetMailbox(): void {
    foldersCtl?.abort();
    listCtl?.abort();
    messageCtl?.abort();
    folders.value = [];
    items.value = [];
    total.value = 0;
    page.value = 1;
    query.value = '';
    message.value = null;
    selectedUid.value = null;
    folder.value = 'INBOX';
    selection.value = new Set();
  }

  async function loadAccounts(): Promise<void> {
    try {
      const res = await api.accounts();
      accounts.value = res.accounts;
      accountsLoaded.value = true;
      if (!activeAccounts.value.some((a) => a.id === accountId.value)) {
        accountId.value = activeAccounts.value[0]?.id ?? null;
        resetMailbox();
      }
    } catch (err) {
      error.value = messageOf(err);
    }
  }

  async function loadFolders(): Promise<void> {
    const id = accountId.value;
    if (!id) return;
    foldersCtl?.abort();
    const ctl = (foldersCtl = new AbortController());
    foldersLoading.value = true;
    try {
      const res = await api.folders(id, ctl.signal);
      if (ctl.signal.aborted) return;
      folders.value = res.folders;
    } catch (err) {
      if (!ctl.signal.aborted) error.value = messageOf(err);
    } finally {
      if (foldersCtl === ctl) foldersLoading.value = false;
    }
  }

  async function loadMessages(): Promise<void> {
    const id = accountId.value;
    if (!id) return;
    listCtl?.abort();
    const ctl = (listCtl = new AbortController());
    listLoading.value = true;
    error.value = null;
    try {
      const res = await api.messages(id, folder.value, page.value, query.value, ctl.signal);
      if (ctl.signal.aborted) return;
      items.value = res.items;
      total.value = res.total;
      // Markierungen nur fuer sichtbare Nachrichten behalten (Seite, Suche oder Inhalt koennen sich geaendert haben).
      const visible = new Set(res.items.map((m) => m.uid));
      if ([...selection.value].some((uid) => !visible.has(uid))) {
        selection.value = new Set([...selection.value].filter((uid) => visible.has(uid)));
      }
    } catch (err) {
      if (!ctl.signal.aborted) {
        items.value = [];
        total.value = 0;
        error.value = messageOf(err);
      }
    } finally {
      if (listCtl === ctl) listLoading.value = false;
    }
  }

  async function selectAccount(id: string): Promise<void> {
    if (id === accountId.value && folders.value.length) return;
    accountId.value = id;
    resetMailbox();
    await Promise.all([loadFolders(), loadMessages()]);
  }

  async function selectFolder(path: string): Promise<void> {
    folder.value = path;
    page.value = 1;
    query.value = '';
    message.value = null;
    selectedUid.value = null;
    selection.value = new Set();
    messageCtl?.abort();
    await loadMessages();
  }

  /** Springt zu einer bestimmten Mail, z. B. aus der Rechnungsliste. */
  async function openFrom(account: string, path: string, uid: number): Promise<void> {
    if (!activeAccounts.value.some((a) => a.id === account)) {
      error.value = 'Das Konto dieser Mail ist pausiert oder entfernt.';
      return;
    }
    await selectAccount(account);
    if (folder.value !== path) await selectFolder(path);
    await openMessage(uid);
  }

  async function search(q: string): Promise<void> {
    query.value = q.trim();
    page.value = 1;
    await loadMessages();
  }

  async function goToPage(p: number): Promise<void> {
    page.value = Math.min(Math.max(1, p), pageCount.value);
    await loadMessages();
  }

  async function refresh(): Promise<void> {
    await Promise.all([loadFolders(), loadMessages()]);
  }

  function patchSummary(uid: number, patch: Partial<MessageSummary>): void {
    const idx = items.value.findIndex((m) => m.uid === uid);
    const current = items.value[idx];
    if (current) items.value[idx] = { ...current, ...patch };
  }

  function adjustUnseen(delta: number): void {
    const f = folders.value.find((x) => x.path === folder.value);
    if (f) f.unseen = Math.max(0, f.unseen + delta);
  }

  async function openMessage(uid: number, images = false): Promise<void> {
    const id = accountId.value;
    if (!id) return;
    messageCtl?.abort();
    const ctl = (messageCtl = new AbortController());
    const sameMessage = selectedUid.value === uid;
    selectedUid.value = uid;
    showImages.value = images;
    if (!sameMessage) message.value = null;
    messageLoading.value = true;
    error.value = null;
    const openedFolder = folder.value;
    try {
      const res = await api.message(id, openedFolder, uid, images, ctl.signal);
      if (ctl.signal.aborted) return;
      message.value = res.message;
      if (!res.message.seen) {
        // Die Mail ist bereits sichtbar: ein Fehler beim Markieren darf das nicht stoeren.
        api
          .setSeen(id, openedFolder, uid, true)
          .then(() => {
            if (message.value?.uid === uid) message.value = { ...message.value, seen: true };
            patchSummary(uid, { seen: true });
            adjustUnseen(-1);
          })
          .catch(() => undefined);
      }
    } catch (err) {
      if (!ctl.signal.aborted) {
        error.value = messageOf(err);
        selectedUid.value = null;
      }
    } finally {
      if (messageCtl === ctl) messageLoading.value = false;
    }
  }

  /** Faerbt Mails in der Liste sofort gruen; der Server hat sie beim Speichern bereits vermerkt. */
  function markDriveSaved(uids: number[]): void {
    const set = new Set(uids);
    items.value = items.value.map((m) => (set.has(m.uid) && !m.driveSaved ? { ...m, driveSaved: true } : m));
  }

  function closeMessage(): void {
    messageCtl?.abort();
    message.value = null;
    selectedUid.value = null;
  }

  async function markUnread(): Promise<void> {
    const id = accountId.value;
    const msg = message.value;
    if (!id || !msg) return;
    try {
      await api.setSeen(id, msg.folder, msg.uid, false);
      patchSummary(msg.uid, { seen: false });
      adjustUnseen(1);
      closeMessage();
    } catch (err) {
      error.value = messageOf(err);
    }
  }

  async function trashCurrent(): Promise<void> {
    const id = accountId.value;
    const msg = message.value;
    if (!id || !msg) return;
    try {
      await api.trash(id, msg.folder, msg.uid);
      closeMessage();
      await refresh();
    } catch (err) {
      error.value = messageOf(err);
    }
  }

  /** Gemeinsamer Ablauf fuer Sammel-Aktionen: offene Mail schliessen, wenn betroffen, danach neu laden. */
  async function runBulk(action: (id: string, folder: string, uids: number[]) => Promise<unknown>): Promise<boolean> {
    const id = accountId.value;
    const uids = [...selection.value];
    if (!id || uids.length === 0 || bulkBusy.value) return false;
    bulkBusy.value = true;
    error.value = null;
    try {
      await action(id, folder.value, uids);
      if (selectedUid.value !== null && selection.value.has(selectedUid.value)) closeMessage();
      selection.value = new Set();
      return true;
    } catch (err) {
      error.value = messageOf(err);
      return false;
    } finally {
      bulkBusy.value = false;
      // Auch nach einem Fehler neu laden: ein Teil kann bereits verschoben sein.
      await refresh();
    }
  }

  function bulkTrash(): Promise<boolean> {
    return runBulk((id, f, uids) => api.trashMany(id, f, uids));
  }

  /** Endgueltig loeschen; nur im Papierkorb (der Server prueft das ebenfalls). */
  function bulkDelete(): Promise<boolean> {
    if (currentFolder.value?.specialUse !== '\\Trash') return Promise.resolve(false);
    return runBulk((id, f, uids) => api.deleteMany(id, f, uids));
  }

  /** Leert den Papierkorb des aktuellen Kontos vollstaendig. */
  async function emptyTrash(): Promise<boolean> {
    const id = accountId.value;
    if (!id || bulkBusy.value) return false;
    const inTrash = currentFolder.value?.specialUse === '\\Trash';
    bulkBusy.value = true;
    error.value = null;
    try {
      await api.emptyTrash(id);
      if (inTrash) {
        closeMessage();
        selection.value = new Set();
      }
      return true;
    } catch (err) {
      error.value = messageOf(err);
      return false;
    } finally {
      bulkBusy.value = false;
      await refresh();
    }
  }

  function bulkMove(destination: string): Promise<boolean> {
    if (!destination || destination === folder.value) return Promise.resolve(false);
    return runBulk((id, f, uids) => api.moveMany(id, f, uids, destination));
  }

  function openCompose(draft: ComposeDraft): void {
    compose.value = draft;
  }

  function closeCompose(): void {
    compose.value = null;
  }

  function clearError(): void {
    error.value = null;
  }

  return {
    accounts,
    activeAccounts,
    accountsLoaded,
    accountId,
    account,
    folders,
    foldersLoading,
    folder,
    currentFolder,
    items,
    total,
    page,
    pageSize,
    pageCount,
    query,
    listLoading,
    message,
    messageLoading,
    selectedUid,
    showImages,
    error,
    compose,
    loadAccounts,
    loadFolders,
    loadMessages,
    selectAccount,
    selectFolder,
    search,
    goToPage,
    refresh,
    openMessage,
    openFrom,
    closeMessage,
    markUnread,
    trashCurrent,
    patchSummary,
    selection,
    selectedCount,
    allOnPageSelected,
    moveTargets,
    bulkBusy,
    toggleSelect,
    toggleSelectAllOnPage,
    clearSelection,
    bulkTrash,
    bulkMove,
    bulkDelete,
    markDriveSaved,
    emptyTrash,
    openCompose,
    closeCompose,
    clearError,
  };
});
