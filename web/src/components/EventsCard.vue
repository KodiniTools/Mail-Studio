<script setup lang="ts">
import { CalendarCheck, CalendarPlus, LoaderCircle, Square } from 'lucide-vue-next';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { api, ApiError } from '@/api';
import { downloadIcs } from '@/ics';
import type { MailEvent, MessageDetail } from '@/types';

const props = defineProps<{ accountId: string; message: MessageDetail }>();

const busy = ref(true);
const error = ref<string | null>(null);
/** Bearbeitbare Kopie der gefundenen Eintraege. */
const events = ref<MailEvent[] | null>(null);
const added = ref<Set<number>>(new Set());
let controller: AbortController | null = null;

async function extract(): Promise<void> {
  controller?.abort();
  const ctl = (controller = new AbortController());
  busy.value = true;
  error.value = null;
  try {
    const res = await api.extractEvents(props.accountId, props.message.folder, props.message.uid, ctl.signal);
    if (ctl.signal.aborted) return;
    events.value = res.events.map((e) => ({ ...e }));
    added.value = new Set();
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Anfrage an Claude fehlgeschlagen.';
  } finally {
    if (controller === ctl) busy.value = false;
  }
}

function cancel(): void {
  controller?.abort();
  busy.value = false;
}

function addToCalendar(index: number): void {
  const e = events.value?.[index];
  if (!e) return;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) {
    error.value = 'Bitte ein gültiges Datum eintragen.';
    return;
  }
  error.value = null;
  downloadIcs({ ...e, notes: [e.notes, `Aus der Mail: ${props.message.subject}`].filter(Boolean).join('\n') });
  added.value = new Set([...added.value, index]);
}

onMounted(() => void extract());
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <section class="space-y-3 rounded-xl border border-border bg-background p-4" aria-label="Termine und Fristen">
    <div v-if="busy" class="flex items-center gap-2 text-[14px]" aria-live="polite">
      <LoaderCircle :size="16" class="spin" />
      <span class="flex-1">Claude sucht Termine und Fristen</span>
      <button class="btn btn-sm" @click="cancel"><Square :size="12" /> Abbrechen</button>
    </div>
    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <button v-if="!busy && !events && error" class="btn btn-sm" @click="extract">Erneut versuchen</button>

    <template v-if="events && !busy">
      <p v-if="events.length === 0" class="text-[14px] text-muted-foreground">
        Claude hat in dieser Mail keine Termine oder Fristen gefunden.
      </p>
      <ul v-else class="space-y-3">
        <li v-for="(e, i) in events" :key="i" class="space-y-2 rounded-lg border border-border p-3 text-[14px]">
          <div class="flex items-center gap-2">
            <span
              class="rounded-full border border-border px-2 py-0.5 text-[12px]"
              :class="e.kind === 'frist' ? 'text-destructive' : 'text-link'"
              >{{ e.kind === 'frist' ? 'Frist' : 'Termin' }}</span
            >
            <input v-model="e.title" class="field !h-8 flex-1" type="text" aria-label="Titel" />
          </div>
          <div class="flex flex-wrap gap-2">
            <input v-model="e.date" class="field !h-8 !w-auto" type="date" aria-label="Datum" />
            <template v-if="e.kind === 'termin'">
              <input v-model="e.start" class="field !h-8 !w-auto" type="time" aria-label="Beginn" />
              <span class="self-center text-muted-foreground">bis</span>
              <input v-model="e.end" class="field !h-8 !w-auto" type="time" aria-label="Ende" />
            </template>
          </div>
          <input
            v-if="e.kind === 'termin'"
            v-model="e.location"
            class="field !h-8"
            type="text"
            placeholder="Ort"
            aria-label="Ort"
          />
          <p v-if="e.notes" class="text-[13px] text-muted-foreground">{{ e.notes }}</p>
          <button class="btn btn-sm" :class="added.has(i) ? '' : 'btn-primary'" @click="addToCalendar(i)">
            <CalendarCheck v-if="added.has(i)" :size="15" :stroke-width="1.8" />
            <CalendarPlus v-else :size="15" :stroke-width="1.8" />
            {{ added.has(i) ? 'Nochmals herunterladen' : 'In Kalender' }}
          </button>
        </li>
      </ul>
      <p class="text-[12.5px] text-muted-foreground">
        „In Kalender“ lädt eine .ics-Datei herunter. Ein Klick darauf öffnet Outlook, Apple oder Google Kalender. Ohne
        Uhrzeit wird es ein ganztägiger Eintrag mit Erinnerung am Vortag um 9 Uhr.
      </p>
    </template>
  </section>
</template>
