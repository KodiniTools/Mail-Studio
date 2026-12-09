<script setup lang="ts">
import { ArrowRight, LoaderCircle, Mail } from 'lucide-vue-next';
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ApiError } from '@/api';
import { useAuthStore } from '@/stores/auth';

const auth = useAuthStore();
const router = useRouter();
const route = useRoute();

const password = ref('');
const code = ref('');
const busy = ref(false);
const error = ref<string | null>(null);

async function submit(): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    await auth.login(password.value, code.value.replace(/\s/g, ''));
    const next = typeof route.query.next === 'string' && route.query.next.startsWith('/') ? route.query.next : '/';
    await router.replace(next);
  } catch (err) {
    error.value = err instanceof ApiError ? err.message : 'Anmeldung fehlgeschlagen.';
    code.value = '';
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="flex h-full items-center justify-center overflow-auto p-5">
    <form class="card w-full max-w-[420px] p-8" @submit.prevent="submit">
      <div class="mb-6 flex items-center gap-3">
        <span class="flex h-11 w-11 items-center justify-center rounded-[9px] bg-[#0f5aa8] text-white">
          <Mail :size="24" :stroke-width="1.8" />
        </span>
        <div>
          <p class="eyebrow">Privat</p>
          <h1 class="text-[26px] leading-tight text-foreground">Mail-Studio</h1>
        </div>
      </div>

      <p v-if="!auth.setupDone" class="notice notice-error mb-4">
        Der Login ist noch nicht eingerichtet. Führen Sie auf dem Server <code>npm run setup</code> aus.
      </p>

      <label class="label" for="password">Passwort</label>
      <input
        id="password"
        v-model="password"
        class="field mb-4"
        type="password"
        autocomplete="current-password"
        required
        autofocus
      />

      <label class="label" for="code">Code aus der Authenticator-App</label>
      <input
        id="code"
        v-model="code"
        class="field mb-5 tracking-[6px]"
        type="text"
        inputmode="numeric"
        autocomplete="one-time-code"
        pattern="[0-9 ]{6,7}"
        maxlength="7"
        placeholder="000000"
        required
      />

      <p v-if="error" class="notice notice-error mb-4" role="alert">{{ error }}</p>

      <button class="btn btn-primary btn-lg w-full" type="submit" :disabled="busy">
        <span>Anmelden</span>
        <LoaderCircle v-if="busy" :size="18" class="spin" />
        <ArrowRight v-else :size="18" :stroke-width="1.8" />
      </button>
    </form>
  </div>
</template>
