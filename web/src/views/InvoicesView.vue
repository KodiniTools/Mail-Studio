<script setup lang="ts">
import {
  CalendarPlus,
  CircleCheck,
  Copy,
  LoaderCircle,
  Mail,
  Receipt,
  ShieldAlert,
  Trash2,
  TriangleAlert,
  Undo2,
} from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/api';
import { downloadIcs } from '@/ics';
import { useMailStore } from '@/stores/mail';
import type { Invoice } from '@/types';
import { dueState, formatAmount, formatIban, openTotals } from '@/utils';

const mail = useMailStore();
const router = useRouter();
const invoices = ref<Invoice[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);
const show = ref<'open' | 'paid'>('open');
const copied = ref<string | null>(null);
const confirmDelete = ref<string | null>(null);
let controller: AbortController | null = null;

/** Offene: zuerst ueberfaellige, dann nach Faelligkeit, ohne Datum zuletzt. Bezahlte: zuletzt bezahlt zuerst. */
const visible = computed(() =>
  invoices.value
    .filter((i) => i.status === show.value)
    .sort((a, b) =>
      show.value === 'paid'
        ? (b.paidAt ?? '').localeCompare(a.paidAt ?? '')
        : (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
    ),
);
const totals = computed(() => openTotals(invoices.value));
const openCount = computed(() => invoices.value.filter((i) => i.status === 'open').length);
const overdueCount = computed(
  () => invoices.value.filter((i) => i.status === 'open' && dueState(i.dueDate) === 'overdue').length,
);

async function load(): Promise<void> {
  controller?.abort();
  const ctl = (controller = new AbortController());
  loading.value = true;
  error.value = null;
  try {
    invoices.value = (await api.invoices(ctl.signal)).invoices;
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Laden fehlgeschlagen.';
  } finally {
    if (controller === ctl) loading.value = false;
  }
}

function replace(updated: Invoice): void {
  const idx = invoices.value.findIndex((i) => i.id === updated.id);
  if (idx >= 0) invoices.value[idx] = updated;
}

async function setStatus(inv: Invoice, status: Invoice['status']): Promise<void> {
  error.value = null;
  try {
    replace((await api.setInvoiceStatus(inv.id, status)).invoice);
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Speichern fehlgeschlagen.';
  }
}

async function remove(inv: Invoice): Promise<void> {
  if (confirmDelete.value !== inv.id) {
    confirmDelete.value = inv.id;
    return;
  }
  confirmDelete.value = null;
  error.value = null;
  try {
    await api.deleteInvoice(inv.id);
    invoices.value = invoices.value.filter((i) => i.id !== inv.id);
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Löschen fehlgeschlagen.';
  }
}

async function copy(value: string, key: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(value);
    copied.value = key;
    setTimeout(() => {
      if (copied.value === key) copied.value = null;
    }, 2000);
  } catch {
    error.value = 'Kopieren nicht möglich. Bitte Text markieren und manuell kopieren.';
  }
}

async function openMail(inv: Invoice): Promise<void> {
  await mail.loadAccounts();
  await router.push({ name: 'mail' });
  await mail.openFrom(inv.accountId, inv.folder, inv.uid);
}

/** Faelligkeit als ganztaegiger Kalendereintrag mit Erinnerung am Vortag. */
function addDueToCalendar(inv: Invoice): void {
  const who = inv.creditor || inv.sender.name || inv.sender.address;
  downloadIcs({
    kind: 'frist',
    title: `${who} zahlen (${formatAmount(inv.amount, inv.currency)})`,
    date: inv.dueDate,
    start: '',
    end: '',
    location: '',
    notes: [inv.iban && `IBAN ${formatIban(inv.iban)}`, inv.reference && `Referenz ${inv.reference}`, inv.subject]
      .filter(Boolean)
      .join('\n'),
  });
}

function dueLabel(inv: Invoice): string {
  if (!inv.dueDate) return 'ohne Fälligkeit';
  const [y, m, d] = inv.dueDate.split('-');
  const date = `${d}.${m}.${y}`;
  const state = dueState(inv.dueDate);
  if (inv.status === 'open' && state === 'overdue') return `überfällig seit ${date}`;
  return `fällig ${date}`;
}

