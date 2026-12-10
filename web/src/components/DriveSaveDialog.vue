<script setup lang="ts">
import { ExternalLink, HardDrive, LoaderCircle, Sparkles, X } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { api, ApiError } from '@/api';
import type { DriveSaveResult, DriveStatus, MessageDetail } from '@/types';
import { formatSize } from '@/utils';

const props = defineProps<{ accountId: string; message: MessageDetail }>();
const emit = defineEmits<{ close: []; saved: [] }>();

const status = ref<DriveStatus | null>(null);
const suggesting = ref(false);
const saving = ref(false);
const error = ref<string | null>(null);
const byClaude = ref(false);
const result = ref<DriveSaveResult | null>(null);
const path = ref('');
const rows = reactive<{ index: number; original: string; size: number; name: string; selected: boolean }[]>([]);
let controller: AbortController | null = null;

const selectedCount = computed(() => rows.filter((r) => r.selected).length);

async function init(): Promise<void> {
  for (const a of props.message.attachments.filter((x) => !x.inline)) {
    rows.push({ index: a.index, original: a.filename, size: a.size, name: a.filename, selected: true });
  }
  try {
    status.value = await api.driveStatus();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Status von Google Drive nicht abrufbar.';
    return;
  }
  if (status.value.connected) await suggest();
}

async function suggest(): Promise<void> {
  controller?.abort();
  const ctl = (controller = new AbortController());
  suggesting.value = true;
  error.value = null;
  try {
    const res = await api.driveSuggest(props.accountId, props.message.folder, props.message.uid, ctl.signal);
    if (ctl.signal.aborted) return;
    path.value = res.folder;
    byClaude.value = res.byClaude;
    for (const f of res.files) {
      const row = rows.find((r) => r.index === f.index);
      if (row) row.name = f.name;
    }
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Vorschlag fehlgeschlagen.';
  } finally {
    if (controller === ctl) suggesting.value = false;
  }
}

async function save(): Promise<void> {
  if (saving.value || selectedCount.value === 0) return;
  saving.value = true;
  error.value = null;
  try {
    result.value = await api.driveSave({
      accountId: props.accountId,
      folder: props.message.folder,
      uid: props.message.uid,
      path: path.value,
      items: rows.filter((r) => r.selected).map((r) => ({ index: r.index, name: r.name })),
    });
    emit('saved');
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Speichern in Google Drive fehlgeschlagen.';
  } finally {
    saving.value = false;
  }
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && !saving.value) emit('close');
}

onMounted(() => {
  window.addEventListener('keydown', onKey);
  void init();
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  controller?.abort();
});
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-0 sm:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="In Google Drive speichern"
    @click.self="!saving && emit('close')"
  >
    <div class="card w-full max-w-[640px] space-y-4 p-5" style="box-shadow: var(--menu-shadow)">
      <div class="flex items-center gap-2">
        <HardDrive :size="20" :stroke-width="1.8" class="text-link" />
        <h2 class="flex-1 text-[20px]">In Google Drive speichern</h2>
        <button class="btn btn-ghost btn-icon" aria-label="Schließen" :disabled="saving" @click="emit('close')">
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

      <template v-else-if="status && result">
        <p class="notice" role="status">
          {{ result.files.length === 1 ? 'Gespeichert' : `${result.files.length} Dateien gespeichert` }} in
          <strong>{{ result.folder }}</strong>.
        </p>
        <ul class="space-y-2">
          <li v-for="f in result.files" :key="f.id">
            <a
              :href="f.webViewLink"
              target="_blank"
              rel="noopener noreferrer"
              class="flex items-center gap-2 text-[14px]"
            >
              <ExternalLink :size="14" /> {{ f.name }}
            </a>
          </li>
        </ul>
        <div class="flex justify-end">
          <button class="btn btn-primary" @click="emit('close')">Fertig</button>
        </div>
      </template>

      <template v-else-if="status">
        <div>
          <label class="label" for="drive-path">Ordner in „{{ status.root }}“</label>
          <div class="flex items-center gap-2">
            <input
              id="drive-path"
              v-model="path"
              class="field flex-1"
              type="text"
              list="drive-recent"
              placeholder="z. B. Rechnungen/2026/Swisscom"
              :disabled="suggesting"
            />
            <button class="btn btn-sm" :disabled="suggesting || saving" title="Neu vorschlagen" @click="suggest">
              <LoaderCircle v-if="suggesting" :size="15" class="spin" />
              <Sparkles v-else :size="15" :stroke-width="1.8" />
              Vorschlag
            </button>
          </div>
          <datalist id="drive-recent">
            <option v-for="f in status.recentFolders" :key="f" :value="f" />
          </datalist>
          <p v-if="suggesting" class="mt-1 text-[12.5px] text-muted-foreground">
            Claude schlägt Ordner und Namen vor …
          </p>
          <p v-else-if="byClaude" class="mt-1 text-[12.5px] text-muted-foreground">
            Vorschlag von Claude. Ordner und Namen lassen sich ändern.
          </p>
        </div>

        <ul class="space-y-2">
          <li v-for="r in rows" :key="r.index" class="flex items-center gap-2">
            <input
              v-model="r.selected"
              type="checkbox"
              class="accent-[hsl(var(--primary))]"
              :aria-label="`${r.original} speichern`"
            />
            <div class="min-w-0 flex-1">
              <input v-model="r.name" class="field !h-9" type="text" :aria-label="`Name für ${r.original}`" />
              <p class="mt-0.5 truncate text-[12px] text-muted-foreground">
                {{ r.original }} · {{ formatSize(r.size) }}
              </p>
            </div>
          </li>
        </ul>

        <div class="flex items-center justify-end gap-2">
          <button class="btn" :disabled="saving" @click="emit('close')">Abbrechen</button>
          <button class="btn btn-primary" :disabled="saving || suggesting || selectedCount === 0" @click="save">
            <LoaderCircle v-if="saving" :size="16" class="spin" />
            <HardDrive v-else :size="16" :stroke-width="1.8" />
            {{ selectedCount === 1 ? 'Speichern' : `${selectedCount} speichern` }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
