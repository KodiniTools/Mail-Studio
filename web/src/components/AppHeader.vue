<script setup lang="ts">
import { Hourglass, LogOut, Mail, Moon, PenLine, Receipt, Settings, Sun } from 'lucide-vue-next';
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useMailStore } from '@/stores/mail';
import { newDraft } from '@/utils';

const auth = useAuthStore();
const mail = useMailStore();
const router = useRouter();
const theme = ref(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');

function toggleTheme(): void {
  theme.value = theme.value === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme.value;
  try {
    localStorage.setItem('mail-studio-theme', theme.value);
  } catch {
    /* Speicher nicht verfuegbar: Auswahl gilt nur fuer diese Sitzung */
  }
}

function compose(): void {
  const account = mail.account;
  if (!account) return;
  mail.openCompose(newDraft({ accountId: account.id, ownEmail: account.email, signature: account.signature }));
  if (router.currentRoute.value.name !== 'mail') void router.push({ name: 'mail' });
}

async function logout(): Promise<void> {
  await auth.logout();
  await router.replace({ name: 'login' });
}
</script>

<template>
  <header class="flex h-[62px] shrink-0 items-center gap-3 border-b border-border bg-background/90 px-4 sm:px-6">
    <RouterLink :to="{ name: 'mail' }" class="flex items-center gap-3 no-underline">
      <span class="flex h-10 w-10 items-center justify-center rounded-[9px] bg-[#0f5aa8] text-white">
        <Mail :size="22" :stroke-width="1.8" />
      </span>
      <span class="hidden text-[21px] text-foreground sm:inline">Mail-Studio</span>
    </RouterLink>

    <div class="flex-1" />

    <button class="btn btn-primary" :disabled="!mail.account" @click="compose">
      <PenLine :size="17" :stroke-width="1.8" />
      <span class="hidden sm:inline">Neue E-Mail</span>
    </button>
    <RouterLink
      :to="{ name: 'followups' }"
      class="btn btn-ghost btn-icon"
      title="Nachfassen"
      aria-label="Gesendete Mails ohne Antwort"
    >
      <Hourglass :size="19" :stroke-width="1.8" class="text-link" />
    </RouterLink>
    <RouterLink
      :to="{ name: 'invoices' }"
      class="btn btn-ghost btn-icon"
      title="Zu zahlen"
      aria-label="Rechnungen zu zahlen"
    >
      <Receipt :size="19" :stroke-width="1.8" class="text-link" />
    </RouterLink>
    <RouterLink
      :to="{ name: 'accounts' }"
      class="btn btn-ghost btn-icon"
      title="Konten verwalten"
      aria-label="Konten verwalten"
    >
      <Settings :size="19" :stroke-width="1.8" class="text-link" />
    </RouterLink>
    <button
      class="btn btn-ghost btn-icon"
      :title="theme === 'dark' ? 'Helles Design' : 'Dunkles Design'"
      :aria-label="theme === 'dark' ? 'Helles Design' : 'Dunkles Design'"
      @click="toggleTheme"
    >
      <Sun v-if="theme === 'dark'" :size="19" :stroke-width="1.8" class="text-link" />
      <Moon v-else :size="19" :stroke-width="1.8" class="text-link" />
    </button>
    <button class="btn btn-ghost btn-icon" title="Abmelden" aria-label="Abmelden" @click="logout">
      <LogOut :size="19" :stroke-width="1.8" class="text-link" />
    </button>
  </header>
</template>
