<script setup lang="ts">
import {
  Eye,
  EyeOff,
  Languages,
  LoaderCircle,
  MessageSquareReply,
  Paperclip,
  PenLine,
  Send,
  Sparkles,
  Square,
  X,
} from 'lucide-vue-next';
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { api, ApiError } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useMailStore } from '@/stores/mail';
import type { AiAction, ComposeDraft } from '@/types';
import { TEMPLATES } from '@/templates';
import { finalText, formatSize, openPlaceholders, parseAddressList, splitSignature } from '@/utils';
import MailFrame from './MailFrame.vue';

const props = defineProps<{ draft: ComposeDraft }>();
const emit = defineEmits<{ close: []; sent: [warning: string | null] }>();

const mail = useMailStore();
const auth = useAuthStore();

const MAX_TOTAL = 25 * 1024 * 1024;
const MAX_FILE = 20 * 1024 * 1024;

// Arbeitskopie: Abbrechen laesst den uebergebenen Entwurf unveraendert.
const form = reactive<ComposeDraft>({ ...props.draft });
const initial = JSON.stringify(props.draft);
const files = ref<File[]>([]);
const showCc = ref(Boolean(form.cc || form.bcc));
const sending = ref(false);
const error = ref<string | null>(null);
const confirmClose = ref(false);

const aiInstruction = ref('');
const aiLanguage = ref('Englisch');
const aiBusy = ref<AiAction | null>(null);
const previousText = ref<string | null>(null);
const previousSubject = ref<string | null>(null);
let aiController: AbortController | null = null;

const accounts = computed(() => mail.activeAccounts);
const sender = computed(() => accounts.value.find((a) => a.id === form.accountId) ?? null);
const totalSize = computed(() => files.value.reduce((sum, f) => sum + f.size, 0));
const dirty = computed(() => JSON.stringify(form) !== initial || files.value.length > 0);

onBeforeUnmount(() => {
  aiController?.abort();
  previewController?.abort();
  clearTimeout(previewTimer);
});

// Vorlagen und gestaltete Fassung
const templateId = ref('');
const showPreview = ref(false);
const previewHtml = ref('');
const previewError = ref<string | null>(null);
let previewController: AbortController | null = null;
let previewTimer: ReturnType<typeof setTimeout> | undefined;

/** Vorlage einsetzen; die Signatur (ab "-- ") bleibt erhalten. */
function applyTemplate(): void {
  const tpl = TEMPLATES.find((t) => t.id === templateId.value);
  if (!tpl) return;
  const sigAt = form.text.lastIndexOf('\n-- \n');
  const signature = sigAt >= 0 ? form.text.slice(sigAt) : '';
  form.text = `${tpl.body}${signature}`;
  if (!form.subject.trim()) form.subject = tpl.subject;
  form.styled = true;
  templateId.value = '';
}

async function loadPreview(): Promise<void> {
  previewController?.abort();
  const ctl = (previewController = new AbortController());
  try {
    const res = await api.preview(form.accountId, { body: form.text, quoted: form.quoted }, ctl.signal);
    if (!ctl.signal.aborted) {
      previewHtml.value = res.html;
      previewError.value = null;
    }
  } catch (err) {
    if (!ctl.signal.aborted) previewError.value = err instanceof ApiError ? err.message : 'Vorschau nicht verfügbar.';
  }
}

watch(
  () => [showPreview.value && form.styled, form.text, form.quoted, form.accountId] as const,
  ([active]) => {
    clearTimeout(previewTimer);
    if (active) previewTimer = setTimeout(() => void loadPreview(), 400);
  },
  { immediate: true },
);

function addFiles(event: Event): void {
  const input = event.target as HTMLInputElement;
  const picked = Array.from(input.files ?? []);
  input.value = '';
  const tooBig = picked.find((f) => f.size > MAX_FILE);
  if (tooBig) {
    error.value = `"${tooBig.name}" ist größer als 20 MB.`;
    return;
  }
  if (files.value.length + picked.length > 10) {
    error.value = 'Höchstens 10 Dateien pro E-Mail.';
    return;
  }
  if (totalSize.value + picked.reduce((s, f) => s + f.size, 0) > MAX_TOTAL) {
    error.value = 'Die Anhänge sind zusammen größer als 25 MB.';
    return;
  }
  error.value = null;
  files.value = [...files.value, ...picked];
}

function removeFile(index: number): void {
  files.value = files.value.filter((_, i) => i !== index);
}

