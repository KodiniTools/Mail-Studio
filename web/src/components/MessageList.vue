<script setup lang="ts">
import {
  ChevronLeft,
  ChevronRight,
  FolderInput,
  HardDrive,
  ListChecks,
  LoaderCircle,
  Paperclip,
  RefreshCw,
  Reply,
  Search,
  Trash2,
  X,
} from 'lucide-vue-next';
import { nextTick, ref, watch } from 'vue';
import type { DriveBulkMail } from '@/types';
import { useAuthStore } from '@/stores/auth';
import { useMailStore } from '@/stores/mail';
import { displayName, folderLabel, formatListDate } from '@/utils';
import DigestDialog from './DigestDialog.vue';
import DriveBulkDialog from './DriveBulkDialog.vue';

const mail = useMailStore();
const auth = useAuthStore();
const digestOpen = ref(false);

/** Momentaufnahme der Auswahl, solange der Drive-Dialog offen ist. */
const driveMails = ref<DriveBulkMail[] | null>(null);

function openDriveBulk(): void {
  const known = new Map(mail.items.map((m) => [m.uid, m]));
  driveMails.value = [...mail.selection].map((uid) => {
    const m = known.get(uid);
    return {
      uid,
      subject: m?.subject ?? '',
      hasAttachments: m ? m.hasAttachments : null,
      driveSaved: m?.driveSaved === true,
    };
  });
}

function closeDriveBulk(saved: boolean): void {
  driveMails.value = null;
  if (saved) mail.clearSelection();
}

function openFromDigest(uid: number): void {
  digestOpen.value = false;
  void mail.openMessage(uid);
}
const searchText = ref(mail.query);

watch(
  () => mail.query,
  (q) => {
    searchText.value = q;
  },
);

function submitSearch(): void {
  void mail.search(searchText.value);
}

function clearSearch(): void {
  searchText.value = '';
  void mail.search('');
}

/** Offene Rueckfrage vor dem endgueltigen Loeschen: markierte Mails oder der ganze Papierkorb. */
const confirmDelete = ref<'selected' | 'all' | null>(null);

const cancelDeleteBtn = ref<HTMLButtonElement | null>(null);
watch(confirmDelete, async (open) => {
  if (!open) return;
  // Fokus auf „Abbrechen“: Enter loescht nicht versehentlich, Escape schliesst.
  await nextTick();
  cancelDeleteBtn.value?.focus();
});

async function runConfirmedDelete(): Promise<void> {
  const what = confirmDelete.value;
  confirmDelete.value = null;
  if (what === 'selected') await mail.bulkDelete();
  else if (what === 'all') await mail.emptyTrash();
}

function isTrashFolder(): boolean {
  return mail.currentFolder?.specialUse === '\\Trash';
}

function onMoveTarget(event: Event): void {
  const select = event.target as HTMLSelectElement;
  const destination = select.value;
  // Zurueck auf den Platzhalter, damit dasselbe Ziel spaeter erneut waehlbar ist.
  select.value = '';
  if (destination) void mail.bulkMove(destination);
}

