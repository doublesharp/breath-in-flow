<template>
  <div class="preset-library space-y-7">
    <!-- Delete Confirmation Modal -->
    <Teleport to="body">
      <div
        v-if="showDeleteConfirmation"
        ref="deleteDialogRef"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-preset-title"
        class="flow-overlay z-[70]"
        @click.self="cancelDelete"
      >
        <div class="flow-confirm flow-paper animate-scale-in">
          <FlowIcon name="trash" class="confirm-icon text-danger" />
          <h3 id="delete-preset-title">Delete “{{ configToDelete?.name }}”?</h3>
          <p class="text-secondary">This can’t be undone. Sessions you’ve practiced stay in your Journal.</p>
          <p v-if="deleteError" role="alert" class="mt-3 text-sm text-danger">{{ deleteError }}</p>
          <div class="flow-actions">
            <button @click="cancelDelete" class="btn-secondary">Cancel</button>
            <button @click="confirmDelete" class="btn-danger">Delete</button>
          </div>
        </div>
      </div>
    </Teleport>

    <header>
      <div class="page-heading">
        <h2 class="page-title">Routines</h2>
        <button data-testid="create-preset" class="btn-secondary" @click="emit('createConfig')">
          <FlowIcon name="plus" />New routine
        </button>
      </div>
      <p class="text-secondary">Star a routine to pin it to Practice.</p>
    </header>

    <div class="library-search-row">
      <div class="library-search">
        <FlowIcon name="search" />
        <label for="preset-search" class="sr-only">Search routines</label>
        <input
          id="preset-search"
          ref="searchInput"
          v-model="search"
          type="search"
          enterkeyhint="search"
          placeholder="Search routines"
          autocomplete="off"
        />
        <button v-if="search" aria-label="Clear search" class="search-clear" @click="clearSearch">
          <FlowIcon name="x" />
        </button>
      </div>
      <p data-testid="search-results" role="status" class="text-sm muted-copy whitespace-nowrap">
        {{ resultCount }} {{ resultCount === 1 ? 'routine' : 'routines' }}
      </p>
    </div>

    <p v-if="saveError" class="text-danger" role="alert">{{ saveError }}</p>
    <section v-if="!query || filteredConfigs.length" aria-labelledby="saved-presets-heading">
      <div class="section-heading">
        <h3 id="saved-presets-heading">Your routines</h3>
        <span class="section-count">{{ filteredConfigs.length }}</span>
      </div>
      <div v-if="configs.length === 0" class="saved-empty">
        <p>None yet</p>
        <p class="muted-copy text-sm">Choose New routine to set your own rhythm and keep it here.</p>
      </div>
      <div v-else class="routine-grid">
        <article v-for="config in filteredConfigs" :key="config.id" data-testid="saved-routine" class="routine-card">
          <div class="routine-card-heading">
            <div>
              <h4>{{ config.name }}</h4>
              <span v-if="config.createdAt" class="text-xs muted-copy">{{ formatDate(config.createdAt) }}</span>
            </div>
            <RoutinePin v-if="config.id" :id="config.id" :name="config.name" />
          </div>
          <PatternSummary :config="config" compact />
          <div class="routine-actions">
            <button
              :aria-label="'Use routine ' + config.name"
              class="btn-secondary"
              @click="emit('loadConfig', config)"
            >
              Use routine
            </button>
            <button
              type="button"
              :aria-label="'Edit ' + config.name"
              class="btn-secondary min-h-11 min-w-11 !border-muted/65"
              @click="emit('edit-config', config)"
            >
              Edit
            </button>
            <button
              @click="deleteConfig(config.id!)"
              :aria-label="'Delete ' + config.name"
              class="routine-delete"
              title="Delete routine"
            >
              <FlowIcon name="trash" />
            </button>
          </div>
        </article>
      </div>
    </section>

    <div v-if="resultCount === 0 && query" class="search-empty">
      <p class="text-lg">No routines match “{{ search.trim() }}”</p>
      <p class="muted-copy mt-2">Try a name or a different breathing pattern.</p>
    </div>

    <section v-if="presets.length" aria-labelledby="quick-presets-heading">
      <div class="section-heading">
        <h3 id="quick-presets-heading">Built-in routines</h3>
        <span class="section-count">{{ presets.length }}</span>
      </div>
      <div class="routine-grid">
        <article v-for="preset in presets" :id="`routine-${preset.id}`" :key="preset.id" class="routine-card">
          <div class="routine-card-heading">
            <h4>{{ preset.config.name }}</h4>
            <RoutinePin :id="preset.id" :name="preset.config.name" />
          </div>
          <p class="routine-description">{{ preset.description }}</p>
          <PatternSummary :config="preset.config" compact />
          <div class="routine-actions">
            <button
              :data-testid="'load-' + preset.id"
              :aria-label="'Use routine ' + preset.config.name"
              class="btn-secondary"
              @click="loadPreset(preset)"
            >
              Use routine
            </button>
            <button
              v-if="preset.guidance"
              :data-testid="'guidance-' + preset.id"
              class="btn-ghost"
              :aria-expanded="expandedGuidanceId === preset.id"
              :aria-controls="'guidance-panel-' + preset.id"
              :aria-label="
                (expandedGuidanceId === preset.id ? 'Hide guidance for ' : 'How to use ') + preset.config.name
              "
              @click="toggleGuidance(preset.id)"
            >
              {{ expandedGuidanceId === preset.id ? 'Hide guidance' : 'How to use' }}
            </button>
          </div>
          <section
            v-if="preset.guidance && expandedGuidanceId === preset.id"
            :id="`guidance-panel-${preset.id}`"
            class="mt-5 space-y-4 border-t border-line-subtle pt-5 text-sm text-secondary"
            role="region"
            :aria-label="`${preset.config.name} guidance`"
          >
            <p>{{ preset.guidance.purpose }}</p>

            <div>
              <h5 class="font-semibold text-primary">Set up</h5>
              <ul class="mt-2 list-disc space-y-1 pl-5">
                <li v-for="item in preset.guidance.setup" :key="item">{{ item }}</li>
              </ul>
            </div>

            <div>
              <h5 class="font-semibold text-primary">Technique</h5>
              <ol class="mt-2 list-decimal space-y-1 pl-5">
                <li v-for="item in preset.guidance.steps" :key="item">{{ item }}</li>
              </ol>
            </div>

            <div v-if="preset.guidance.progression" class="grid gap-3 sm:grid-cols-2">
              <div class="rounded-lg bg-surface-inset p-3">
                <h5 class="font-semibold text-sage">Endurance</h5>
                <p class="mt-1">{{ preset.guidance.progression.endurance }}</p>
              </div>
              <div class="rounded-lg bg-surface-inset p-3">
                <h5 class="font-semibold text-sand">Strengthening</h5>
                <p class="mt-1">{{ preset.guidance.progression.strengthening }}</p>
              </div>
            </div>

            <div class="rounded-lg border border-clay/25 bg-clay/10 p-3">
              <h5 class="font-semibold text-sand">Precautions</h5>
              <ul class="mt-2 list-disc space-y-1 pl-5">
                <li v-for="item in preset.guidance.precautions" :key="item">{{ item }}</li>
              </ul>
            </div>
          </section>
        </article>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import FlowIcon from './FlowIcon.vue';
