<script setup lang="ts">
import { Check, Hourglass, LoaderCircle, Mail, RefreshCw, Sparkles } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useMailStore } from '@/stores/mail';
import type { FollowupItem } from '@/types';
import { displayName, followupDraft, formatListDate } from '@/utils';

const mail = useMailStore();
const auth = useAuthStore();
const router = useRouter();

const accountId = ref<string | null>(null);
const days = ref(5);
const items = ref<FollowupItem[]>([]);
const sentFolder = ref<string | null>(null);
const loading = ref(false);
const loaded = ref(false);
const error = ref<string | null>(null);
/** messageId, fuer die gerade eine Erinnerung entworfen wird. */
const drafting = ref<string | null>(null);
let controller: AbortController | null = null;

const account = computed(() => mail.activeAccounts.find((a) => a.id === accountId.value) ?? null);

async function load(): Promise<void> {
  const id = accountId.value;
  if (!id) return;
  controller?.abort();
  const ctl = (controller = new AbortController());
  loading.value = true;
  error.value = null;
  try {
    const res = await api.followups(id, days.value, ctl.signal);
    if (ctl.signal.aborted) return;
    items.value = res.items;
    sentFolder.value = res.sentFolder;
    loaded.value = true;
  } catch (err) {
    if (!ctl.signal.aborted) error.value = err instanceof ApiError ? err.message : 'Laden fehlgeschlagen.';
  } finally {
    if (controller === ctl) loading.value = false;
  }
}

async function dismiss(item: FollowupItem): Promise<void> {
  if (!accountId.value) return;
  error.value = null;
  try {
    await api.dismissFollowup(accountId.value, item.messageId);
    items.value = items.value.filter((i) => i.messageId !== item.messageId);
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Speichern fehlgeschlagen.';
  }
}

/** Claude entwirft die Erinnerung; geprueft und gesendet wird sie im normalen Verfassen-Fenster. */
async function draftReminder(item: FollowupItem): Promise<void> {
  const acc = account.value;
  if (!acc || !sentFolder.value || drafting.value) return;
  drafting.value = item.messageId;
  error.value = null;
  try {
    const [detail, ai] = await Promise.all([
      api.message(acc.id, sentFolder.value, item.uid, false),
      auth.features.ai
        ? api.ai({ action: 'followup', accountId: acc.id, source: { folder: sentFolder.value, uid: item.uid } })
        : Promise.resolve(null),
    ]);
    const draft = followupDraft(
      detail.message,
      { accountId: acc.id, ownEmail: acc.email, signature: acc.signature },
      ai?.text ?? '',
    );
    await mail.selectAccount(acc.id);
    mail.openCompose(draft);
    await router.push({ name: 'mail' });
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Entwurf fehlgeschlagen.';
  } finally {
    drafting.value = null;
  }
}

async function openMail(item: FollowupItem): Promise<void> {
  if (!accountId.value || !sentFolder.value) return;
  await router.push({ name: 'mail' });
  await mail.openFrom(accountId.value, sentFolder.value, item.uid);
}

function recipients(item: FollowupItem): string {
  const list = [...item.to, ...item.cc].map(displayName);
  return list.length > 3 ? `${list.slice(0, 3).join(', ')} +${list.length - 3}` : list.join(', ');
}

watch([accountId, days], () => void load());

onMounted(async () => {
  await mail.loadAccounts();
  accountId.value = mail.accountId ?? mail.activeAccounts[0]?.id ?? null;
});
onBeforeUnmount(() => controller?.abort());
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto max-w-[900px] space-y-5 p-4 sm:p-6">
      <div class="flex flex-wrap items-center gap-3">
        <Hourglass :size="22" :stroke-width="1.8" class="text-link" />
        <h1 class="flex-1 text-[24px]">Nachfassen</h1>
        <select v-if="mail.activeAccounts.length > 1" v-model="accountId" class="field !h-9 !w-auto" aria-label="Konto">
          <option v-for="a in mail.activeAccounts" :key="a.id" :value="a.id">{{ a.label }}</option>
        </select>
        <select v-model.number="days" class="field !h-9 !w-auto" aria-label="Ohne Antwort seit">
          <option :value="3">seit 3 Tagen</option>
          <option :value="5">seit 5 Tagen</option>
          <option :value="7">seit 7 Tagen</option>
          <option :value="14">seit 14 Tagen</option>
        </select>
        <button class="btn btn-icon" title="Aktualisieren" aria-label="Aktualisieren" :disabled="loading" @click="load">
          <RefreshCw :size="17" :stroke-width="1.8" class="text-link" :class="{ spin: loading }" />
        </button>
      </div>

      <p class="text-[14px] text-muted-foreground">
        Gesendete Mails der letzten 60 Tage ohne Antwort. Als beantwortet gilt eine Mail, wenn eine Antwort im
        Posteingang auf sie verweist oder ein Empfänger danach mit gleichem Betreff geschrieben hat.
      </p>

      <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>
      <p v-if="!mail.activeAccounts.length && mail.accountsLoaded" class="text-muted-foreground">Kein aktives Konto.</p>

      <div v-if="loading && !loaded" class="flex items-center gap-2 text-muted-foreground">
        <LoaderCircle :size="18" class="spin" /> Gesendete Mails werden geprüft
      </div>
      <p v-else-if="loaded && !sentFolder" class="text-muted-foreground">
        Für dieses Konto wurde kein Ordner „Gesendet“ gefunden.
      </p>
      <p v-else-if="loaded && items.length === 0" class="text-muted-foreground">
        Alles beantwortet: keine offenen Mails seit {{ days }} Tagen.
      </p>

      <ul v-else-if="loaded" class="space-y-3">
        <li v-for="item in items" :key="item.messageId" class="card space-y-2 p-4">
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="min-w-0 flex-1 truncate text-[16px] text-foreground">{{
              item.subject || '(kein Betreff)'
            }}</span>
            <span class="text-[13.5px] text-muted-foreground"
              >{{ formatListDate(item.date) }} · seit {{ item.daysWaiting }} Tagen</span
            >
          </div>
          <p class="truncate text-[13.5px] text-muted-foreground">An {{ recipients(item) }}</p>
          <div class="flex flex-wrap gap-2">
            <button class="btn btn-sm btn-primary" :disabled="drafting !== null" @click="draftReminder(item)">
              <LoaderCircle v-if="drafting === item.messageId" :size="15" class="spin" />
              <Sparkles v-else :size="15" :stroke-width="1.8" />
              {{ auth.features.ai ? 'Erinnerung entwerfen' : 'Erinnerung schreiben' }}
            </button>
            <button class="btn btn-sm" @click="openMail(item)">
              <Mail :size="15" :stroke-width="1.8" /> Mail öffnen
            </button>
            <button class="btn btn-sm btn-ghost" title="Nicht mehr anzeigen" @click="dismiss(item)">
              <Check :size="15" :stroke-width="1.8" /> Erledigt
            </button>
          </div>
        </li>
      </ul>
    </div>
  </div>
</template>
