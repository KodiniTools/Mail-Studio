<script setup lang="ts">
import { computed } from 'vue';
import { mailFrameDocument } from '@/utils';

const props = defineProps<{ html: string; allowRemoteImages: boolean }>();
const doc = computed(() => mailFrameDocument(props.html, props.allowRemoteImages));
</script>

<template>
  <!--
    sandbox ohne allow-scripts und ohne allow-same-origin: Mail-HTML kann weder Skripte
    ausfuehren noch auf die App oder das Sitzungs-Cookie zugreifen. Links oeffnen in neuem Tab.
  -->
  <iframe
    class="h-full w-full border-0 bg-white"
    title="Inhalt der E-Mail"
    sandbox="allow-popups allow-popups-to-escape-sandbox"
    referrerpolicy="no-referrer"
    :srcdoc="doc"
  />
</template>
