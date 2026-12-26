<template>
  <div>
    <label for="sound-theme" class="form-label">Beat sound</label>
    <div class="try-row">
      <select id="sound-theme" v-model="selectedTheme" class="form-select" @change="onThemeChange">
        <option value="wood">Woodblock</option>
        <option value="water">Water</option>
        <option value="wind">Wind</option>
        <option value="subtle">Subtle</option>
        <option value="chimes">Chimes</option>
      </select>
      <button
        type="button"
        aria-label="Test beat sound"
        class="btn-secondary"
        :disabled="!soundEnabled || previewing"
        @click="testTheme"
      >
        <FlowIcon name="volume-2" />Test
      </button>
    </div>
    <p v-if="saveError" role="alert" class="mt-2 text-sm text-danger">{{ saveError }}</p>
  </div>
</template>

<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import type { SoundTheme } from '@breath-in-flow/shared';
import FlowIcon from './FlowIcon.vue';
import { soundService } from '../services/soundService';
import { useStorage } from '../composables/useStorage';

const props = defineProps<{
  soundEnabled: boolean;
  previewing?: boolean;
}>();

const storage = useStorage();
const selectedTheme = ref<SoundTheme>('wood');
const saveError = ref('');

onMounted(() => {
  selectedTheme.value = storage.getSoundTheme();
  soundService.setTheme(selectedTheme.value);
});

function onThemeChange() {
  try {
    storage.setSoundTheme(selectedTheme.value);
    saveError.value = '';
  } catch {
    selectedTheme.value = storage.getSoundTheme();
    saveError.value = 'This beat sound could not be saved. Please try again.';
  }
  soundService.setTheme(selectedTheme.value);
}

function testTheme() {
  if (props.soundEnabled) {
    // Temporarily enable the sound service for testing
    soundService.setEnabled(true);
    soundService.playClick();
  }
}

// Watch for external changes to sound theme
watch(
  () => storage.soundTheme?.value,
  (newTheme) => {
    if (newTheme) {
      selectedTheme.value = newTheme;
      soundService.setTheme(newTheme);
    }
  }
);
</script>
