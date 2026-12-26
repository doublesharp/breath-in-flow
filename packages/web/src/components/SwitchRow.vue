<!-- One on/off setting. The whole row turns it on or off, and it always shows the value that was kept. -->
<template>
  <button
    type="button"
    role="switch"
    class="switch-row"
    :aria-checked="on"
    :aria-labelledby="`${id}-label`"
    :aria-describedby="hint ? `${id}-hint` : undefined"
    @click="on = !on"
  >
    <span>
      <span :id="`${id}-label`"><slot /></span>
      <small v-if="hint" :id="`${id}-hint`">{{ hint }}</small>
    </span>
    <span class="switch" aria-hidden="true"></span>
  </button>
</template>

<script setup lang="ts">
import { useId } from 'vue';

defineProps<{ hint?: string }>();
const on = defineModel<boolean>({ required: true });
const id = useId();
</script>
