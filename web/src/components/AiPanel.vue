<script setup lang="ts">
import {
  CalendarPlus,
  Copy,
  FileSearch,
  HardDrive,
  Languages,
  LoaderCircle,
  MessageSquareReply,
  Receipt,
  Sparkles,
  Square,
  X,
} from 'lucide-vue-next';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { api, ApiError } from '@/api';
import type { AiAction, AiResponse, MessageDetail } from '@/types';
import EventsCard from './EventsCard.vue';
import InvoiceCard from './InvoiceCard.vue';

/** driveEnabled: Google Drive ist eingerichtet; dann gibt es „Anhänge in Drive“. */
const props = defineProps<{ accountId: string; message: MessageDetail; driveEnabled?: boolean }>();
const emit = defineEmits<{ close: []; useAsReply: [text: string]; drive: [] }>();

const instruction = ref('');
const tone = ref('');
const language = ref('Deutsch');
const includeAttachments = ref(props.message.attachments.some((a) => !a.inline));
const busy = ref<AiAction | null>(null);
const error = ref<string | null>(null);
const result = ref<AiResponse | null>(null);
const resultAction = ref<AiAction | null>(null);
const copied = ref(false);
/** Rechnungs-Auswertung: eigene Karte mit eigener Anfrage. Neuer Klick = neue Auswertung. */
const invoiceRun = ref(0);
const eventsRun = ref(0);
let controller: AbortController | null = null;

const realAttachments = computed(() => props.message.attachments.filter((a) => !a.inline));

// Andere Mail: laufende Anfrage abbrechen, altes Ergebnis nicht stehen lassen.
watch(
  () => [props.message.uid, props.message.folder],
  () => {
    controller?.abort();
    result.value = null;
    error.value = null;
    busy.value = null;
    // Standard: Anhaenge mitschicken, damit Antworten ihren Inhalt beruecksichtigen.
    includeAttachments.value = realAttachments.value.length > 0;
    invoiceRun.value = 0;
    eventsRun.value = 0;
  },
);
onBeforeUnmount(() => controller?.abort());

async function run(action: AiAction): Promise<void> {
  controller?.abort();
  const ctl = (controller = new AbortController());
  busy.value = action;
  error.value = null;
  copied.value = false;
  try {
    const res = await api.ai(
      {
        action,
        accountId: props.accountId,
        source: { folder: props.message.folder, uid: props.message.uid },
        instruction: instruction.value.trim() || undefined,
        tone: action === 'reply' && tone.value ? tone.value : undefined,
        language: action === 'translate' ? language.value : undefined,
        includeAttachments: includeAttachments.value,
      },
      ctl.signal,
    );
    if (ctl.signal.aborted) return;
    result.value = res;
    resultAction.value = action;
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Anfrage an Claude fehlgeschlagen.';
  } finally {
    if (controller === ctl) busy.value = null;
  }
}

function cancel(): void {
  controller?.abort();
  busy.value = null;
}

async function copy(): Promise<void> {
  if (!result.value) return;
  try {
    await navigator.clipboard.writeText(result.value.text);
    copied.value = true;
  } catch {
    error.value = 'Kopieren nicht möglich. Bitte Text markieren und manuell kopieren.';
  }
}
</script>