onMounted(() => void load());
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto max-w-[900px] space-y-5 p-4 sm:p-6">
      <div class="flex flex-wrap items-center gap-3">
        <Receipt :size="22" :stroke-width="1.8" class="text-link" />
        <h1 class="flex-1 text-[24px]">Zu zahlen</h1>
        <div class="flex rounded-full border border-border p-0.5 text-[13.5px]" role="tablist">
          <button
            class="rounded-full px-3 py-1"
            :class="show === 'open' ? 'bg-secondary text-foreground' : 'text-muted-foreground'"
            role="tab"
            :aria-selected="show === 'open'"
            @click="show = 'open'"
          >
            Offen ({{ openCount }})
          </button>
          <button
            class="rounded-full px-3 py-1"
            :class="show === 'paid' ? 'bg-secondary text-foreground' : 'text-muted-foreground'"
            role="tab"
            :aria-selected="show === 'paid'"
            @click="show = 'paid'"
          >
            Bezahlt
          </button>
        </div>
      </div>

      <p v-if="show === 'open' && totals.length" class="text-[15px]">
        Offen: <strong>{{ totals.join(' · ') }}</strong>
        <span v-if="overdueCount" class="text-destructive"> · {{ overdueCount }} überfällig</span>
      </p>

      <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>

      <div v-if="loading" class="flex items-center gap-2 text-muted-foreground">
        <LoaderCircle :size="18" class="spin" /> Rechnungen werden geladen
      </div>

      <p v-else-if="visible.length === 0" class="text-muted-foreground">
        {{
          show === 'open'
            ? 'Keine offenen Rechnungen. In einer Mail unter „Claude“ → „Rechnung auslesen“ eine Rechnung übernehmen.'
            : 'Noch keine bezahlten Rechnungen.'
        }}
      </p>

      <ul v-else class="space-y-3">
        <li v-for="inv in visible" :key="inv.id" class="card space-y-3 p-4">
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="min-w-0 flex-1 truncate text-[16px] text-foreground">{{
              inv.creditor || inv.sender.name || inv.sender.address
            }}</span>
            <strong class="text-[17px]">{{ formatAmount(inv.amount, inv.currency) }}</strong>
          </div>
          <div class="flex flex-wrap gap-x-3 text-[13.5px] text-muted-foreground">
            <span
              :class="
                inv.status === 'open' && dueState(inv.dueDate) === 'overdue'
                  ? 'text-destructive'
                  : inv.status === 'open' && dueState(inv.dueDate) === 'soon'
                    ? 'text-foreground'
                    : ''
              "
              >{{ dueLabel(inv) }}</span
            >
            <span v-if="inv.invoiceNumber">Nr. {{ inv.invoiceNumber }}</span>
            <span class="truncate">{{ inv.subject }}</span>
          </div>

          <ul v-if="inv.warnings.length" class="space-y-1.5">
            <li
              v-for="w in inv.warnings"
              :key="w.text"
              class="notice flex items-start gap-2 text-[13px]"
              :class="w.level === 'danger' ? 'notice-error' : ''"
            >
              <ShieldAlert v-if="w.level === 'danger'" :size="15" class="mt-0.5 shrink-0" />
              <TriangleAlert v-else :size="15" class="mt-0.5 shrink-0" />
              <span>{{ w.text }}</span>
            </li>
          </ul>

          <div v-if="inv.iban || inv.reference" class="grid gap-2 text-[14px] sm:grid-cols-2">
            <button
              v-if="inv.iban"
              class="btn btn-sm justify-start font-mono"
              :title="'IBAN kopieren'"
              @click="copy(inv.iban, `${inv.id}-iban`)"
            >
              <Copy :size="14" /> {{ copied === `${inv.id}-iban` ? 'Kopiert' : formatIban(inv.iban) }}
            </button>
            <button
              v-if="inv.reference"
              class="btn btn-sm justify-start truncate font-mono"
              :title="'Referenz kopieren'"
              @click="copy(inv.reference, `${inv.id}-ref`)"
            >
              <Copy :size="14" /> {{ copied === `${inv.id}-ref` ? 'Kopiert' : inv.reference }}
            </button>
          </div>

          <div class="flex flex-wrap gap-2">
            <button v-if="inv.status === 'open'" class="btn btn-sm btn-primary" @click="setStatus(inv, 'paid')">
              <CircleCheck :size="15" :stroke-width="1.8" /> Bezahlt
            </button>
            <button v-else class="btn btn-sm" @click="setStatus(inv, 'open')">
              <Undo2 :size="15" :stroke-width="1.8" /> Wieder offen
            </button>
            <button v-if="inv.status === 'open' && inv.dueDate" class="btn btn-sm" @click="addDueToCalendar(inv)">
              <CalendarPlus :size="15" :stroke-width="1.8" /> In Kalender
            </button>
            <button class="btn btn-sm" @click="openMail(inv)">
              <Mail :size="15" :stroke-width="1.8" /> Mail öffnen
            </button>
            <button
              class="btn btn-sm btn-ghost btn-danger"
              @click="remove(inv)"
              @blur="confirmDelete = confirmDelete === inv.id ? null : confirmDelete"
            >
              <Trash2 :size="15" :stroke-width="1.8" /> {{ confirmDelete === inv.id ? 'Wirklich löschen?' : 'Löschen' }}
            </button>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
