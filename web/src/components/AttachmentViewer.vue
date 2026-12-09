<script setup lang="ts">
import { Download, LoaderCircle, X } from 'lucide-vue-next';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { api, ApiError } from '@/api';
import type { AttachmentInfo } from '@/types';
import { formatSize, previewKind } from '@/utils';

const props = defineProps<{ accountId: string; folder: string; uid: number; attachment: AttachmentInfo }>();
const emit = defineEmits<{ close: [] }>();

const MAX_TEXT_PREVIEW = 1024 * 1024;
const kind = previewKind(props.attachment.contentType);
const loading = ref(true);
const error = ref<string | null>(null);
const objectUrl = ref<string | null>(null);
const text = ref<string | null>(null);
const controller = new AbortController();
let blob: Blob | null = null;

onMounted(async () => {
  window.addEventListener('keydown', onKey);
  try {
    const raw = await api.attachment(
      props.accountId,
      props.folder,
      props.uid,
      props.attachment.index,
      controller.signal,
    );
    // Der Server liefert bewusst ohne Typ aus. Den Typ setzen wir nur fuer gepruefte, harmlose Formate.
    const type =
      kind === 'pdf'
        ? 'application/pdf'
        : kind === 'image'
          ? props.attachment.contentType.split(';')[0]!.trim()
          : 'application/octet-stream';
    blob = new Blob([raw], { type });
    if (kind === 'text') {
      text.value =
        raw.size > MAX_TEXT_PREVIEW
          ? `${await raw.slice(0, MAX_TEXT_PREVIEW).text()}\n\n[... gekürzt, bitte herunterladen ...]`
          : await raw.text();
    } else if (kind === 'pdf' || kind === 'image') {
      objectUrl.value = URL.createObjectURL(blob);
    }
  } catch (err) {
    if (!controller.signal.aborted)
      error.value = err instanceof ApiError ? err.message : 'Anhang konnte nicht geladen werden.';
  } finally {
    loading.value = false;
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  controller.abort();
  if (objectUrl.value) URL.revokeObjectURL(objectUrl.value);
});

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') emit('close');
}

function download(): void {
  if (!blob) return;
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = props.attachment.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex flex-col bg-black/70 p-3 sm:p-6"
    role="dialog"
    aria-modal="true"
    :aria-label="`Anhang ${attachment.filename}`"
    @click.self="emit('close')"
  >
    <div
      class="card mx-auto flex min-h-0 w-full max-w-[1100px] flex-1 flex-col overflow-hidden"
      style="box-shadow: var(--menu-shadow)"
    >
      <div class="flex items-center gap-3 border-b border-border px-4 py-3">
        <div class="min-w-0 flex-1">
          <p class="truncate text-[17px]">{{ attachment.filename }}</p>
          <p class="text-[12.5px] text-muted-foreground">
            {{ attachment.contentType }} · {{ formatSize(attachment.size) }}
          </p>
        </div>
        <button class="btn btn-sm" :disabled="loading || !!error" @click="download">
          <Download :size="15" :stroke-width="1.8" /> Herunterladen
        </button>
        <button class="btn btn-ghost btn-icon" aria-label="Schließen" @click="emit('close')"><X :size="19" /></button>
      </div>
      <div class="min-h-0 flex-1 overflow-auto bg-secondary">
        <div v-if="loading" class="flex h-full items-center justify-center gap-2 text-muted-foreground">
          <LoaderCircle :size="18" class="spin" /> Anhang wird geladen
        </div>
        <p v-else-if="error" class="notice notice-error m-6" role="alert">{{ error }}</p>
        <iframe
          v-else-if="kind === 'pdf' && objectUrl"
          :src="objectUrl"
          class="h-full w-full border-0 bg-white"
          :title="attachment.filename"
        />
        <div v-else-if="kind === 'image' && objectUrl" class="flex min-h-full items-center justify-center p-4">
          <img :src="objectUrl" :alt="attachment.filename" class="max-h-full max-w-full" />
        </div>
        <pre
          v-else-if="kind === 'text'"
          class="m-0 whitespace-pre-wrap break-words p-5 font-mono text-[13.5px] text-foreground"
          >{{ text }}</pre>
        <div
          v-else
          class="flex h-full flex-col items-center justify-center gap-4 p-8 text-center text-muted-foreground"
        >
          <p>
            Für diesen Dateityp gibt es keine Vorschau in der App.<br />Laden Sie die Datei herunter, um sie zu öffnen.
          </p>
          <button class="btn btn-primary" @click="download">
            <Download :size="17" :stroke-width="1.8" /> Herunterladen
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
