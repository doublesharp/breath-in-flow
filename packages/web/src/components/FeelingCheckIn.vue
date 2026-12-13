<template>
  <div
    v-if="open"
    ref="dialogRef"
    data-testid="feeling-checkin"
    role="dialog"
    aria-modal="true"
    aria-labelledby="feeling-checkin-title"
    class="fixed inset-0 z-[100] flex items-start sm:items-center justify-center overflow-y-auto p-4 bg-black/70 backdrop-blur-sm safe-area-top safe-area-bottom"
  >
    <div
      data-testid="checkin-card"
      class="card-solid flow-paper feeling-card my-auto max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-lg min-w-0 grid grid-rows-[minmax(0,1fr)_auto] overflow-hidden !p-0 animate-scale-in"
    >
      <div class="checkin-scroll min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-6">
        <div class="feeling-art" :class="{ dusk: stage === 'after' }" aria-hidden="true"></div>
        <h2 id="feeling-checkin-title" ref="titleRef" tabindex="-1" class="text-2xl font-bold text-white">
          {{ title }}
        </h2>
        <fieldset class="feeling-scores">
          <legend class="sr-only">Choose how comfortable you feel</legend>
          <label
            v-for="option in options"
            :key="option.score"
            :title="option.label"
            :class="{ chosen: selectedScore === option.score }"
          >
            <input
              v-model.number="selectedScore"
              type="radio"
              name="feeling-score"
              :value="option.score"
              :data-testid="'feeling-score-' + option.score"
            />
            <FlowIcon :name="option.icon" />
            <span class="sr-only">{{ option.label }}</span>
          </label>
        </fieldset>
        <p class="feeling-caption">
          {{ selectedScore ? options[selectedScore - 1].label : 'Optional · Choose a feeling or skip' }}
        </p>

        <div v-if="stage === 'after'" class="mt-5">
          <label for="feeling-checkin-comment" class="form-label">Add a note (optional)</label>
          <textarea
            id="feeling-checkin-comment"
            v-model="comment"
            data-testid="checkin-comment"
            rows="3"
            :maxlength="MAX_CHECK_IN_COMMENT_LENGTH"
            class="form-input resize-none w-full"
            placeholder="Anything you noticed about this practice..."
          ></textarea>
        </div>

        <label class="mt-5 flex min-h-11 items-start gap-3 cursor-pointer text-sm">
          <input
            type="checkbox"
            data-testid="checkin-skip-always"
            class="mt-1 h-4 w-4 accent-sage"
            :checked="skipEveryTime"
            @change="emit('update:skipEveryTime', ($event.target as HTMLInputElement).checked)"
          />
          <span>
            <span class="font-medium text-white">Skip every time</span>
            <span class="block text-sm text-muted"
              >Skip check-ins before and after practice. Turn them back on in settings.</span
            >
          </span>
        </label>

        <p
          v-if="errorMessage"
          role="alert"
          class="mt-5 rounded-xl border border-rose-400/30 bg-rose-500/10 p-3 text-sm font-medium text-danger"
        >
          {{ errorMessage }}
        </p>
      </div>
      <div
        data-testid="checkin-actions"
        class="sticky bottom-0 z-10 flex justify-end gap-3 border-t border-line-subtle bg-surface-page px-6 py-4 backdrop-blur-sm"
      >
        <button data-testid="checkin-skip" class="btn-secondary" @click="skip">Skip</button>
        <button data-testid="checkin-submit" class="btn-primary" :disabled="selectedScore === null" @click="submit">
          {{ submitLabel }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue';
import { MAX_CHECK_IN_COMMENT_LENGTH, type FeelingScore } from '@breath-in-flow/shared';
import FlowIcon from './FlowIcon.vue';
import { useModalIsolation } from '../composables/useModalIsolation';

const props = defineProps<{
  open: boolean;
  stage: 'before' | 'after';
  initialScore?: FeelingScore;
  errorMessage?: string;
  skipEveryTime?: boolean;
}>();

const emit = defineEmits<{
  submit: [{ score: FeelingScore; comment?: string }];
  skip: [];
  cancel: [];
  'update:skipEveryTime': [value: boolean];
}>();

const options: Array<{ score: FeelingScore; icon: string; label: string }> = [
  { score: 1, icon: 'angry', label: 'Very uncomfortable' },
  { score: 2, icon: 'frown', label: 'Uncomfortable' },
  { score: 3, icon: 'meh', label: 'Neutral' },
  { score: 4, icon: 'smile', label: 'Comfortable' },
  { score: 5, icon: 'laugh', label: 'Very comfortable' },
];

const selectedScore = ref<FeelingScore | null>(props.initialScore ?? null);
const comment = ref('');

const title = computed(() => (props.stage === 'before' ? 'How do you feel right now?' : 'How did that feel?'));
const submitLabel = computed(() => (props.stage === 'before' ? 'Continue' : 'Save'));

// Reset the form each time the prompt opens so a new session starts clean.
watch(
  () => props.open,
  (open) => {
    if (open) {
      selectedScore.value = props.initialScore ?? null;
      comment.value = '';
    }
  }
);

function submit() {
  if (selectedScore.value === null) return;
  const payload: { score: FeelingScore; comment?: string } = { score: selectedScore.value };
  const trimmed = comment.value.trim();
  if (props.stage === 'after' && trimmed) payload.comment = trimmed;
  emit('submit', payload);
}

function skip() {
  emit('skip');
}

const dialogRef = ref<HTMLElement | null>(null);
const titleRef = ref<HTMLElement | null>(null);
const isolationActive = ref(false);

useModalIsolation(dialogRef, isolationActive, {
  initialFocus: () => titleRef.value,
  // Escape skips the optional check-in, matching the app's dialog conventions.
  onEscape: () => emit('skip'),
  // System Back leaves the prompt. Before a session, skipping would start one.
  onBack: () => emit('cancel'),
});
watch(
  () => props.open,
  (open) => {
    isolationActive.value = open;
  }
);
onMounted(() => {
  isolationActive.value = props.open;
});
</script>