function isSentFolder(): boolean {
  return mail.currentFolder?.specialUse === '\\Sent' || mail.currentFolder?.specialUse === '\\Drafts';
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col">
    <div class="space-y-2 border-b border-border p-3">
      <div class="flex gap-2 lg:hidden">
        <select
          class="field"
          aria-label="Konto"
          :value="mail.accountId ?? ''"
          @change="mail.selectAccount(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="a in mail.activeAccounts" :key="a.id" :value="a.id">{{ a.label }}</option>
        </select>
        <select
          class="field"
          aria-label="Ordner"
          :value="mail.folder"
          @change="mail.selectFolder(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="f in mail.folders.filter((x) => x.selectable)" :key="f.path" :value="f.path">
            {{ folderLabel(f) }}{{ f.unseen ? ` (${f.unseen})` : '' }}
          </option>
        </select>
      </div>
      <form class="flex items-center gap-2" role="search" @submit.prevent="submitSearch">
        <div class="relative flex-1">
          <Search
            :size="17"
            :stroke-width="1.8"
            class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-link"
          />
          <input
            v-model="searchText"
            class="field !rounded-full !pl-10 !pr-9"
            type="search"
            placeholder="Betreff, Absender, Empfänger"
            aria-label="Im Ordner suchen"
          />
          <button
            v-if="mail.query"
            type="button"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            aria-label="Suche zurücksetzen"
            @click="clearSearch"
          >
            <X :size="16" />
          </button>
        </div>
        <button
          type="button"
          class="btn btn-icon"
          :title="
            auth.features.ai
              ? 'Überblick über ungelesene Nachrichten'
              : 'ANTHROPIC_API_KEY ist auf dem Server nicht gesetzt'
          "
          aria-label="Überblick über ungelesene Nachrichten"
          :disabled="!auth.features.ai || !mail.accountId"
          @click="digestOpen = true"
        >
          <ListChecks :size="17" :stroke-width="1.8" class="text-link" />
        </button>
        <button
          type="button"
          class="btn btn-icon"
          title="Aktualisieren"
          aria-label="Aktualisieren"
          :disabled="mail.listLoading"
          @click="mail.refresh()"
        >
          <RefreshCw :size="17" :stroke-width="1.8" class="text-link" :class="{ spin: mail.listLoading }" />
        </button>
      </form>
    </div>

    <div
      v-if="mail.items.length > 0"
      class="flex min-h-11 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5 text-[13px]"
      data-test="bulk-bar"
    >
      <label class="flex cursor-pointer items-center gap-2 text-muted-foreground">
        <input
          type="checkbox"
          class="h-4 w-4 cursor-pointer accent-accent"
          :checked="mail.allOnPageSelected"
          :indeterminate="mail.selectedCount > 0 && !mail.allOnPageSelected"
          aria-label="Alle Nachrichten auf dieser Seite markieren"
          data-test="select-all"
          @change="mail.toggleSelectAllOnPage()"
        />
        <span v-if="mail.selectedCount === 0">Alle markieren</span>
        <span v-else class="text-foreground">{{ mail.selectedCount }} ausgewählt</span>
      </label>
      <div v-if="mail.selectedCount === 0 && isTrashFolder()" class="ml-auto flex items-center gap-1.5">
        <LoaderCircle v-if="mail.bulkBusy" :size="16" class="spin text-muted-foreground" />
        <button
          type="button"
          class="btn btn-ghost btn-danger !h-8 !px-2.5"
          :disabled="mail.bulkBusy"
          data-test="empty-trash"
          @click="confirmDelete = 'all'"
        >
          <Trash2 :size="16" :stroke-width="1.8" /> Papierkorb leeren
        </button>
      </div>
      <template v-if="mail.selectedCount > 0">
        <div class="ml-auto flex items-center gap-1.5">
          <LoaderCircle v-if="mail.bulkBusy" :size="16" class="spin text-muted-foreground" />
          <button
            v-if="!isTrashFolder()"
            type="button"
            class="btn btn-ghost !h-8 !px-2.5"
            :disabled="mail.bulkBusy"
            title="In den Papierkorb"
            data-test="bulk-trash"
            @click="mail.bulkTrash()"
          >
            <Trash2 :size="16" :stroke-width="1.8" class="text-link" />
            <span class="hidden sm:inline">Löschen</span>
          </button>
          <button
            v-if="isTrashFolder()"
            type="button"
            class="btn btn-ghost btn-danger !h-8 !px-2.5"
            :disabled="mail.bulkBusy"
            title="Markierte Nachrichten endgültig löschen"
            data-test="bulk-delete"
            @click="confirmDelete = 'selected'"
          >
            <Trash2 :size="16" :stroke-width="1.8" />
            <span class="hidden sm:inline">Endgültig löschen</span>
          </button>
          <button
            v-if="auth.features.drive"
            type="button"
            class="btn btn-ghost !h-8 !px-2.5"
            :disabled="mail.bulkBusy"
            title="Anhänge der markierten Mails in Google Drive speichern"
            data-test="bulk-drive"
            @click="openDriveBulk"
          >
            <HardDrive :size="16" :stroke-width="1.8" class="text-link" />
            <span class="hidden sm:inline">In Drive</span>
          </button>
          <label class="relative flex items-center" title="Verschieben nach">
            <FolderInput
              :size="16"
              :stroke-width="1.8"
              class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-link"
            />
            <select
              class="field !h-8 !w-auto !py-0 !pl-8 !text-[13px]"
              aria-label="Markierte Nachrichten verschieben nach"
              :disabled="mail.bulkBusy || mail.moveTargets.length === 0"
              data-test="bulk-move"
              @change="onMoveTarget"
            >
              <option value="">Verschieben nach …</option>
              <option v-for="f in mail.moveTargets" :key="f.path" :value="f.path">{{ folderLabel(f) }}</option>
            </select>
          </label>
          <button
            type="button"
            class="btn btn-ghost btn-icon !h-8 !w-8"
            :disabled="mail.bulkBusy"
            aria-label="Auswahl aufheben"
            title="Auswahl aufheben"
            @click="mail.clearSelection()"
          >
            <X :size="16" />
          </button>
        </div>
      </template>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
      <div
        v-if="mail.listLoading && mail.items.length === 0"
        class="flex items-center justify-center gap-2 p-10 text-muted-foreground"
      >
        <LoaderCircle :size="18" class="spin" /> Nachrichten werden geladen
      </div>
      <p v-else-if="mail.items.length === 0" class="p-10 text-center text-muted-foreground">
        {{ mail.query ? 'Keine Treffer für diese Suche.' : 'Dieser Ordner ist leer.' }}
      </p>
      <ul v-else>
        <li
          v-for="m in mail.items"
          :key="m.uid"
          class="flex items-stretch border-b border-border transition-colors"
          :class="[
            m.driveSaved
              ? mail.selectedUid === m.uid || mail.selection.has(m.uid)
                ? 'drive-saved drive-saved-active'
                : 'drive-saved'
              : mail.selectedUid === m.uid || mail.selection.has(m.uid)
                ? 'bg-muted hover:bg-secondary'
                : 'hover:bg-secondary',
            m.seen ? '' : 'border-l-[3px] border-l-accent',
          ]"
          :data-drive-saved="m.driveSaved ? 'true' : undefined"
        >
          <label class="flex shrink-0 cursor-pointer items-start pl-4 pr-1 pt-[15px]">
            <input
              type="checkbox"
              class="h-4 w-4 cursor-pointer accent-accent"
              :checked="mail.selection.has(m.uid)"
              :aria-label="`Nachricht markieren: ${m.subject}`"
              data-test="select-row"
              @change="mail.toggleSelect(m.uid)"
            />
          </label>
          <button
            class="block min-w-0 flex-1 py-3 pl-2 pr-4 text-left"
            :aria-current="mail.selectedUid === m.uid ? 'true' : undefined"
            @click="mail.openMessage(m.uid)"
          >
            <div class="flex items-baseline gap-2">
              <span
                class="min-w-0 flex-1 truncate text-[15px]"
                :class="m.seen ? 'text-muted-foreground' : 'text-foreground'"
              >
                {{ isSentFolder() ? `An: ${m.to.map(displayName).join(', ') || '(niemand)'}` : displayName(m.from) }}
              </span>
              <span class="shrink-0 text-[12.5px] text-muted-foreground">{{ formatListDate(m.date) }}</span>
            </div>
            <div class="mt-0.5 flex items-center gap-2">
              <span
                class="min-w-0 flex-1 truncate text-[13.5px]"
                :class="m.seen ? 'text-muted-foreground' : 'text-foreground'"
                >{{ m.subject }}</span
              >
              <Reply
                v-if="m.answered"
                :size="14"
                :stroke-width="1.8"
                class="shrink-0 text-link"
                aria-label="Beantwortet"
              />
              <HardDrive
                v-if="m.driveSaved"
                :size="14"
                :stroke-width="1.8"
                class="shrink-0 text-success"
                aria-label="Anhänge in Drive gespeichert"
              />
              <Paperclip
                v-if="m.hasAttachments"
                :size="14"
                :stroke-width="1.8"
                class="shrink-0 text-link"
                aria-label="Mit Anhang"
              />
            </div>
          </button>
        </li>
      </ul>
    </div>

    <div class="flex items-center justify-between border-t border-border px-3 py-2 text-[13px] text-muted-foreground">
      <span>{{ mail.total }} {{ mail.total === 1 ? 'Nachricht' : 'Nachrichten' }}</span>
      <div class="flex items-center gap-1">
        <button
          class="btn btn-ghost btn-icon !h-8 !w-8"
          :disabled="mail.page <= 1 || mail.listLoading"
          aria-label="Neuere Nachrichten"
          @click="mail.goToPage(mail.page - 1)"
        >
          <ChevronLeft :size="17" />
        </button>
        <span>Seite {{ mail.page }} von {{ mail.pageCount }}</span>
        <button
          class="btn btn-ghost btn-icon !h-8 !w-8"
          :disabled="mail.page >= mail.pageCount || mail.listLoading"
          aria-label="Ältere Nachrichten"
          @click="mail.goToPage(mail.page + 1)"
        >
          <ChevronRight :size="17" />
        </button>
      </div>
    </div>
    <DigestDialog
      v-if="digestOpen && mail.accountId"
      :account-id="mail.accountId"
      :folder="mail.folder"
      :folder-label="mail.currentFolder ? folderLabel(mail.currentFolder) : mail.folder"
      :unseen="mail.currentFolder?.unseen ?? null"
      @close="digestOpen = false"
      @open="openFromDigest"
    />
    <div
      v-if="confirmDelete"
      class="fixed inset-0 z-50 flex items-start justify-center bg-black/70 p-4 pt-[20vh]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-title"
      data-test="confirm-delete"
      @click.self="confirmDelete = null"
      @keydown.esc="confirmDelete = null"
    >
      <div class="card w-full max-w-[440px] space-y-3 p-5" style="box-shadow: var(--menu-shadow)">
        <h2 id="confirm-delete-title" class="text-[19px]">
          {{
            confirmDelete === 'all'
              ? 'Papierkorb leeren?'
              : mail.selectedCount === 1
                ? '1 Nachricht endgültig löschen?'
                : `${mail.selectedCount} Nachrichten endgültig löschen?`
          }}
        </h2>
        <p class="text-[14px] text-muted-foreground">
          <template v-if="confirmDelete === 'all'">
            Alle {{ mail.currentFolder?.total ?? mail.total }} Nachrichten im Papierkorb werden vom Mailserver entfernt.
          </template>
          Das lässt sich nicht rückgängig machen.
        </p>
        <div class="flex justify-end gap-2">
          <button ref="cancelDeleteBtn" type="button" class="btn" @click="confirmDelete = null">Abbrechen</button>
          <button type="button" class="btn btn-danger" data-test="confirm-delete-ok" @click="runConfirmedDelete">
            <Trash2 :size="16" :stroke-width="1.8" />
            {{ confirmDelete === 'all' ? 'Papierkorb leeren' : 'Endgültig löschen' }}
          </button>
        </div>
      </div>
    </div>
    <DriveBulkDialog
      v-if="driveMails && mail.accountId"
      :account-id="mail.accountId"
      :folder="mail.folder"
      :mails="driveMails"
      @saved="(uid) => mail.markDriveSaved([uid])"
      @close="closeDriveBulk"
    />
  </section>
</template>