<template>
  <aside class="flex h-full min-h-0 flex-col border-l border-border bg-card" aria-label="Claude">
    <div class="flex items-center gap-2 border-b border-border px-4 py-3">
      <Sparkles :size="18" :stroke-width="1.8" class="text-link" />
      <h2 class="flex-1 text-[17px]">Claude</h2>
      <button class="btn btn-ghost btn-icon !h-8 !w-8" aria-label="Claude schließen" @click="emit('close')">
        <X :size="17" />
      </button>
    </div>

    <div class="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <div>
        <label class="label" for="ai-instruction">Vorgabe (optional)</label>
        <textarea
          id="ai-instruction"
          v-model="instruction"
          class="field"
          rows="3"
          placeholder="z. B. freundlich zusagen, Termin nächste Woche vorschlagen"
        />
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div>
          <label class="label" for="ai-tone">Ton der Antwort</label>
          <select id="ai-tone" v-model="tone" class="field">
            <option value="">Freundlich, sachlich</option>
            <option value="förmlich">Förmlich</option>
            <option value="locker und kurz">Locker, kurz</option>
            <option value="bestimmt, aber höflich">Bestimmt</option>
          </select>
        </div>
        <div>
          <label class="label" for="ai-language">Übersetzen nach</label>
          <select id="ai-language" v-model="language" class="field">
            <option>Deutsch</option>
            <option>Englisch</option>
            <option>Kroatisch</option>
            <option>Französisch</option>
            <option>Italienisch</option>
          </select>
        </div>
      </div>

      <label v-if="realAttachments.length" class="flex items-start gap-2 text-[14px] text-muted-foreground">
        <input v-model="includeAttachments" type="checkbox" class="mt-1 accent-[hsl(var(--primary))]" />
        <span
          >Anhänge mitschicken ({{ realAttachments.length }}): PDF, Bilder und Textdateien werden an Claude
          übertragen.</span
        >
      </label>

      <div class="grid grid-cols-2 gap-2">
        <button class="btn btn-sm" :disabled="busy !== null" @click="run('summarize')">
          <Sparkles :size="15" :stroke-width="1.8" /> Zusammenfassen
        </button>
        <button class="btn btn-sm btn-primary" :disabled="busy !== null" @click="run('reply')">
          <MessageSquareReply :size="15" :stroke-width="1.8" /> Antwort entwerfen
        </button>
        <button class="btn btn-sm" :disabled="busy !== null" @click="run('translate')">
          <Languages :size="15" :stroke-width="1.8" /> Übersetzen
        </button>
        <button
          class="btn btn-sm"
          :disabled="busy !== null || realAttachments.length === 0"
          @click="run('attachments')"
        >
          <FileSearch :size="15" :stroke-width="1.8" /> Anhänge auswerten
        </button>
        <button class="btn btn-sm" @click="invoiceRun += 1">
          <Receipt :size="15" :stroke-width="1.8" /> Rechnung auslesen
        </button>
        <button class="btn btn-sm" @click="eventsRun += 1">
          <CalendarPlus :size="15" :stroke-width="1.8" /> Termine und Fristen
        </button>
        <button
          v-if="driveEnabled"
          class="btn btn-sm col-span-2"
          :disabled="realAttachments.length === 0"
          :title="realAttachments.length === 0 ? 'Diese Mail hat keine Anhänge' : 'Mit Vorschlag für Ordner und Namen'"
          data-test="ai-drive"
          @click="emit('drive')"
        >
          <HardDrive :size="15" :stroke-width="1.8" /> Anhänge in Drive speichern
        </button>
      </div>

      <EventsCard v-if="eventsRun > 0" :key="`ev-${eventsRun}`" :account-id="accountId" :message="message" />
      <InvoiceCard v-if="invoiceRun > 0" :key="invoiceRun" :account-id="accountId" :message="message" />

      <div v-if="busy" class="notice flex items-center gap-2" aria-live="polite">
        <LoaderCircle :size="17" class="spin" />
        <span class="flex-1">Claude arbeitet</span>
        <button class="btn btn-sm" @click="cancel"><Square :size="13" /> Abbrechen</button>
      </div>
      <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>

      <div v-if="result && !busy" class="space-y-3">
        <div class="whitespace-pre-wrap break-words rounded-xl border border-border bg-background p-4 text-[14.5px]">
          {{ result.text }}
        </div>
        <p v-if="result.usedAttachments.length" class="text-[12.5px] text-muted-foreground">
          Ausgewertet: {{ result.usedAttachments.join(', ') }}
        </p>
        <p v-if="result.skippedAttachments.length" class="text-[12.5px] text-muted-foreground">
          Nicht ausgewertet: {{ result.skippedAttachments.map((s) => `${s.filename} (${s.reason})`).join(', ') }}
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            v-if="resultAction === 'reply'"
            class="btn btn-sm btn-primary"
            @click="emit('useAsReply', result.text)"
          >
            <MessageSquareReply :size="15" :stroke-width="1.8" /> In Antwort übernehmen
          </button>
          <button class="btn btn-sm" @click="copy">
            <Copy :size="15" :stroke-width="1.8" /> {{ copied ? 'Kopiert' : 'Kopieren' }}
          </button>
        </div>
        <p class="text-[12.5px] text-muted-foreground">
          Claude sendet nichts selbst. Jeder Entwurf wird erst nach Ihrer Prüfung von Ihnen verschickt.
        </p>
      </div>
    </div>
  </aside>
</template>
