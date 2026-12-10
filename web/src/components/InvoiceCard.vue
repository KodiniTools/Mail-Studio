<script setup lang="ts">
import { Check, LoaderCircle, ShieldAlert, Square, TriangleAlert } from 'lucide-vue-next';
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { RouterLink } from 'vue-router';
import { api, ApiError } from '@/api';
import type { InvoiceExtractResponse, MessageDetail } from '@/types';
import { formatIban } from '@/utils';

const props = defineProps<{ accountId: string; message: MessageDetail }>();

const busy = ref(true);
const saving = ref(false);
const error = ref<string | null>(null);
const result = ref<InvoiceExtractResponse | null>(null);
const savedNow = ref(false);
const form = reactive({
  creditor: '',
  amount: '',
  currency: 'CHF',
  iban: '',
  reference: '',
  dueDate: '',
  invoiceNumber: '',
});
let controller: AbortController | null = null;

async function extract(): Promise<void> {
  controller?.abort();
  const ctl = (controller = new AbortController());
  busy.value = true;
  error.value = null;
  savedNow.value = false;
  try {
    const res = await api.extractInvoice(props.accountId, props.message.folder, props.message.uid, ctl.signal);
    if (ctl.signal.aborted) return;
    result.value = res;
    const inv = res.invoice;
    form.creditor = inv.creditor;
    form.amount = inv.amount === null ? '' : inv.amount.toFixed(2);
    form.currency = inv.currency;
    form.iban = inv.iban ? formatIban(inv.iban) : '';
    form.reference = inv.reference;
    form.dueDate = inv.dueDate;
    form.invoiceNumber = inv.invoiceNumber;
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

async function save(): Promise<void> {
  if (!result.value || saving.value) return;
  const amountText = form.amount
    .trim()
    .replace(/['’\s]/g, '')
    .replace(',', '.');
  const amount = amountText === '' ? null : Number(amountText);
  if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
    error.value = 'Betrag bitte als Zahl angeben, z. B. 120.50.';
    return;
  }
  saving.value = true;
  error.value = null;
  try {
    await api.saveInvoice({
      accountId: props.accountId,
      folder: props.message.folder,
      uid: props.message.uid,
      sender: result.value.sender,
      subject: result.value.subject,
      creditor: form.creditor.trim(),
      amount,
      currency: form.currency.trim().toUpperCase(),
      iban: form.iban,
      reference: form.reference.trim(),
      dueDate: form.dueDate,
      invoiceNumber: form.invoiceNumber.trim(),
      warnings: result.value.warnings,
    });
    savedNow.value = true;
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Speichern fehlgeschlagen.';
  } finally {
    saving.value = false;
  }
}

onMounted(() => void extract());
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <section class="space-y-3 rounded-xl border border-border bg-background p-4" aria-label="Rechnung">
    <div v-if="busy" class="flex items-center gap-2 text-[14px]" aria-live="polite">
      <LoaderCircle :size="16" class="spin" />
      <span class="flex-1">Claude liest Mail und Anhänge</span>
      <button class="btn btn-sm" @click="cancel"><Square :size="12" /> Abbrechen</button>
    </div>
    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
    <button v-if="!busy && !result && error" class="btn btn-sm" @click="extract">Erneut versuchen</button>

    <template v-if="result && !busy">
      <p v-if="!result.invoice.isInvoice" class="text-[14px] text-muted-foreground">
        Claude hat hier keine Rechnung erkannt. Die Felder können trotzdem ausgefüllt und gespeichert werden.
      </p>

      <ul v-if="result.warnings.length" class="space-y-2">
        <li
          v-for="w in result.warnings"
          :key="w.text"
          class="notice flex items-start gap-2 text-[13.5px]"
          :class="w.level === 'danger' ? 'notice-error' : ''"
        >
          <ShieldAlert v-if="w.level === 'danger'" :size="16" class="mt-0.5 shrink-0" />
          <TriangleAlert v-else :size="16" class="mt-0.5 shrink-0" />
          <span>{{ w.text }}</span>
        </li>
      </ul>

      <div class="grid grid-cols-2 gap-3 text-[14px]">
        <div class="col-span-2">
          <label class="label" for="inv-creditor">Empfänger der Zahlung</label>
          <input id="inv-creditor" v-model="form.creditor" class="field" type="text" />
        </div>
        <div>
          <label class="label" for="inv-amount">Betrag</label>
          <input id="inv-amount" v-model="form.amount" class="field" type="text" inputmode="decimal" />
        </div>
        <div>
          <label class="label" for="inv-currency">Währung</label>
          <input id="inv-currency" v-model="form.currency" class="field" type="text" maxlength="3" />
        </div>
        <div class="col-span-2">
          <label class="label" for="inv-iban">IBAN</label>
          <input id="inv-iban" v-model="form.iban" class="field font-mono" type="text" spellcheck="false" />
        </div>
        <div class="col-span-2">
          <label class="label" for="inv-ref">Referenz / Verwendungszweck</label>
          <input id="inv-ref" v-model="form.reference" class="field font-mono" type="text" spellcheck="false" />
        </div>
        <div>
          <label class="label" for="inv-due">Fällig am</label>
          <input id="inv-due" v-model="form.dueDate" class="field" type="date" />
        </div>
        <div>
          <label class="label" for="inv-no">Rechnungsnummer</label>
          <input id="inv-no" v-model="form.invoiceNumber" class="field" type="text" />
        </div>
      </div>

      <p v-if="result.usedAttachments.length" class="text-[12.5px] text-muted-foreground">
        Ausgewertet: {{ result.usedAttachments.join(', ') }}
      </p>
      <p class="text-[12.5px] text-muted-foreground">
        Bitte vor dem Bezahlen mit der Rechnung vergleichen. Claude kann sich verlesen.
      </p>

      <div class="flex flex-wrap items-center gap-2">
        <button class="btn btn-sm btn-primary" :disabled="saving" @click="save">
          <LoaderCircle v-if="saving" :size="15" class="spin" />
          <Check v-else :size="15" :stroke-width="1.8" />
          {{ result.savedId ? 'In „Zu zahlen“ aktualisieren' : 'In „Zu zahlen“ übernehmen' }}
        </button>
        <RouterLink v-if="savedNow" :to="{ name: 'invoices' }" class="text-[13.5px]">Gespeichert: zur Liste</RouterLink>
      </div>
    </template>
  </section>
</template>