import { computed, nextTick, ref } from 'vue';
import { useModalIsolation } from '../composables/useModalIsolation';
import { useStorage } from '../composables';
import { usePreferences } from '../composables/usePreferences';
import RoutinePin from './RoutinePin.vue';
import PatternSummary from './PatternSummary.vue';
import type { BreathingConfig } from '@breath-in-flow/shared';
import { guidedPresets, presetConfig, type GuidedPreset } from '../data/guidedPresets';

const emit = defineEmits<{
  (e: 'loadConfig', config: BreathingConfig): void;
  (e: 'edit-config', config: BreathingConfig): void;
  (e: 'createConfig'): void;
}>();

const storage = useStorage();
const { pinnedIds, togglePin, saveError } = usePreferences();
const configs = computed(() => storage.getAllConfigs());

const showDeleteConfirmation = ref(false);
const configToDelete = ref<BreathingConfig | null>(null);
const deleteError = ref('');
const deleteDialogRef = ref<HTMLElement | null>(null);
useModalIsolation(deleteDialogRef, showDeleteConfirmation, { onEscape: cancelDelete });

const search = ref('');
const searchInput = ref<HTMLInputElement | null>(null);
const query = computed(() => search.value.trim().toLocaleLowerCase());
const filteredConfigs = computed(() =>
  configs.value.filter((config) => config.name.toLocaleLowerCase().includes(query.value))
);
const presets = computed(() =>
  guidedPresets.filter((preset) =>
    (preset.config.name + ' ' + preset.description).toLocaleLowerCase().includes(query.value)
  )
);
const resultCount = computed(() => filteredConfigs.value.length + presets.value.length);
function clearSearch() {
  search.value = '';
  searchInput.value?.focus();
}
const expandedGuidanceId = ref<string | null>(null);

function loadPreset(preset: GuidedPreset) {
  emit('loadConfig', presetConfig(preset));
}

async function toggleGuidance(id: string) {
  const isOpening = expandedGuidanceId.value !== id;
  expandedGuidanceId.value = isOpening ? id : null;
  if (!isOpening) return;
  // On the last card, the guidance would open below the tab bar.
  await nextTick();
  document.getElementById(`routine-${id}`)?.scrollIntoView?.({
    block: 'nearest',
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
}

function formatDate(date?: Date): string {
  if (!date) return '';
  return new Date(date).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function deleteConfig(id: string) {
  const config = storage.getAllConfigs().find((c) => c.id === id);
  if (config) {
    deleteError.value = '';
    configToDelete.value = config;
    showDeleteConfirmation.value = true;
  }
}

function confirmDelete() {
  try {
    const id = configToDelete.value?.id;
    if (id) {
      storage.deleteConfig(id);
      if (pinnedIds.value.has(id)) togglePin(id);
    }
  } catch {
    deleteError.value = 'This routine could not be deleted. Please try again.';
    return;
  }
  cancelDelete();
}

function cancelDelete() {
  showDeleteConfirmation.value = false;
  configToDelete.value = null;
}
</script>
