<template>
  <div class="flow-overlay z-[100]" ref="dialog" role="dialog" aria-modal="true" aria-labelledby="ready-title">
    <div class="flow-confirm flow-paper">
      <h2 id="ready-title">Get ready</h2>
      <div class="ready-count" role="status">{{ count }}</div>
      <div class="flow-actions">
        <button class="btn-secondary" @click="finish(false)">Cancel</button>
        <button class="btn-primary" @click="finish(true)">Start now</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { useAppLifecycle } from '../composables/useAppLifecycle';
import { useModalIsolation } from '../composables/useModalIsolation';

const emit = defineEmits<{ finish: [start: boolean] }>();
const dialog = ref<HTMLElement | null>(null);
const active = ref(true);
const count = ref(3);
let tick: ReturnType<typeof setTimeout>;
function finish(start: boolean) {
  if (!active.value) return;
  active.value = false;
  clearTimeout(tick);
  emit('finish', start && document.visibilityState !== 'hidden');
}
useModalIsolation(dialog, active, { onEscape: () => finish(false) });
useAppLifecycle({ onInactive: () => finish(false), onActive: () => {} });
onMounted(() => {
  const deadline = performance.now() + 3000;
  function update() {
    const left = deadline - performance.now();
    if (left <= 0) return finish(true);
    count.value = Math.ceil(left / 1000);
    tick = setTimeout(update, Math.max(1, left - (count.value - 1) * 1000));
  }
  update();
});
onBeforeUnmount(() => clearTimeout(tick));
</script>

<style scoped>
.ready-count {
  margin: 1.2rem auto;
  display: grid;
  place-items: center;
  width: 6rem;
  aspect-ratio: 1;
  border: 1px solid var(--accent-clay);
  border-radius: 50%;
  background: #ffdbad;
  color: var(--ink);
  font: 400 3rem/1 var(--display);
}
</style>
