<!-- A button in the app header, and the dialog it opens. -->
<template>
  <button type="button" class="header-action" :aria-label="`Open ${id}`" @click="open = true">
    <FlowIcon :name="icon" />
    <span class="hidden sm:inline">{{ name }}</span>
  </button>

  <Teleport to="body">
    <Transition name="header-dialog">
      <div v-if="open" class="flow-overlay settings-overlay z-[100]" @click.self="open = false">
        <div
          ref="dialogRef"
          :data-testid="`${id}-dialog`"
          class="header-dialog flow-paper"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="`${id}-dialog-title`"
          tabindex="-1"
        >
          <header class="dialog-header">
            <h2 :id="`${id}-dialog-title`" class="section-title">{{ name }}</h2>
            <button ref="closeRef" type="button" class="dialog-close" :aria-label="`Close ${id}`" @click="open = false">
              <FlowIcon name="x" />
            </button>
          </header>
          <slot />
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import { useModalIsolation } from '../composables/useModalIsolation';
import FlowIcon from './FlowIcon.vue';

const props = defineProps<{ name: string; icon: string }>();
const open = defineModel<boolean>('open', { default: false });
const id = props.name.toLowerCase();
const dialogRef = ref<HTMLElement | null>(null);
const closeRef = ref<HTMLElement | null>(null);

useModalIsolation(dialogRef, open, {
  initialFocus: () => closeRef.value,
  onEscape: () => {
    open.value = false;
  },
});
</script>

<style>
.header-action {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  min-width: 44px;
  padding: 4px 12px;
  border-radius: 0.5rem;
  color: var(--text-muted);
  font-size: 0.875rem;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}
@media (hover: hover) {
  .header-action:hover {
    background: var(--surface-raised);
    color: var(--text-primary);
  }
}
.header-dialog {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 48rem;
  overflow: hidden;
  border: 1px solid var(--line-subtle);
}
/* On a very short screen everything scrolls under the title, so the content keeps most of the height. */
@media (max-height: 31rem) {
  .header-dialog {
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .header-dialog > .dialog-header {
    position: sticky;
    top: 0;
    z-index: 1;
  }
  .header-dialog > :not(.dialog-header, .flow-overlay) {
    flex: none;
    overflow: visible;
  }
}

.header-dialog-enter-active,
.header-dialog-leave-active,
.header-dialog-enter-active .header-dialog,
.header-dialog-leave-active .header-dialog {
  transition:
    opacity 0.25s ease,
    transform 0.25s ease;
}
.header-dialog-enter-from,
.header-dialog-leave-to {
  opacity: 0;
}
.header-dialog-enter-from .header-dialog,
.header-dialog-leave-to .header-dialog {
  transform: scale(0.96) translateY(10px);
}
</style>