function requestClose(): void {
  if (sending.value) return;
  if (dirty.value && !confirmClose.value) {
    confirmClose.value = true;
    return;
  }
  emit('close');
}

async function runAi(action: AiAction): Promise<void> {
  aiController?.abort();
  const ctl = (aiController = new AbortController());
  aiBusy.value = action;
  error.value = null;
  try {
    const res = await api.ai(
      {
        action,
        accountId: form.accountId,
        source: form.original,
        draft: form.text.trim() || undefined,
        instruction: aiInstruction.value.trim() || undefined,
        language: action === 'translate' ? aiLanguage.value : undefined,
      },
      ctl.signal,
    );
    if (ctl.signal.aborted) return;
    previousText.value = form.text;
    previousSubject.value = null;
    form.text = res.text;
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Anfrage an Claude fehlgeschlagen.';
  } finally {
    if (aiController === ctl) aiBusy.value = null;
  }
}

/** Neue Mail aus Stichworten: Claude liefert Betreff und Text, die Signatur bleibt erhalten. */
async function runCompose(): Promise<void> {
  if (!aiInstruction.value.trim()) {
    error.value = 'Bitte zuerst Stichworte in das Feld „Vorgabe“ schreiben.';
    return;
  }
  aiController?.abort();
  const ctl = (aiController = new AbortController());
  aiBusy.value = 'compose';
  error.value = null;
  const { body, block } = splitSignature(form.text, sender.value?.signature ?? '');
  try {
    const res = await api.ai(
      {
        action: 'compose',
        accountId: form.accountId,
        instruction: aiInstruction.value.trim(),
        draft: body || undefined,
        recipients: form.to.trim() || undefined,
      },
      ctl.signal,
    );
    if (ctl.signal.aborted) return;
    previousText.value = form.text;
    previousSubject.value = form.subject;
    form.text = `${res.text}${block}`;
    // Einen bereits eingetragenen Betreff ueberschreibt Claude nicht.
    if (res.subject && !form.subject.trim()) form.subject = res.subject;
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Anfrage an Claude fehlgeschlagen.';
  } finally {
    if (aiController === ctl) aiBusy.value = null;
  }
}

function cancelAi(): void {
  aiController?.abort();
  aiBusy.value = null;
}

function undoAi(): void {
  if (previousText.value !== null) {
    form.text = previousText.value;
    previousText.value = null;
    if (previousSubject.value !== null) form.subject = previousSubject.value;
    previousSubject.value = null;
  }
}

async function send(): Promise<void> {
  if (sending.value) return;
  error.value = null;
  const to = parseAddressList(form.to);
  const cc = parseAddressList(form.cc);
  const bcc = parseAddressList(form.bcc);
  const invalid = [...to.invalid, ...cc.invalid, ...bcc.invalid];
  if (invalid.length) {
    error.value = `Ungültige Adresse: ${invalid.join(', ')}`;
    return;
  }
  if (to.valid.length + cc.valid.length + bcc.valid.length === 0) {
    error.value = 'Bitte mindestens einen Empfänger angeben.';
    return;
  }
  const open = openPlaceholders(`${form.subject}\n${form.text}`);
  if (open.length) {
    error.value = `Bitte zuerst die Platzhalter ersetzen: ${open.map((p) => `{{${p}}}`).join(', ')}`;
    return;
  }
  if (!form.subject.trim() && !confirmNoSubject.value) {
    confirmNoSubject.value = true;
    error.value = 'Der Betreff ist leer. Zum Senden ohne Betreff erneut auf „Senden“ klicken.';
    return;
  }
  sending.value = true;
  try {
    const res = await api.send(
      form.accountId,
      {
        mode: form.mode,
        to: to.valid,
        cc: cc.valid,
        bcc: bcc.valid,
        subject: form.subject.trim(),
        text: finalText(form),
        original: form.original,
        forwardAttachments: form.mode === 'forward' && form.forwardAttachments,
        ...(form.styled ? { styled: { body: form.text, quoted: form.quoted } } : {}),
      },
      files.value,
    );
    emit('sent', res.warning);
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Senden fehlgeschlagen.';
  } finally {
    sending.value = false;
  }
}

