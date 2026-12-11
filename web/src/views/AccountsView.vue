<script setup lang="ts">
import { ArrowLeft, CircleCheck, LoaderCircle, Pause, Play, Plus, Trash2 } from 'lucide-vue-next';
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useMailStore } from '@/stores/mail';
import DesignEditor from '@/components/DesignEditor.vue';
import DriveConnectCard from '@/components/DriveConnectCard.vue';
import type { Account, MailDesign, Provider } from '@/types';
import { defaultDesign } from '@/utils';

type Tab = 'gmail' | 'microsoft' | 'imap';

const mail = useMailStore();
const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const tab = ref<Tab>('gmail');
const busy = ref(false);
const error = ref<string | null>(null);
const success = ref<string | null>(null);

const form = reactive({
  label: '',
  email: '',
  fromName: '',
  user: '',
  password: '',
  imapHost: '',
  imapPort: 993,
  imapSecure: true,
  smtpHost: '',
  smtpPort: 465,
  smtpSecure: true,
});

const editing = ref<string | null>(null);
const edit = reactive({ label: '', fromName: '', signature: '', password: '' });
const editDesign = ref<MailDesign>(defaultDesign(''));
const rowBusy = ref<string | null>(null);
const rowMessage = ref<{ id: string; ok: boolean; text: string } | null>(null);
const confirmDelete = ref<string | null>(null);

const PROVIDER_NAMES: Record<Provider, string> = { gmail: 'Gmail', microsoft: 'Microsoft', imap: 'IMAP' };
const msLabel = ref('');
const callbackUrl = computed(() => new URL('api/oauth/microsoft/callback', document.baseURI).toString());

onMounted(async () => {
  await mail.loadAccounts();
  // Rueckmeldung nach der Microsoft-Anmeldung, danach die Adresse aufraeumen.
  const { ms, msg } = route.query;
  if (typeof ms === 'string') {
    const text = typeof msg === 'string' ? msg : '';
    if (ms === 'ok') success.value = `Microsoft-Konto ${text} wurde verbunden.`;
    else error.value = text || 'Microsoft-Anmeldung fehlgeschlagen.';
    tab.value = 'microsoft';
    void router.replace({ name: 'accounts' });
  }
});

function messageOf(err: unknown): string {
  return err instanceof ApiError ? err.message : 'Unerwarteter Fehler.';
}

function hostingerPreset(): void {
  form.imapHost = 'imap.hostinger.com';
  form.imapPort = 993;
  form.imapSecure = true;
  form.smtpHost = 'smtp.hostinger.com';
  form.smtpPort = 465;
  form.smtpSecure = true;
}

async function create(): Promise<void> {
  if (busy.value || tab.value === 'microsoft') return;
  busy.value = true;
  error.value = null;
  success.value = null;
  try {
    const label = form.label.trim() || form.email.trim();
    await api.createAccount(
      tab.value === 'gmail'
        ? {
            provider: 'gmail',
            label,
            email: form.email.trim(),
            fromName: form.fromName.trim(),
            signature: '',
            password: form.password,
          }
        : {
            provider: 'imap',
            label,
            email: form.email.trim(),
            fromName: form.fromName.trim(),
            signature: '',
            user: form.user.trim() || undefined,
            password: form.password,
            imap: { host: form.imapHost.trim(), port: Number(form.imapPort), secure: form.imapSecure },
            smtp: { host: form.smtpHost.trim(), port: Number(form.smtpPort), secure: form.smtpSecure },
          },
    );
    success.value = `${form.email.trim()} wurde verbunden.`;
    Object.assign(form, { label: '', email: '', fromName: '', user: '', password: '' });
    await mail.loadAccounts();
  } catch (err) {
    error.value = messageOf(err);
  } finally {
    busy.value = false;
  }
}

function connectMicrosoft(): void {
  window.location.assign(api.microsoftStartUrl(msLabel.value.trim()));
}

function startEdit(a: Account): void {
  editing.value = a.id;
  Object.assign(edit, { label: a.label, fromName: a.fromName, signature: a.signature, password: '' });
  editDesign.value = a.design ? { ...a.design } : defaultDesign(a.fromName || a.label);
  rowMessage.value = null;
}

