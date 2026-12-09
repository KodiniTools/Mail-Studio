<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppHeader from './components/AppHeader.vue';

const route = useRoute();
const showHeader = computed(() => route.name !== 'login' && route.name !== undefined);
</script>

<template>
  <div class="flex h-full flex-col">
    <AppHeader v-if="showHeader" />
    <main class="min-h-0 flex-1">
      <RouterView />
    </main>
  </div>
</template>
