<script setup lang="ts">
import { HardDrive, LoaderCircle, Unplug } from 'lucide-vue-next';
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/api';
import type { DriveStatus } from '@/types';

const route = useRoute();
const router = useRouter();
const status = ref<DriveStatus | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const success = ref<string | null>(null);
const confirmDisconnect = ref(false);

async function load(): Promise<void> {
  try {
    status.value = await api.driveStatus();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Status von Google Drive nicht abrufbar.';
  }
}

function connect(): void {
  window.location.assign(api.driveStartUrl());
}

async function disconnect(): Promise<void> {
  if (!confirmDisconnect.value) {
    confirmDisconnect.value = true;
    return;
  }
  confirmDisconnect.value = false;
  busy.value = true;
  error.value = null;
  try {
    await api.driveDisconnect();
    success.value = 'Google Drive wurde getrennt. Gespeicherte Dateien bleiben in Drive.';
    await load();
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Trennen fehlgeschlagen.';
  } finally {
    busy.value = false;
  }
}

onMounted(async () => {
  // Rueckmeldung nach der Google-Anmeldung, danach die Adresse aufraeumen.
  const { drive, msg } = route.query;
  if (typeof drive === 'string') {
    const text = typeof msg === 'string' ? msg : '';
    if (drive === 'ok') success.value = `Google Drive (${text}) wurde verbunden.`;
    else error.value = text || 'Google-Anmeldung fehlgeschlagen.';
    void router.replace({ name: 'accounts' });
  }
  await load();
});
</script>

<template>
  <section class="card space-y-3 p-5" aria-label="Google Drive">
    <h2 class="flex items-center gap-2 text-[22px]">
      <HardDrive :size="20" :stroke-width="1.8" class="text-link" /> Google Drive
    </h2>
    <p v-if="success" class="notice" role="status">{{ success }}</p>
    <p v-if="error" class="notice notice-error" role="alert">{{ error }}</p>

    <div v-if="!status" class="flex items-center gap-2 text-muted-foreground">
      <LoaderCircle :size="16" class="spin" /> Status wird geladen
    </div>
    <template v-else-if="!status.configured">
      <p class="text-[14px] text-muted-foreground">
        Auf dem Server nicht eingerichtet. In der Google Cloud Console einen OAuth-Client (Webanwendung) mit der
        Weiterleitungs-URL <code>…/api/oauth/google/callback</code> anlegen, die Drive API aktivieren und
        <code>GOOGLE_CLIENT_ID</code> sowie <code>GOOGLE_CLIENT_SECRET</code> in die <code>.env</code> eintragen.
      </p>
    </template>
    <template v-else-if="status.connected">
      <p class="text-[14px]">
        Verbunden mit <strong>{{ status.email }}</strong>. Anhänge landen im Ordner
        <strong>„{{ status.root }}“</strong>. Mail-Studio sieht nur diesen Ordner, nicht den Rest Ihres Drives.
      </p>
      <p v-if="status.recentFolders.length" class="text-[13px] text-muted-foreground">
        Zuletzt genutzt: {{ status.recentFolders.slice(0, 6).join(' · ') }}
      </p>
      <button
        class="btn btn-sm btn-ghost btn-danger"
        :disabled="busy"
        @click="disconnect"
        @blur="confirmDisconnect = false"
      >
        <Unplug :size="15" :stroke-width="1.8" /> {{ confirmDisconnect ? 'Wirklich trennen?' : 'Trennen' }}
      </button>
    </template>
    <template v-else>
      <p class="text-[14px] text-muted-foreground">
        Anhänge aus Mails per Klick in Google Drive speichern, von Claude in Ordner sortiert. Mail-Studio erhält nur
        Zugriff auf Dateien, die es selbst anlegt.
      </p>
      <button class="btn btn-primary" @click="connect">
        <HardDrive :size="16" :stroke-width="1.8" /> Mit Google Drive verbinden
      </button>
    </template>
  </section>
</template>