async function saveEdit(a: Account): Promise<void> {
  rowBusy.value = a.id;
  rowMessage.value = null;
  try {
    await api.updateAccount(a.id, {
      label: edit.label.trim() || a.label,
      fromName: edit.fromName.trim(),
      signature: edit.signature,
      design: editDesign.value,
      ...(edit.password ? { password: edit.password } : {}),
    });
    editing.value = null;
    await mail.loadAccounts();
    rowMessage.value = { id: a.id, ok: true, text: 'Gespeichert.' };
  } catch (err) {
    rowMessage.value = { id: a.id, ok: false, text: messageOf(err) };
  } finally {
    rowBusy.value = null;
  }
}

/** Pausieren behaelt die Zugangsdaten; das Konto verschwindet nur aus dem Postfach. */
async function toggleEnabled(a: Account): Promise<void> {
  rowBusy.value = a.id;
  rowMessage.value = null;
  try {
    await api.updateAccount(a.id, { enabled: !a.enabled });
    await mail.loadAccounts();
    rowMessage.value = {
      id: a.id,
      ok: true,
      text: a.enabled
        ? 'Pausiert. Die Zugangsdaten bleiben gespeichert, das Konto erscheint nicht mehr im Postfach.'
        : 'Wieder aktiv. Das Konto erscheint im Postfach.',
    };
  } catch (err) {
    rowMessage.value = { id: a.id, ok: false, text: messageOf(err) };
  } finally {
    rowBusy.value = null;
  }
}

async function test(a: Account): Promise<void> {
  rowBusy.value = a.id;
  rowMessage.value = null;
  try {
    await api.testAccount(a.id);
    rowMessage.value = { id: a.id, ok: true, text: 'Empfang (IMAP) und Versand (SMTP) funktionieren.' };
  } catch (err) {
    rowMessage.value = { id: a.id, ok: false, text: messageOf(err) };
  } finally {
    rowBusy.value = null;
  }
}

