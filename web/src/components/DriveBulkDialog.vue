<script setup lang="ts">
import { CircleCheck, ExternalLink, HardDrive, LoaderCircle, X } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { api, ApiError } from '@/api';
import type { DriveBulkMail, DriveStatus } from '@/types';
import { formatSize } from '@/utils';

/** Mehr Mails pro Durchgang dauern zu lange (ein Claude-Vorschlag pro Mail). */
const MAX_MAILS = 25;
/** Gleichzeitige Vorschlaege: schont IMAP-Verbindung und Claude-Limit. */
const PARALLEL = 2;

type EntryState = 'waiting' | 'suggesting' | 'ready' | 'none' | 'error' | 'saving' | 'saved' | 'failed';

interface Entry {
  uid: number;
  subject: string;
  from: string;
  state: EntryState;
  path: string;
  error: string;
  savedFolder: string;
  rows: { index: number; original: string; size: number; name: string; selected: boolean }[];
  links: { id: string; name: string; webViewLink: string }[];
}

const props = defineProps<{ accountId: string; folder: string; mails: DriveBulkMail[] }>();
/** saved = mindestens eine Datei wurde gespeichert. */
const emit = defineEmits<{ close: [saved: boolean]; saved: [uid: number] }>();

const status = ref<DriveStatus | null>(null);
const error = ref<string | null>(null);
const saving = ref(false);
const finished = ref(false);
const controller = new AbortController();

// Bereits gespeicherte Mails nicht erneut hochladen; einzeln geoeffnet geht es weiterhin.
const fresh = props.mails.filter((m) => m.driveSaved !== true);
const alreadySaved = props.mails.length - fresh.length;
const candidates = fresh.filter((m) => m.hasAttachments !== false);
const skippedWithout = fresh.length - candidates.length;
const overLimit = Math.max(0, candidates.length - MAX_MAILS);

const entries = reactive<Entry[]>(
  candidates.slice(0, MAX_MAILS).map((m) => ({
    uid: m.uid,
    subject: m.subject,
    from: '',
    state: 'waiting',
    path: '',
    error: '',
    savedFolder: '',
    rows: [],
    links: [],
  })),
);

const visible = computed(() => entries.filter((e) => e.state !== 'none'));
const withoutCount = computed(() => skippedWithout + entries.filter((e) => e.state === 'none').length);
const loading = computed(() => entries.some((e) => e.state === 'waiting' || e.state === 'suggesting'));
const loadedCount = computed(() => entries.filter((e) => e.state !== 'waiting' && e.state !== 'suggesting').length);
const savable = computed(() =>
  entries.filter((e) => (e.state === 'ready' || e.state === 'failed') && e.rows.some((r) => r.selected)),
);
const fileCount = computed(() => savable.value.reduce((n, e) => n + e.rows.filter((r) => r.selected).length, 0));
const savedFiles = computed(() => entries.reduce((n, e) => n + e.links.length, 0));
const failedCount = computed(() => entries.filter((e) => e.state === 'failed').length);

async function suggestOne(entry: Entry): Promise<void> {
  entry.state = 'suggesting';
  try {
    const res = await api.driveSuggest(props.accountId, props.folder, entry.uid, controller.signal);
    entry.subject = res.subject || entry.subject;
    entry.from = res.from;
    entry.path = res.folder;
    entry.rows = res.files.map((f) => ({
      index: f.index,
      original: f.original,
      size: f.size,
      name: f.name,
      selected: true,
    }));
    entry.state = 'ready';
  } catch (err) {
    if (controller.signal.aborted) return;
    // 400 = Mail hat keine (echten) Anhaenge, z. B. nur eingebettete Bilder.
    if (err instanceof ApiError && err.status === 400) {
      entry.state = 'none';
      return;
    }
    entry.error = err instanceof ApiError ? err.message : 'Vorschlag fehlgeschlagen.';
    entry.state = 'error';
  }
}

async function init(): Promise<void> {
  try {
    status.value = await api.driveStatus(controller.signal);
  } catch (err) {
    if (!controller.signal.aborted) {
      error.value = err instanceof ApiError ? err.message : 'Status von Google Drive nicht abrufbar.';
    }
    return;
  }
  if (!status.value.connected) return;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < entries.length && !controller.signal.aborted) {
      const entry = entries[next];
      next += 1;
      if (entry) await suggestOne(entry);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
}

