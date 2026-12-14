<template>
  <button
    type="button"
    class="routine-pin"
    :aria-pressed="pinnedIds.has(id)"
    :aria-label="'Pin ' + name + ' to Practice'"
    :title="pinnedIds.has(id) ? 'Unpin from Practice' : 'Pin to Practice'"
    @click="togglePin(id)"
  >
    <FlowIcon name="star" />
  </button>
</template>

<script setup lang="ts">
import FlowIcon from './FlowIcon.vue';
import { usePreferences } from '../composables/usePreferences';

defineProps<{ id: string; name: string }>();
const { pinnedIds, togglePin } = usePreferences();
</script>