async function remove(a: Account): Promise<void> {
  if (confirmDelete.value !== a.id) {
    confirmDelete.value = a.id;
    return;
  }
  confirmDelete.value = null;
  rowBusy.value = a.id;
  try {
    await api.deleteAccount(a.id);
    await mail.loadAccounts();
  } catch (err) {
    rowMessage.value = { id: a.id, ok: false, text: messageOf(err) };
  } finally {
    rowBusy.value = null;
  }
}
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto max-w-[860px] space-y-6 p-5 sm:p-8">
      <div class="flex items-center gap-3">
        <RouterLink :to="{ name: 'mail' }" class="btn btn-ghost btn-icon" aria-label="Zurück zum Postfach"
          ><ArrowLeft :size="19"
        /></RouterLink>
        <div>
          <p class="eyebrow">Einstellungen</p>
          <h1 class="text-[30px] leading-tight">Konten</h1>
        </div>
      </div>

      <p v-if="success" class="notice notice-success" role="status">{{ success }}</p>
      <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>

      <section class="card divide-y divide-border" aria-label="Verbundene Konten">
        <p v-if="mail.accounts.length === 0" class="p-5 text-muted-foreground">Noch kein Postfach verbunden.</p>
        <div v-for="a in mail.accounts" :key="a.id" class="p-5">
          <div class="flex flex-wrap items-center gap-3">
            <div class="min-w-[220px] flex-1" :class="a.enabled ? '' : 'opacity-60'">
              <p class="truncate text-[17px]">{{ a.label }}</p>
              <p class="truncate text-[13.5px] text-muted-foreground">{{ a.email }}</p>
            </div>
            <span v-if="!a.enabled" class="chip uppercase tracking-[0.2px]">Pausiert</span>
            <span class="chip uppercase tracking-[0.2px]">{{ PROVIDER_NAMES[a.provider] }}</span>
            <LoaderCircle v-if="rowBusy === a.id" :size="17" class="spin text-muted-foreground" />
            <button class="btn btn-sm" :disabled="rowBusy !== null" @click="toggleEnabled(a)">
              <Pause v-if="a.enabled" :size="14" :stroke-width="1.8" class="text-link" />
              <Play v-else :size="14" :stroke-width="1.8" class="text-link" />
              {{ a.enabled ? 'Pausieren' : 'Aktivieren' }}
            </button>
            <button class="btn btn-sm" :disabled="rowBusy !== null || !a.enabled" @click="test(a)">
              Verbindung testen
            </button>
            <button
              class="btn btn-sm"
              :disabled="rowBusy !== null"
              @click="editing === a.id ? (editing = null) : startEdit(a)"
            >
              {{ editing === a.id ? 'Schließen' : 'Bearbeiten' }}
            </button>
            <button
              class="btn btn-sm btn-danger"
              :disabled="rowBusy !== null"
              @click="remove(a)"
              @blur="confirmDelete = null"
            >
              <Trash2 :size="14" :stroke-width="1.8" />
              {{ confirmDelete === a.id ? 'Zugangsdaten endgültig löschen?' : 'Entfernen' }}
            </button>
          </div>
          <p
            v-if="rowMessage?.id === a.id"
            class="notice mt-3"
            :class="rowMessage.ok ? 'notice-success' : 'notice-error'"
            role="status"
          >
            {{ rowMessage.text }}
          </p>

          <form v-if="editing === a.id" class="mt-4 grid gap-3 sm:grid-cols-2" @submit.prevent="saveEdit(a)">
            <div>
              <label class="label" :for="`l-${a.id}`">Bezeichnung</label
              ><input :id="`l-${a.id}`" v-model="edit.label" class="field" maxlength="60" />
            </div>
            <div>
              <label class="label" :for="`n-${a.id}`">Absendername</label
              ><input :id="`n-${a.id}`" v-model="edit.fromName" class="field" maxlength="100" />
            </div>
            <div class="sm:col-span-2">
              <label class="label" :for="`s-${a.id}`">Signatur</label
              ><textarea :id="`s-${a.id}`" v-model="edit.signature" class="field" rows="3" maxlength="2000" />
            </div>
            <div class="sm:col-span-2">
              <DesignEditor v-model="editDesign" :account-id="a.id" :fallback-name="edit.fromName || a.label" />
            </div>
            <div v-if="a.provider !== 'microsoft'" class="sm:col-span-2">
              <label class="label" :for="`p-${a.id}`">Neues Passwort (leer lassen, um es zu behalten)</label>
              <input
                :id="`p-${a.id}`"
                v-model="edit.password"
                class="field"
                type="password"
                autocomplete="new-password"
              />
            </div>
            <div class="sm:col-span-2">
              <button class="btn btn-primary" type="submit" :disabled="rowBusy !== null">Speichern</button>
            </div>
          </form>
        </div>
      </section>

      <DriveConnectCard />

      <section class="card p-5" aria-label="Postfach verbinden">
        <h2 class="mb-4 flex items-center gap-2 text-[22px]">
          <Plus :size="20" :stroke-width="1.8" class="text-link" /> Postfach verbinden
        </h2>

        <div class="mb-5 grid grid-cols-3 gap-2" role="tablist">
          <button
            v-for="t in ['gmail', 'microsoft', 'imap'] as const"
            :key="t"
            role="tab"
            :aria-selected="tab === t"
            class="h-[46px] rounded-xl border text-[15px] transition-colors"
            :class="tab === t ? 'border-primary text-white' : 'border-border bg-background hover:border-accent/60'"
            :style="tab === t ? 'background-image: var(--cta-grad)' : ''"
            @click="((tab = t), (error = null))"
          >
            {{ t === 'gmail' ? 'Gmail' : t === 'microsoft' ? 'Outlook / Microsoft 365' : 'Eigenes Postfach' }}
          </button>
        </div>

        <div v-if="tab === 'microsoft'" class="space-y-4">
          <p class="text-muted-foreground">
            Microsoft erlaubt für IMAP und SMTP nur noch die Anmeldung über die Microsoft-Seite. Ein Passwort wird in
            dieser App nicht gespeichert.
          </p>
          <template v-if="auth.features.microsoft">
            <div class="max-w-[420px]">
              <label class="label" for="ms-label">Bezeichnung (optional)</label
              ><input id="ms-label" v-model="msLabel" class="field" maxlength="60" placeholder="z. B. Outlook privat" />
            </div>
            <button class="btn btn-primary" @click="connectMicrosoft">Mit Microsoft anmelden</button>
          </template>
          <div v-else class="notice space-y-1 text-[14px]">
            <p>Die Microsoft-Anmeldung ist auf dem Server noch nicht eingerichtet.</p>
            <p class="text-muted-foreground">
              Tragen Sie <code>MS_CLIENT_ID</code> und <code>MS_CLIENT_SECRET</code> in die <code>.env</code> ein
              (Anleitung im README). Weiterleitungsadresse für die App-Registrierung:
            </p>
            <p>
              <code class="break-all">{{ callbackUrl }}</code>
            </p>
          </div>
        </div>

        <form v-else class="grid gap-3 sm:grid-cols-2" @submit.prevent="create">
          <p v-if="tab === 'gmail'" class="text-muted-foreground sm:col-span-2">
            Gmail braucht ein App-Passwort (16 Zeichen), nicht Ihr normales Passwort. Voraussetzung ist die Bestätigung
            in zwei Schritten im Google-Konto. Erstellen unter myaccount.google.com/apppasswords.
          </p>
          <div>
            <label class="label" for="a-email">E-Mail-Adresse</label
            ><input id="a-email" v-model="form.email" class="field" type="email" required autocomplete="off" />
          </div>
          <div>
            <label class="label" for="a-label">Bezeichnung</label
            ><input id="a-label" v-model="form.label" class="field" maxlength="60" placeholder="z. B. KodiniTools" />
          </div>
          <div>
            <label class="label" for="a-name">Absendername</label
            ><input id="a-name" v-model="form.fromName" class="field" maxlength="100" />
          </div>
          <div>
            <label class="label" for="a-pass">{{ tab === 'gmail' ? 'App-Passwort' : 'Passwort' }}</label>
            <input
              id="a-pass"
              v-model="form.password"
              class="field"
              type="password"
              required
              autocomplete="new-password"
            />
          </div>

          <template v-if="tab === 'imap'">
            <div class="sm:col-span-2">
              <label class="label" for="a-user">Benutzername (falls abweichend von der E-Mail-Adresse)</label>
              <input id="a-user" v-model="form.user" class="field" autocomplete="off" />
            </div>
            <div class="flex items-center gap-3 sm:col-span-2">
              <p class="eyebrow flex-1">Server</p>
              <button type="button" class="btn btn-sm" @click="hostingerPreset">Hostinger-Werte einsetzen</button>
            </div>
            <div class="grid grid-cols-[1fr_96px] gap-2">
              <div>
                <label class="label" for="a-ih">IMAP-Server</label
                ><input id="a-ih" v-model="form.imapHost" class="field" required placeholder="imap.beispiel.ch" />
              </div>
              <div>
                <label class="label" for="a-ip">Port</label
                ><input
                  id="a-ip"
                  v-model.number="form.imapPort"
                  class="field"
                  type="number"
                  min="1"
                  max="65535"
                  required
                />
              </div>
              <label class="col-span-2 flex items-center gap-2 text-[13.5px] text-muted-foreground"
                ><input v-model="form.imapSecure" type="checkbox" class="accent-[hsl(var(--primary))]" /> TLS ab
                Verbindungsaufbau (Port 993). Aus = STARTTLS (143).</label
              >
            </div>
            <div class="grid grid-cols-[1fr_96px] gap-2">
              <div>
                <label class="label" for="a-sh">SMTP-Server</label
                ><input id="a-sh" v-model="form.smtpHost" class="field" required placeholder="smtp.beispiel.ch" />
              </div>
              <div>
                <label class="label" for="a-sp">Port</label
                ><input
                  id="a-sp"
                  v-model.number="form.smtpPort"
                  class="field"
                  type="number"
                  min="1"
                  max="65535"
                  required
                />
              </div>
              <label class="col-span-2 flex items-center gap-2 text-[13.5px] text-muted-foreground"
                ><input v-model="form.smtpSecure" type="checkbox" class="accent-[hsl(var(--primary))]" /> TLS ab
                Verbindungsaufbau (Port 465). Aus = STARTTLS (587).</label
              >
            </div>
          </template>

          <div class="flex items-center gap-3 sm:col-span-2">
            <button class="btn btn-primary" type="submit" :disabled="busy">
              <LoaderCircle v-if="busy" :size="17" class="spin" />
              <CircleCheck v-else :size="17" :stroke-width="1.8" />
              {{ busy ? 'Verbindung wird geprüft' : 'Prüfen und verbinden' }}
            </button>
            <span class="text-[13px] text-muted-foreground"
              >Das Passwort wird verschlüsselt auf Ihrem Server abgelegt.</span
            >
          </div>
        </form>
      </section>
    </div>
  </div>
</template>