async function save(): Promise<void> {
  if (saving.value || loading.value || fileCount.value === 0) return;
  saving.value = true;
  error.value = null;
  // Nacheinander: ein Fehler bei einer Mail haelt die uebrigen nicht auf.
  for (const entry of [...savable.value]) {
    entry.state = 'saving';
    entry.error = '';
    try {
      const res = await api.driveSave({
        accountId: props.accountId,
        folder: props.folder,
        uid: entry.uid,
        path: entry.path,
        items: entry.rows.filter((r) => r.selected).map((r) => ({ index: r.index, name: r.name })),
      });
      entry.links = res.files;
      entry.savedFolder = res.folder;
      entry.state = 'saved';
      emit('saved', entry.uid);
    } catch (err) {
      entry.error = err instanceof ApiError ? err.message : 'Speichern fehlgeschlagen.';
      entry.state = 'failed';
    }
  }
  saving.value = false;
  finished.value = true;
}

function close(): void {
  if (!saving.value) emit('close', savedFiles.value > 0);
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') close();
}

onMounted(() => {
  window.addEventListener('keydown', onKey);
  void init();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  controller.abort();
});
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-0 sm:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Anhänge in Google Drive speichern"
    data-test="drive-bulk"
    @click.self="close"
  >
    <div class="card w-full max-w-[720px] space-y-4 p-5" style="box-shadow: var(--menu-shadow)">
      <div class="flex items-center gap-2">
        <HardDrive :size="20" :stroke-width="1.8" class="text-link" />
        <h2 class="flex-1 text-[20px]">Anhänge in Google Drive speichern</h2>
        <button class="btn btn-ghost btn-icon" aria-label="Schließen" :disabled="saving" @click="close">
          <X :size="19" />
        </button>
      </div>

      <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>

      <div v-if="!status && !error" class="flex items-center gap-2 text-muted-foreground">
        <LoaderCircle :size="16" class="spin" /> Verbindung wird geprüft
      </div>

      <p v-else-if="status && !status.connected" class="text-[14px]">
        Google Drive ist noch nicht verbunden.
        <RouterLink :to="{ name: 'accounts' }">Unter „Konten“ verbinden.</RouterLink>
      </p>

      <template v-else-if="status">
        <p v-if="finished" class="notice" role="status" data-test="drive-bulk-done">
          {{ savedFiles === 1 ? '1 Datei gespeichert' : `${savedFiles} Dateien gespeichert` }}.
          <template v-if="failedCount > 0">
            Bei {{ failedCount === 1 ? 'einer Mail' : `${failedCount} Mails` }} hat es nicht geklappt, siehe unten.
          </template>
        </p>
        <p v-else-if="loading" class="flex items-center gap-2 text-[14px] text-muted-foreground">
          <LoaderCircle :size="16" class="spin" />
          Claude schlägt Ordner und Namen vor ({{ loadedCount }} von {{ entries.length }})
        </p>
        <p v-else-if="visible.length === 0" class="text-[14px]" data-test="drive-bulk-empty">
          {{
            alreadySaved > 0 && alreadySaved === mails.length
              ? 'Die Anhänge aller markierten Mails liegen bereits in Drive.'
              : alreadySaved > 0
                ? 'Keine der markierten Mails hat einen Anhang, der noch nicht in Drive liegt.'
                : 'Keine der markierten Mails hat einen Anhang.'
          }}
        </p>
        <p v-else class="text-[13.5px] text-muted-foreground">
          Ordner liegen in „{{ status.root }}“. Ordner und Namen lassen sich ändern, einzelne Dateien abwählen.
        </p>

        <p v-if="withoutCount > 0 && visible.length > 0" class="text-[12.5px] text-muted-foreground">
          {{ withoutCount === 1 ? '1 markierte Mail' : `${withoutCount} markierte Mails` }} ohne Anhang übersprungen.
        </p>
        <p
          v-if="alreadySaved > 0 && visible.length > 0"
          class="text-[12.5px] text-muted-foreground"
          data-test="drive-bulk-already"
        >
          {{ alreadySaved === 1 ? '1 markierte Mail ist' : `${alreadySaved} markierte Mails sind` }} bereits in Drive
          gespeichert und {{ alreadySaved === 1 ? 'wird' : 'werden' }} übersprungen.
        </p>
        <p v-if="overLimit > 0" class="notice text-[13px]">
          Es werden die ersten {{ MAX_MAILS }} Mails bearbeitet.
          {{ overLimit === 1 ? '1 weitere bleibt' : `${overLimit} weitere bleiben` }} für den nächsten Durchgang.
        </p>

        <datalist id="drive-bulk-recent">
          <option v-for="f in status.recentFolders" :key="f" :value="f" />
        </datalist>

        <ul class="space-y-3">
          <li
            v-for="e in visible"
            :key="e.uid"
            class="rounded-lg border border-border p-3"
            :data-test="`drive-bulk-mail-${e.uid}`"
          >
            <div class="flex items-start gap-2">
              <div class="min-w-0 flex-1">
                <p class="truncate text-[14px] font-medium">{{ e.subject || '(kein Betreff)' }}</p>
                <p v-if="e.from" class="truncate text-[12.5px] text-muted-foreground">{{ e.from }}</p>
              </div>
              <LoaderCircle
                v-if="e.state === 'waiting' || e.state === 'suggesting' || e.state === 'saving'"
                :size="16"
                class="spin shrink-0 text-muted-foreground"
              />
              <CircleCheck v-else-if="e.state === 'saved'" :size="17" class="shrink-0 text-link" />
            </div>

            <p v-if="e.error" class="notice notice-error mt-2 text-[13px]" role="alert">{{ e.error }}</p>

            <template v-if="e.state === 'saved'">
              <p class="mt-2 text-[12.5px] text-muted-foreground">Gespeichert in {{ e.savedFolder }}</p>
              <ul class="mt-1 space-y-1">
                <li v-for="f in e.links" :key="f.id">
                  <a
                    :href="f.webViewLink"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="flex items-center gap-2 text-[13.5px]"
                  >
                    <ExternalLink :size="13" /> {{ f.name }}
                  </a>
                </li>
              </ul>
            </template>

            <template v-else-if="e.state === 'ready' || e.state === 'failed' || e.state === 'saving'">
              <input
                v-model="e.path"
                class="field mt-2 !h-9"
                type="text"
                list="drive-bulk-recent"
                placeholder="z. B. Rechnungen/2026/Swisscom"
                :disabled="saving"
                :aria-label="`Ordner für ${e.subject}`"
              />
              <ul class="mt-2 space-y-2">
                <li v-for="r in e.rows" :key="r.index" class="flex items-center gap-2">
                  <input
                    v-model="r.selected"
                    type="checkbox"
                    class="accent-[hsl(var(--primary))]"
                    :disabled="saving"
                    :aria-label="`${r.original} speichern`"
                  />
                  <div class="min-w-0 flex-1">
                    <input
                      v-model="r.name"
                      class="field !h-9"
                      type="text"
                      :disabled="saving"
                      :aria-label="`Name für ${r.original}`"
                    />
                    <p class="mt-0.5 truncate text-[12px] text-muted-foreground">
                      {{ r.original }} · {{ formatSize(r.size) }}
                    </p>
                  </div>
                </li>
              </ul>
            </template>
          </li>
        </ul>

        <div class="flex items-center justify-end gap-2">
          <button v-if="finished && fileCount === 0" class="btn btn-primary" @click="close">Fertig</button>
          <template v-else>
            <button class="btn" :disabled="saving" @click="close">{{ finished ? 'Schließen' : 'Abbrechen' }}</button>
            <button
              class="btn btn-primary"
              :disabled="saving || loading || fileCount === 0"
              data-test="drive-bulk-save"
              @click="save"
            >
              <LoaderCircle v-if="saving" :size="16" class="spin" />
              <HardDrive v-else :size="16" :stroke-width="1.8" />
              {{
                finished ? 'Erneut versuchen' : fileCount === 1 ? '1 Datei speichern' : `${fileCount} Dateien speichern`
              }}
            </button>
          </template>
        </div>
      </template>
    </div>
  </div>
</template>
