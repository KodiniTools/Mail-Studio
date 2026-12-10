import { createRouter, createWebHashHistory } from 'vue-router';
import { useAuthStore } from './stores/auth';

export const router = createRouter({
  // Hash-Routing: kein Server-Fallback noetig, laeuft auch unter einem Unterpfad.
  history: createWebHashHistory(),
  routes: [
    { path: '/login', name: 'login', component: () => import('./views/LoginView.vue'), meta: { public: true } },
    { path: '/', name: 'mail', component: () => import('./views/MailView.vue') },
    { path: '/invoices', name: 'invoices', component: () => import('./views/InvoicesView.vue') },
    { path: '/followups', name: 'followups', component: () => import('./views/FollowupsView.vue') },
    { path: '/accounts', name: 'accounts', component: () => import('./views/AccountsView.vue') },
    { path: '/:rest(.*)*', redirect: '/' },
  ],
});

router.beforeEach(async (to) => {
  const auth = useAuthStore();
  if (!auth.checked) await auth.refresh();
  if (!to.meta.public && !auth.authenticated) {
    return { name: 'login', query: to.fullPath !== '/' ? { next: to.fullPath } : {} };
  }
  if (to.name === 'login' && auth.authenticated) return { name: 'mail' };
  return true;
});
