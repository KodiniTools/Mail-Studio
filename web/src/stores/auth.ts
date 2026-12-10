import { defineStore } from 'pinia';
import { ref } from 'vue';
import { api } from '@/api';
import type { Features } from '@/types';

export const useAuthStore = defineStore('auth', () => {
  const checked = ref(false);
  const authenticated = ref(false);
  const setupDone = ref(true);
  const features = ref<Features>({ ai: false, microsoft: false, drive: false });

  async function refresh(): Promise<void> {
    try {
      const me = await api.me();
      authenticated.value = me.authenticated;
      setupDone.value = me.setupDone;
      features.value = me.features;
    } catch {
      authenticated.value = false;
    } finally {
      checked.value = true;
    }
  }

  async function login(password: string, code: string): Promise<void> {
    await api.login(password, code);
    await refresh();
  }

  async function logout(): Promise<void> {
    try {
      await api.logout();
    } finally {
      authenticated.value = false;
    }
  }

  function markLoggedOut(): void {
    authenticated.value = false;
  }

  return { checked, authenticated, setupDone, features, refresh, login, logout, markLoggedOut };
});
