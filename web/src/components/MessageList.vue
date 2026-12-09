<script setup lang="ts">
import { ChevronLeft, ChevronRight, LoaderCircle, Paperclip, RefreshCw, Reply, Search, X } from 'lucide-vue-next';
import { ref, watch } from 'vue';
import { useMailStore } from '@/stores/mail';
import { displayName, folderLabel, formatListDate } from '@/utils';

const mail = useMailStore();
const searchText = ref(mail.query);

watch(
  () => mail.query,
  (q) => {
    searchText.value = q;
  },
);

function submitSearch(): void {
  void mail.search(searchText.value);
}

function clearSearch(): void {
  searchText.value = '';
  void mail.search('');
}

function isSentFolder(): boolean {
  return mail.currentFolder?.specialUse === '\\Sent' || mail.currentFolder?.specialUse === '\\Drafts';
}
</script>

<template>
  <section class="flex h-full min-h-0 flex-col">
    <div class="space-y-2 border-b border-border p-3">
      <div class="flex gap-2 lg:hidden">
        <select
          class="field"
          aria-label="Konto"
          :value="mail.accountId ?? ''"
          @change="mail.selectAccount(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="a in mail.activeAccounts" :key="a.id" :value="a.id">{{ a.label }}</option>
        </select>
        <select
          class="field"
          aria-label="Ordner"
          :value="mail.folder"
          @change="mail.selectFolder(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="f in mail.folders.filter((x) => x.selectable)" :key="f.path" :value="f.path">
            {{ folderLabel(f) }}{{ f.unseen ? ` (${f.unseen})` : '' }}
          </option>
        </select>
      </div>
      <form class="flex items-center gap-2" role="search" @submit.prevent="submitSearch">
        <div class="relative flex-1">
          <Search
            :size="17"
            :stroke-width="1.8"
            class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-link"
          />
          <input
            v-model="searchText"
            class="field !rounded-full !pl-10 !pr-9"
            type="search"
            placeholder="Betreff, Absender, Empfänger"
            aria-label="Im Ordner suchen"
          />
          <button
            v-if="mail.query"
            type="button"
            class="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
            aria-label="Suche zurücksetzen"
            @click="clearSearch"
          >
            <X :size="16" />
          </button>
        </div>
        <button
          type="button"
          class="btn btn-icon"
          title="Aktualisieren"
          aria-label="Aktualisieren"
          :disabled="mail.listLoading"
          @click="mail.refresh()"
        >
          <RefreshCw :size="17" :stroke-width="1.8" class="text-link" :class="{ spin: mail.listLoading }" />
        </button>
      </form>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
      <div
        v-if="mail.listLoading && mail.items.length === 0"
        class="flex items-center justify-center gap-2 p-10 text-muted-foreground"
      >
        <LoaderCircle :size="18" class="spin" /> Nachrichten werden geladen
      </div>
      <p v-else-if="mail.items.length === 0" class="p-10 text-center text-muted-foreground">
        {{ mail.query ? 'Keine Treffer für diese Suche.' : 'Dieser Ordner ist leer.' }}
      </p>
      <ul v-else>
        <li v-for="m in mail.items" :key="m.uid">
          <button
            class="block w-full border-b border-border px-4 py-3 text-left transition-colors hover:bg-secondary"
            :class="[mail.selectedUid === m.uid ? 'bg-muted' : '', m.seen ? '' : 'border-l-[3px] border-l-accent']"
            :aria-current="mail.selectedUid === m.uid ? 'true' : undefined"
            @click="mail.openMessage(m.uid)"
          >
            <div class="flex items-baseline gap-2">
              <span
                class="min-w-0 flex-1 truncate text-[15px]"
                :class="m.seen ? 'text-muted-foreground' : 'text-foreground'"
              >
                {{ isSentFolder() ? `An: ${m.to.map(displayName).join(', ') || '(niemand)'}` : displayName(m.from) }}
              </span>
              <span class="shrink-0 text-[12.5px] text-muted-foreground">{{ formatListDate(m.date) }}</span>
            </div>
            <div class="mt-0.5 flex items-center gap-2">
              <span
                class="min-w-0 flex-1 truncate text-[13.5px]"
                :class="m.seen ? 'text-muted-foreground' : 'text-foreground'"
                >{{ m.subject }}</span
              >
              <Reply
                v-if="m.answered"
                :size="14"
                :stroke-width="1.8"
                class="shrink-0 text-link"
                aria-label="Beantwortet"
              />
              <Paperclip
                v-if="m.hasAttachments"
                :size="14"
                :stroke-width="1.8"
                class="shrink-0 text-link"
                aria-label="Mit Anhang"
              />
            </div>
          </button>
        </li>
      </ul>
    </div>

    <div class="flex items-center justify-between border-t border-border px-3 py-2 text-[13px] text-muted-foreground">
      <span>{{ mail.total }} {{ mail.total === 1 ? 'Nachricht' : 'Nachrichten' }}</span>
      <div class="flex items-center gap-1">
        <button
          class="btn btn-ghost btn-icon !h-8 !w-8"
          :disabled="mail.page <= 1 || mail.listLoading"
          aria-label="Neuere Nachrichten"
          @click="mail.goToPage(mail.page - 1)"
        >
          <ChevronLeft :size="17" />
        </button>
        <span>Seite {{ mail.page }} von {{ mail.pageCount }}</span>
        <button
          class="btn btn-ghost btn-icon !h-8 !w-8"
          :disabled="mail.page >= mail.pageCount || mail.listLoading"
          aria-label="Ältere Nachrichten"
          @click="mail.goToPage(mail.page + 1)"
        >
          <ChevronRight :size="17" />
        </button>
      </div>
    </div>
  </section>
</template>
