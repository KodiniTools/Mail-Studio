<script setup lang="ts">
import {
  ArrowLeft,
  Forward,
  HardDrive,
  ImageOff,
  LoaderCircle,
  MailOpen,
  Paperclip,
  Reply,
  ReplyAll,
  Sparkles,
  Trash2,
} from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { useMailStore } from '@/stores/mail';
import type { AttachmentInfo } from '@/types';
import { formatAddress, formatFullDate, formatSize, forwardDraft, replyDraft } from '@/utils';
import AiPanel from './AiPanel.vue';
import AttachmentViewer from './AttachmentViewer.vue';
import DriveSaveDialog from './DriveSaveDialog.vue';
import MailFrame from './MailFrame.vue';

const mail = useMailStore();
const auth = useAuthStore();

const aiOpen = ref(false);
const viewing = ref<AttachmentInfo | null>(null);
const driveOpen = ref(false);
const confirmTrash = ref(false);

const msg = computed(() => mail.message);
const files = computed(() => msg.value?.attachments.filter((a) => !a.inline) ?? []);

watch(
  () => mail.selectedUid,
  () => {
    viewing.value = null;
    driveOpen.value = false;
    confirmTrash.value = false;
  },
);

function context() {
  const account = mail.account;
  return account ? { accountId: account.id, ownEmail: account.email, signature: account.signature } : null;
}

function reply(all: boolean, body = ''): void {
  const ctx = context();
  if (ctx && msg.value) mail.openCompose(replyDraft(msg.value, ctx, all, body));
}

function forward(): void {
  const ctx = context();
  if (ctx && msg.value) mail.openCompose(forwardDraft(msg.value, ctx));
}

async function trash(): Promise<void> {
  if (!confirmTrash.value) {
    confirmTrash.value = true;
    return;
  }
  confirmTrash.value = false;
  await mail.trashCurrent();
}
</script>

