import { createPinia } from 'pinia';
import { createApp } from 'vue';
import { setUnauthorizedHandler } from './api';
import App from './App.vue';
import { router } from './router';
import { useAuthStore } from './stores/auth';
import './style.css';

const savedTheme = (() => {
  try {
    return localStorage.getItem('mail-studio-theme');
  } catch {
    return null;
  }
})();
if (savedTheme === 'light' || savedTheme === 'dark') {
  document.documentElement.dataset.theme = savedTheme;
}

const app = createApp(App);
app.use(createPinia());
app.use(router);

// Abgelaufene Sitzung: zurueck zur Anmeldung, egal wo die Antwort eintrifft.
setUnauthorizedHandler(() => {
  const auth = useAuthStore();
  auth.markLoggedOut();
  if (router.currentRoute.value.name !== 'login') void router.replace({ name: 'login' });
});

app.mount('#app');