const confirmNoSubject = ref(false);
const title = computed(() =>
  form.mode === 'reply' ? 'Antwort' : form.mode === 'forward' ? 'Weiterleitung' : 'Neue E-Mail',
);
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-stretch justify-center bg-black/70 p-0 sm:p-6"
    role="dialog"
    aria-modal="true"
    :aria-label="title"
  >
    <form
      class="card flex min-h-0 w-full max-w-[900px] flex-col overflow-hidden !rounded-none sm:!rounded-2xl"
      style="box-shadow: var(--menu-shadow)"
      @submit.prevent="send"
    >
      <div class="flex items-center gap-3 border-b border-border px-5 py-3">
        <h2 class="flex-1 text-[19px]">{{ title }}</h2>
        <button type="button" class="btn btn-ghost btn-icon" aria-label="Schließen" @click="requestClose">
          <X :size="19" />
        </button>
      </div>

      <div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
        <div class="grid grid-cols-[76px_1fr] items-center gap-x-3 gap-y-2">
          <label class="text-[13.5px] text-muted-foreground" for="c-from">Von</label>
          <select id="c-from" v-model="form.accountId" class="field" :disabled="form.mode !== 'new'">
            <option v-for="a in accounts" :key="a.id" :value="a.id">{{ a.label }} ({{ a.email }})</option>
          </select>

          <label class="text-[13.5px] text-muted-foreground" for="c-to">An</label>
          <div class="flex gap-2">
            <input
              id="c-to"
              v-model="form.to"
              class="field"
              type="text"
              autocomplete="off"
              placeholder="name@beispiel.ch, weitere@beispiel.ch"
            />
            <button v-if="!showCc" type="button" class="btn btn-sm self-center" @click="showCc = true">Kopie</button>
          </div>

          <template v-if="showCc">
            <label class="text-[13.5px] text-muted-foreground" for="c-cc">Kopie</label>
            <input id="c-cc" v-model="form.cc" class="field" type="text" autocomplete="off" />
            <label class="text-[13.5px] text-muted-foreground" for="c-bcc">Blindkopie</label>
            <input id="c-bcc" v-model="form.bcc" class="field" type="text" autocomplete="off" />
          </template>

          <label class="text-[13.5px] text-muted-foreground" for="c-subject">Betreff</label>
          <input id="c-subject" v-model="form.subject" class="field" type="text" maxlength="300" />
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <select
            v-model="templateId"
            class="field !h-9 !w-auto"
            aria-label="Vorlage einsetzen"
            @change="applyTemplate"
          >
            <option value="">Vorlage einsetzen …</option>
            <option v-for="t in TEMPLATES" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
          <label class="flex items-center gap-2 text-[14px]">
            <input v-model="form.styled" type="checkbox" class="accent-[hsl(var(--primary))]" />
            Gestaltet senden (Design des Kontos)
          </label>
          <button
            v-if="form.styled"
            type="button"
            class="btn btn-sm ml-auto"
            :aria-pressed="showPreview"
            @click="showPreview = !showPreview"
          >
            <component :is="showPreview ? EyeOff : Eye" :size="15" :stroke-width="1.8" />
            {{ showPreview ? 'Vorschau schließen' : 'Vorschau' }}
          </button>
        </div>
        <p v-if="form.styled" class="text-[12.5px] text-muted-foreground">
          Gestaltung im Text: <code># Titel</code>, <code>- Punkt</code>, <code>Bezeichnung: Wert</code> (Infobox),
          <code>[Knopftext](https://…)</code>. Empfänger ohne HTML bekommen die Textfassung.
        </p>
        <div v-if="form.styled && showPreview" class="h-[460px] overflow-hidden rounded-xl border border-border">
          <p v-if="previewError" class="notice notice-error m-3" role="alert">{{ previewError }}</p>
          <MailFrame v-else-if="previewHtml" :html="previewHtml" :allow-remote-images="false" />
        </div>

        <textarea
          v-model="form.text"
          class="field min-h-[220px]"
          rows="10"
          aria-label="Nachricht"
          placeholder="Ihre Nachricht"
        />

        <div v-if="auth.features.ai" class="rounded-xl border border-border bg-secondary p-3">
          <div class="mb-2 flex items-center gap-2 text-[13.5px] text-muted-foreground">
            <Sparkles :size="15" :stroke-width="1.8" class="text-link" /> Claude bearbeitet nur Ihren Text oben, nicht
            das Zitat.
          </div>
          <div class="flex flex-wrap items-center gap-2">
            <input
              v-model="aiInstruction"
              class="field !h-9 min-w-[200px] flex-1"
              type="text"
              :placeholder="
                form.mode === 'reply'
                  ? 'Vorgabe, z. B. kürzer und förmlicher'
                  : 'Stichworte, z. B. Offerte für 3 Fenster anfragen, Lieferung im Januar'
              "
              aria-label="Vorgabe für Claude"
              @keydown.enter.prevent
            />
            <button
              v-if="form.mode !== 'reply'"
              type="button"
              class="btn btn-sm btn-primary"
              :disabled="aiBusy !== null"
              @click="runCompose"
            >
              <PenLine :size="15" :stroke-width="1.8" /> Aus Stichworten schreiben
            </button>
            <button
              v-if="form.original && form.mode === 'reply'"
              type="button"
              class="btn btn-sm"
              :disabled="aiBusy !== null"
              @click="runAi('reply')"
            >
              <MessageSquareReply :size="15" :stroke-width="1.8" /> Antwort entwerfen
            </button>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="aiBusy !== null || !form.text.trim()"
              @click="runAi('rewrite')"
            >
              <Sparkles :size="15" :stroke-width="1.8" /> Überarbeiten
            </button>
            <select v-model="aiLanguage" class="field !h-9 !w-auto" aria-label="Zielsprache">
              <option>Englisch</option>
              <option>Deutsch</option>
              <option>Kroatisch</option>
              <option>Französisch</option>
              <option>Italienisch</option>
            </select>
            <button
              type="button"
              class="btn btn-sm"
              :disabled="aiBusy !== null || !form.text.trim()"
              @click="runAi('translate')"
            >
              <Languages :size="15" :stroke-width="1.8" /> Übersetzen
            </button>
          </div>
          <div v-if="aiBusy" class="mt-2 flex items-center gap-2 text-[13.5px]" aria-live="polite">
            <LoaderCircle :size="15" class="spin" /> Claude arbeitet
            <button type="button" class="btn btn-sm" @click="cancelAi"><Square :size="12" /> Abbrechen</button>
          </div>
          <button v-else-if="previousText !== null" type="button" class="btn btn-sm mt-2" @click="undoAi">
            Änderung von Claude zurücknehmen
          </button>
        </div>

        <details v-if="form.quoted" class="rounded-xl border border-border">
          <summary class="cursor-pointer px-4 py-2 text-[13.5px] text-muted-foreground">
            Zitierter Text (wird unten angehängt)
          </summary>
          <textarea
            v-model="form.quoted"
            class="field !rounded-t-none !border-0 !border-t"
            rows="8"
            aria-label="Zitierter Text"
          />
        </details>

        <label
          v-if="form.mode === 'forward' && form.originalAttachments.length"
          class="flex items-start gap-2 text-[14px]"
        >
          <input v-model="form.forwardAttachments" type="checkbox" class="mt-1 accent-[hsl(var(--primary))]" />
          <span>Anhänge der Ursprungsmail mitsenden: {{ form.originalAttachments.join(', ') }}</span>
        </label>

        <ul v-if="files.length" class="flex flex-wrap gap-2" aria-label="Eigene Anhänge">
          <li v-for="(f, i) in files" :key="`${f.name}-${i}`" class="chip !h-8">
            <Paperclip :size="13" :stroke-width="1.8" /> {{ f.name }} · {{ formatSize(f.size) }}
            <button type="button" :aria-label="`${f.name} entfernen`" @click="removeFile(i)"><X :size="14" /></button>
          </li>
        </ul>
      </div>

      <!-- Ausserhalb des Scrollbereichs: Meldungen muessen neben dem Senden-Knopf sichtbar sein. -->
      <div v-if="error || confirmClose" class="space-y-2 border-t border-border px-5 pt-3" data-test="compose-notices">
        <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
        <p v-if="confirmClose" class="notice" role="alert">
          Der Entwurf wird nicht gespeichert.
          <button type="button" class="btn btn-sm btn-danger ml-2" @click="emit('close')">Verwerfen</button>
          <button type="button" class="btn btn-sm ml-1" @click="confirmClose = false">Weiter schreiben</button>
        </p>
      </div>

      <div class="flex items-center gap-2 border-t border-border px-5 py-3">
        <label class="btn cursor-pointer">
          <Paperclip :size="16" :stroke-width="1.8" class="text-link" /> Datei anhängen
          <input type="file" multiple class="sr-only" @change="addFiles" />
        </label>
        <span class="min-w-0 flex-1 truncate text-[12.5px] text-muted-foreground">{{
          sender ? `Versand über ${sender.email}` : ''
        }}</span>
        <button type="submit" class="btn btn-primary" :disabled="sending || aiBusy !== null">
          <LoaderCircle v-if="sending" :size="17" class="spin" />
          <Send v-else :size="17" :stroke-width="1.8" />
          {{ sending ? 'Wird gesendet' : 'Senden' }}
        </button>
      </div>
    </form>
  </div>
</template>
