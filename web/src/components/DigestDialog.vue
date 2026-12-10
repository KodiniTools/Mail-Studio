<script setup lang="ts">
import { ListChecks, LoaderCircle, Paperclip, ShieldAlert, Square, X } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { api, ApiError } from '@/api';
import type { DigestResponse } from '@/types';
import { displayName, formatListDate, groupDigest } from '@/utils';

const props = defineProps<{ accountId: string; folder: string; folderLabel: string; unseen: number | null }>();
const emit = defineEmits<{ close: []; open: [uid: number] }>();

const limit = ref(15);
const busy = ref(false);
const error = ref<string | null>(null);
const result = ref<DigestResponse | null>(null);
let controller: AbortController | null = null;

const groups = computed(() => (result.value ? groupDigest(result.value.items) : []));
const notCovered = computed(() => (result.value ? result.value.totalUnseen - result.value.items.length : 0));

onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  controller?.abort();
});

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}

async function run(): Promise<void> {
  controller?.abort();
  const ctl = (controller = new AbortController());
  busy.value = true;
  error.value = null;
  result.value = null;
  try {
    const res = await api.digest(props.accountId, props.folder, limit.value, ctl.signal);
    if (ctl.signal.aborted) return;
    result.value = res;
  } catch (err) {
    if (!ctl.signal.aborted)
      error.value = err instanceof ApiError ? err.message : 'Überblick konnte nicht erstellt werden.';
  } finally {
    if (controller === ctl) busy.value = false;
  }
}

function cancel(): void {
  controller?.abort();
  busy.value = false;
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-stretch justify-center bg-black/70 p-0 sm:p-6"
    role="dialog"
    aria-modal="true"
    aria-label="Überblick über ungelesene Nachrichten"
    @click.self="emit('close')"
  >
    <div
      class="card flex min-h-0 w-full max-w-[820px] flex-col overflow-hidden !rounded-none sm:!rounded-2xl"
      style="box-shadow: var(--menu-shadow)"
    >
      <div class="flex items-center gap-3 border-b border-border px-5 py-3">
        <ListChecks :size="19" :stroke-width="1.8" class="text-link" />
        <div class="min-w-0 flex-1">
          <h2 class="text-[19px]">Überblick</h2>
          <p class="truncate text-[12.5px] text-muted-foreground">Ungelesene Nachrichten in „{{ folderLabel }}“</p>
        </div>
        <button class="btn btn-ghost btn-icon" aria-label="Schließen" @click="emit('close')"><X :size="19" /></button>
      </div>

      <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-5" aria-live="polite">
        <div v-if="!result && !busy" class="space-y-4">
          <p class="text-muted-foreground">
            Claude liest den Text der neuesten ungelesenen Nachrichten und sortiert sie: Was braucht eine Antwort, was
            ist zu erledigen, was ist nur zur Kenntnis. Die Nachrichten bleiben ungelesen, Anhänge werden nicht
            übertragen.
          </p>
          <p v-if="unseen === 0" class="notice">In diesem Ordner gibt es gerade keine ungelesenen Nachrichten.</p>
          <div class="flex flex-wrap items-end gap-3">
            <div>
              <label class="label" for="digest-limit">Höchstens auswerten</label>
              <select id="digest-limit" v-model.number="limit" class="field !w-auto">
                <option :value="10">10 Nachrichten</option>
                <option :value="15">15 Nachrichten</option>
                <option :value="30">30 Nachrichten</option>
              </select>
            </div>
            <button class="btn btn-primary" @click="run">
              <ListChecks :size="17" :stroke-width="1.8" /> Überblick erstellen
            </button>
          </div>
          <p class="text-[12.5px] text-muted-foreground">
            Der Text dieser Nachrichten wird dafür an die Claude-API gesendet. Mehr Nachrichten kosten entsprechend
            mehr.
          </p>
        </div>

        <div v-if="busy" class="notice flex items-center gap-2">
          <LoaderCircle :size="17" class="spin" />
          <span class="flex-1">Claude liest die Nachrichten. Das dauert je nach Anzahl bis zu einer Minute.</span>
          <button class="btn btn-sm" @click="cancel"><Square :size="13" /> Abbrechen</button>
        </div>
        <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>

        <template v-if="result">
          <p v-if="result.items.length === 0" class="notice">Keine ungelesenen Nachrichten in diesem Ordner.</p>
          <p v-else class="text-[13.5px] text-muted-foreground">
            {{ result.items.length }} {{ result.items.length === 1 ? 'Nachricht' : 'Nachrichten' }} ausgewertet.
            <template v-if="notCovered > 0"
              >{{ notCovered }} ältere ungelesene {{ notCovered === 1 ? 'Nachricht ist' : 'Nachrichten sind' }} nicht
              enthalten.</template
            >
          </p>

          <section v-for="g in groups" :key="g.category" :aria-label="g.label">
            <h3 class="mb-2 flex items-center gap-2 text-[17px]">
              {{ g.label }} <span class="chip !h-5 !px-2">{{ g.items.length }}</span>
            </h3>
            <ul class="space-y-2">
              <li v-for="item in g.items" :key="item.uid">
                <button
                  class="block w-full rounded-xl border bg-background px-4 py-3 text-left transition-colors hover:border-accent/60"
                  :class="item.suspicious ? 'border-destructive/70' : 'border-border'"
                  :title="'Nachricht öffnen'"
                  @click="emit('open', item.uid)"
                >
                  <div class="flex items-baseline gap-2">
                    <span class="min-w-0 flex-1 truncate text-[15px]">{{ displayName(item.from) }}</span>
                    <Paperclip
                      v-if="item.hasAttachments"
                      :size="13"
                      :stroke-width="1.8"
                      class="shrink-0 self-center text-link"
                      aria-label="Mit Anhang"
                    />
                    <span class="shrink-0 text-[12.5px] text-muted-foreground">{{ formatListDate(item.date) }}</span>
                  </div>
                  <p class="truncate text-[13.5px] text-muted-foreground">{{ item.subject }}</p>
                  <p v-if="item.suspicious" class="mt-1.5 flex items-center gap-1.5 text-[13.5px] text-destructive">
                    <ShieldAlert :size="15" :stroke-width="1.8" /> Möglicher Betrugsversuch. Keine Links öffnen, nichts
                    eingeben.
                  </p>
                  <p class="mt-1.5 text-[14.5px]">{{ item.summary }}</p>
                  <p v-if="item.action" class="mt-1 text-[14px] text-accent">→ {{ item.action }}</p>
                </button>
              </li>
            </ul>
          </section>

          <button v-if="!busy" class="btn btn-sm" @click="((result = null), (error = null))">
            Neuen Überblick erstellen
          </button>
        </template>
      </div>
    </div>
  </div>
</template>
