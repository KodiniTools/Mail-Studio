<script setup lang="ts">
import { ImageUp, LoaderCircle, RotateCcw, X } from 'lucide-vue-next';
import { onBeforeUnmount, ref, watch } from 'vue';
import { api, ApiError } from '@/api';
import { DESIGN_SAMPLE } from '@/templates';
import type { MailDesign } from '@/types';
import { defaultDesign } from '@/utils';
import MailFrame from './MailFrame.vue';

/** Bearbeitet das Mail-Design eines Kontos und zeigt eine Live-Vorschau (noch ungespeichert). */
const props = defineProps<{ accountId: string; fallbackName: string }>();
const design = defineModel<MailDesign>({ required: true });

const MAX_LOGO_BYTES = 150 * 1024;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/gif'];
const COLORS: { key: keyof MailDesign; label: string }[] = [
  { key: 'headerBg', label: 'Kopfzeile Hintergrund' },
  { key: 'headerText', label: 'Kopfzeile Schrift' },
  { key: 'accent', label: 'Titel und Knöpfe' },
  { key: 'text', label: 'Text' },
  { key: 'background', label: 'Hintergrund außen' },
];

const previewHtml = ref('');
const loading = ref(false);
const error = ref<string | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let controller: AbortController | null = null;

async function refresh(): Promise<void> {
  controller?.abort();
  const ctl = (controller = new AbortController());
  loading.value = true;
  try {
    const res = await api.preview(props.accountId, { body: DESIGN_SAMPLE, design: design.value }, ctl.signal);
    if (!ctl.signal.aborted) {
      previewHtml.value = res.html;
      error.value = null;
    }
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Vorschau nicht verfügbar.';
  } finally {
    if (controller === ctl) loading.value = false;
  }
}

watch(
  design,
  () => {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), 350);
  },
  { deep: true, immediate: true },
);

onBeforeUnmount(() => {
  clearTimeout(timer);
  controller?.abort();
});

function pickLogo(event: Event): void {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!LOGO_TYPES.includes(file.type)) {
    error.value = 'Bitte ein PNG-, JPEG- oder GIF-Bild wählen.';
    return;
  }
  if (file.size > MAX_LOGO_BYTES) {
    error.value = 'Das Logo ist größer als 150 KB. Bitte eine kleinere Datei wählen.';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') design.value = { ...design.value, logo: reader.result };
  };
  reader.onerror = () => (error.value = 'Das Bild konnte nicht gelesen werden.');
  reader.readAsDataURL(file);
}

function setColor(key: keyof MailDesign, value: string): void {
  design.value = { ...design.value, [key]: value };
}

function reset(): void {
  design.value = { ...defaultDesign(props.fallbackName), logo: design.value.logo, brandName: design.value.brandName };
}
</script>

<template>
  <fieldset class="grid gap-4 rounded-xl border border-border p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
    <legend class="px-1 text-[15px]">Mail-Design für gestaltete Mails</legend>
    <div class="space-y-3">
      <div>
        <label class="label" :for="`bn-${accountId}`">Name in der Kopfzeile</label>
        <input
          :id="`bn-${accountId}`"
          v-model="design.brandName"
          class="field"
          maxlength="60"
          placeholder="z. B. Firmenname, leer = kein Name"
        />
      </div>
      <div>
        <span class="label">Logo (PNG, JPEG oder GIF, höchstens 150 KB)</span>
        <div class="flex flex-wrap items-center gap-2">
          <img
            v-if="design.logo"
            :src="design.logo"
            alt="Aktuelles Logo"
            class="h-10 max-w-[160px] rounded border border-border bg-white object-contain p-1"
          />
          <label class="btn btn-sm cursor-pointer">
            <ImageUp :size="15" :stroke-width="1.8" class="text-link" /> {{ design.logo ? 'Ersetzen' : 'Logo wählen' }}
            <input type="file" accept="image/png,image/jpeg,image/gif" class="sr-only" @change="pickLogo" />
          </label>
          <button v-if="design.logo" type="button" class="btn btn-sm" @click="design = { ...design, logo: '' }">
            <X :size="14" /> Entfernen
          </button>
        </div>
      </div>
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label v-for="c in COLORS" :key="c.key" class="flex items-center gap-2 text-[14px]">
          <input
            type="color"
            class="h-9 w-11 cursor-pointer rounded border border-border bg-transparent p-0.5"
            :value="design[c.key]"
            :aria-label="c.label"
            @input="setColor(c.key, ($event.target as HTMLInputElement).value)"
          />
          <span class="min-w-0">{{ c.label }}</span>
        </label>
      </div>
      <button type="button" class="btn btn-sm" @click="reset">
        <RotateCcw :size="14" :stroke-width="1.8" /> Standardfarben
      </button>
      <p class="text-[13px] text-muted-foreground">
        Das Logo wird als Bild in die Mail eingebettet und erscheint auch dann, wenn der Empfänger externe Bilder
        sperrt.
      </p>
      <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    </div>
    <div>
      <div class="mb-1 flex items-center gap-2 text-[13px] text-muted-foreground">
        Vorschau mit Beispieltext <LoaderCircle v-if="loading" :size="13" class="spin" />
      </div>
      <div class="h-[440px] overflow-hidden rounded-lg border border-border">
        <MailFrame v-if="previewHtml" :html="previewHtml" :allow-remote-images="false" />
      </div>
    </div>
  </fieldset>
</template>