<template>
  <section class="flex h-full min-h-0">
    <div class="flex min-w-0 flex-1 flex-col">
      <div
        v-if="!msg && mail.messageLoading"
        class="flex flex-1 items-center justify-center gap-2 text-muted-foreground"
      >
        <LoaderCircle :size="18" class="spin" /> Nachricht wird geladen
      </div>
      <div v-else-if="!msg" class="flex flex-1 items-center justify-center p-8 text-center text-muted-foreground">
        Wählen Sie links eine Nachricht aus.
      </div>

      <template v-else>
        <div class="border-b border-border p-4">
          <div class="flex items-start gap-2">
            <button class="btn btn-ghost btn-icon md:hidden" aria-label="Zurück zur Liste" @click="mail.closeMessage()">
              <ArrowLeft :size="19" />
            </button>
            <h1 class="min-w-0 flex-1 break-words text-[22px] leading-tight">{{ msg.subject }}</h1>
            <LoaderCircle v-if="mail.messageLoading" :size="17" class="spin mt-1.5 text-muted-foreground" />
          </div>
          <dl class="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[13.5px]">
            <dt class="text-muted-foreground">Von</dt>
            <dd class="break-words">{{ formatAddress(msg.from) }}</dd>
            <dt class="text-muted-foreground">An</dt>
            <dd class="break-words">{{ msg.to.map(formatAddress).join(', ') || '(keine Angabe)' }}</dd>
            <template v-if="msg.cc.length">
              <dt class="text-muted-foreground">Kopie</dt>
              <dd class="break-words">{{ msg.cc.map(formatAddress).join(', ') }}</dd>
            </template>
            <dt class="text-muted-foreground">Datum</dt>
            <dd>{{ formatFullDate(msg.date) }}</dd>
          </dl>

          <div class="mt-3 flex flex-wrap gap-2">
            <button class="btn btn-sm btn-primary" @click="reply(false)">
              <Reply :size="15" :stroke-width="1.8" /> Antworten
            </button>
            <button class="btn btn-sm" @click="reply(true)">
              <ReplyAll :size="15" :stroke-width="1.8" /> Allen antworten
            </button>
            <button class="btn btn-sm" @click="forward"><Forward :size="15" :stroke-width="1.8" /> Weiterleiten</button>
            <button
              class="btn btn-sm"
              :disabled="!auth.features.ai"
              :title="auth.features.ai ? '' : 'ANTHROPIC_API_KEY ist auf dem Server nicht gesetzt'"
              :aria-pressed="aiOpen"
              @click="aiOpen = !aiOpen"
            >
              <Sparkles :size="15" :stroke-width="1.8" class="text-link" /> Claude
            </button>
            <span class="flex-1" />
            <button class="btn btn-sm btn-ghost" @click="mail.markUnread()">
              <MailOpen :size="15" :stroke-width="1.8" /> Ungelesen
            </button>
            <button class="btn btn-sm btn-ghost btn-danger" @click="trash" @blur="confirmTrash = false">
              <Trash2 :size="15" :stroke-width="1.8" /> {{ confirmTrash ? 'Wirklich löschen?' : 'Papierkorb' }}
            </button>
          </div>

          <ul v-if="files.length" class="mt-3 flex flex-wrap gap-2" aria-label="Anhänge">
            <li v-for="a in files" :key="a.index">
              <button class="btn btn-sm max-w-[280px]" :title="`${a.filename} öffnen`" @click="viewing = a">
                <Paperclip :size="14" :stroke-width="1.8" class="shrink-0 text-link" />
                <span class="truncate">{{ a.filename }}</span>
                <span class="shrink-0 text-muted-foreground">{{ formatSize(a.size) }}</span>
              </button>
            </li>
            <li v-if="auth.features.drive">
              <button class="btn btn-sm" title="Anhänge in Google Drive speichern" @click="driveOpen = true">
                <HardDrive :size="14" :stroke-width="1.8" class="shrink-0 text-link" /> In Drive
              </button>
            </li>
          </ul>

          <div
            v-if="msg.blockedImages > 0 && !mail.showImages"
            class="notice mt-3 flex flex-wrap items-center gap-2 text-[13.5px]"
          >
            <ImageOff :size="16" :stroke-width="1.8" class="text-link" />
            <span class="flex-1"
              >{{ msg.blockedImages }} externe{{ msg.blockedImages === 1 ? 's Bild' : ' Bilder' }} nicht geladen (Schutz
              vor Lesebestätigungen).</span
            >
            <button class="btn btn-sm" @click="mail.openMessage(msg.uid, true)">Bilder laden</button>
          </div>
        </div>

        <div class="min-h-0 flex-1">
          <MailFrame v-if="msg.html" :html="msg.html" :allow-remote-images="mail.showImages" />
          <pre v-else class="m-0 h-full overflow-auto whitespace-pre-wrap break-words p-5 font-sans text-[15px]">{{
            msg.text || '(kein Inhalt)'
          }}</pre>
        </div>
      </template>
    </div>

    <div
      v-if="aiOpen && msg && mail.accountId"
      class="fixed inset-0 z-40 w-full md:static md:z-auto md:w-[380px] md:shrink-0"
    >
      <AiPanel
        :account-id="mail.accountId"
        :message="msg"
        :drive-enabled="auth.features.drive"
        @close="aiOpen = false"
        @drive="driveOpen = true"
        @use-as-reply="(text) => reply(false, text)"
      />
    </div>

    <AttachmentViewer
      v-if="viewing && msg && mail.accountId"
      :key="`${msg.uid}-${viewing.index}`"
      :account-id="mail.accountId"
      :folder="msg.folder"
      :uid="msg.uid"
      :attachment="viewing"
      @close="viewing = null"
    />

    <DriveSaveDialog
      v-if="driveOpen && msg && mail.accountId"
      :key="`drive-${msg.uid}`"
      :account-id="mail.accountId"
      :message="msg"
      @saved="mail.markDriveSaved([msg.uid])"
      @close="driveOpen = false"
    />
  </section>
</template>
