<script setup lang="ts">
import { Inbox, LoaderCircle, X } from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import ComposeDialog from '@/components/ComposeDialog.vue';
import MessageList from '@/components/MessageList.vue';
import MessageReader from '@/components/MessageReader.vue';
import { useMailStore } from '@/stores/mail';
import { folderLabel } from '@/utils';

const mail = useMailStore();
const notice = ref<string | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | undefined;

onMounted(async () => {
  await mail.loadAccounts();
  if (mail.accountId && mail.folders.length === 0) {
    await Promise.all([mail.loadFolders(), mail.loadMessages()]);
  }
});

function onSent(warning: string | null): void {
  mail.closeCompose();
  notice.value = warning ?? 'E-Mail wurde gesendet.';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => (notice.value = null), warning ? 12_000 : 4000);
  void mail.refresh();
}
</script>

<template>
  <div v-if="!mail.accountsLoaded" class="flex h-full items-center justify-center gap-2 text-muted-foreground">
    <LoaderCircle :size="18" class="spin" /> Konten werden geladen
  </div>

  <div
    v-else-if="mail.accounts.length > 0 && mail.activeAccounts.length === 0"
    class="flex h-full items-center justify-center p-6"
  >
    <div class="card max-w-[460px] p-8 text-center">
      <Inbox :size="34" :stroke-width="1.8" class="mx-auto mb-3 text-link" />
      <h1 class="mb-2 text-[24px]">Alle Postfächer sind pausiert</h1>
      <p class="mb-6 text-muted-foreground">
        Die Zugangsdaten sind gespeichert. Aktivieren Sie ein Konto, um es wieder im Postfach zu sehen.
      </p>
      <RouterLink :to="{ name: 'accounts' }" class="btn btn-primary btn-lg no-underline">Zu den Konten</RouterLink>
    </div>
  </div>

  <div v-else-if="mail.accounts.length === 0" class="flex h-full items-center justify-center p-6">
    <div class="card max-w-[460px] p-8 text-center">
      <Inbox :size="34" :stroke-width="1.8" class="mx-auto mb-3 text-link" />
      <h1 class="mb-2 text-[24px]">Noch kein Postfach verbunden</h1>
      <p class="mb-6 text-muted-foreground">
        Verbinden Sie Gmail, Outlook oder ein eigenes Postfach. Die E-Mails bleiben beim Anbieter und werden nur zum
        Anzeigen abgerufen.
      </p>
      <RouterLink :to="{ name: 'accounts' }" class="btn btn-primary btn-lg no-underline">Postfach verbinden</RouterLink>
    </div>
  </div>

  <div v-else class="flex h-full min-h-0 flex-col">
    <div v-if="mail.error" class="notice notice-error m-3 mb-0 flex items-center gap-2" role="alert">
      <span class="flex-1">{{ mail.error }}</span>
      <button class="btn btn-sm" @click="mail.refresh()">Erneut versuchen</button>
      <button class="btn btn-ghost btn-icon !h-8 !w-8" aria-label="Meldung schließen" @click="mail.clearError()">
        <X :size="16" />
      </button>
    </div>
    <p v-if="notice" class="notice notice-success m-3 mb-0" role="status">{{ notice }}</p>

    <div class="flex min-h-0 flex-1">
      <nav class="hidden w-[250px] shrink-0 flex-col border-r border-border lg:flex" aria-label="Konten und Ordner">
        <div class="space-y-1 border-b border-border p-3">
          <p class="eyebrow px-2 pb-1">Konten</p>
          <button
            v-for="a in mail.activeAccounts"
            :key="a.id"
            class="block w-full rounded-xl px-3 py-2 text-left transition-colors hover:bg-secondary"
            :class="a.id === mail.accountId ? 'bg-muted' : ''"
            :aria-current="a.id === mail.accountId ? 'true' : undefined"
            @click="mail.selectAccount(a.id)"
          >
            <span class="block truncate text-[15px]">{{ a.label }}</span>
            <span class="block truncate text-[12.5px] text-muted-foreground">{{ a.email }}</span>
          </button>
        </div>
        <div class="min-h-0 flex-1 overflow-y-auto p-3">
          <p class="eyebrow px-2 pb-1">Ordner</p>
          <div
            v-if="mail.foldersLoading && mail.folders.length === 0"
            class="flex items-center gap-2 px-2 py-2 text-[13.5px] text-muted-foreground"
          >
            <LoaderCircle :size="15" class="spin" /> wird geladen
          </div>
          <button
            v-for="f in mail.folders"
            :key="f.path"
            class="flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-left text-[15px] transition-colors hover:bg-secondary disabled:opacity-50"
            :class="f.path === mail.folder ? 'bg-muted' : ''"
            :disabled="!f.selectable"
            :aria-current="f.path === mail.folder ? 'true' : undefined"
            :title="f.path"
            @click="mail.selectFolder(f.path)"
          >
            <span class="min-w-0 flex-1 truncate">{{ folderLabel(f) }}</span>
            <span v-if="f.unseen" class="chip !h-5 !px-2">{{ f.unseen }}</span>
          </button>
        </div>
      </nav>

      <div
        class="w-full shrink-0 border-r border-border md:w-[360px] xl:w-[400px]"
        :class="mail.selectedUid !== null ? 'hidden md:block' : ''"
      >
        <MessageList />
      </div>
      <div class="min-w-0 flex-1" :class="mail.selectedUid === null ? 'hidden md:block' : ''">
        <MessageReader />
      </div>
    </div>

    <ComposeDialog
      v-if="mail.compose"
      :key="JSON.stringify(mail.compose.original ?? null) + mail.compose.mode"
      :draft="mail.compose"
      @close="mail.closeCompose()"
      @sent="onSent"
    />
  </div>
</template>
