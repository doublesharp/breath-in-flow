<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <div ref="assessmentContentRef" class="flex min-h-0 flex-1 flex-col">
      <div ref="stepRef" class="task-body">
        <div class="mx-auto flex min-h-full max-w-xl flex-col gap-6 py-6">
          <!-- ======================== INTRO PHASE ======================== -->
          <template v-if="phase === 'INTRO'">
            <header>
              <h2
                ref="phaseHeadingRef"
                data-assessment-phase-heading
                class="flow-heading"
                tabindex="-1"
                aria-live="polite"
              >
                Estimated Breathing Response
              </h2>
              <p class="mt-2 text-secondary">
                Five breathing trials, from 6.5 down to 4.5 breaths/min, to suggest a practice rate. Each lasts about 2
                minutes, with 2 minutes of rest in between. Allow about 25 minutes.
              </p>
            </header>

            <p class="rounded-xl border border-clay/25 bg-clay/10 p-4 text-sm leading-relaxed text-primary">
              Breathe through your nose. Keep breathing comfortable and shallow. Do not breathe deeply. If you feel
              faint or dizzy, or your heart beats too hard, take shallower, smoother breaths.
            </p>

            <div>
              <p id="pulse-sensor-label" class="form-label">Pulse sensor</p>
              <div
                class="duration-strip !mt-0"
                data-testid="sensor-selection"
                role="group"
                aria-labelledby="pulse-sensor-label"
              >
                <button
                  v-for="mode in sensorModes"
                  :key="mode.value"
                  type="button"
                  :data-testid="`assessment-sensor-${mode.value}`"
                  :aria-pressed="selectedSensorMode === mode.value"
                  :disabled="isAssessmentStartPending"
                  @click="selectedSensorMode = mode.value"
                >
                  {{ mode.label }}
                </button>
              </div>
              <p data-testid="sensor-description" class="mt-2 text-sm text-muted">{{ activeSensor.description }}</p>
            </div>

            <div class="grid grid-cols-[1fr_auto] gap-4 sm:grid-cols-2">
              <div>
                <label for="warmup-duration" class="form-label">Warm-up</label>
                <select
                  id="warmup-duration"
                  v-model.number="assessmentConfig.warmupDurationSeconds"
                  :disabled="isAssessmentStartPending"
                  class="form-select"
                >
                  <option :value="60">1 min</option>
                  <option :value="120">2 min</option>
                  <option :value="180">3 min</option>
                </select>
              </div>
              <div>
                <label for="warmup-rate" class="form-label">Warm-up rate</label>
                <select
                  id="warmup-rate"
                  v-model.number="assessmentConfig.warmupRate"
                  :disabled="isAssessmentStartPending"
                  class="form-select"
                >
                  <option :value="5.5">5.5 breaths/min</option>
                  <option :value="6.0">6 breaths/min</option>
                </select>
              </div>
            </div>

            <div v-if="timerConfig.ttsEnabled || timerConfig.soundEnabled" class="flex items-center gap-4">
              <button
                type="button"
                data-testid="assessment-audio-check"
                class="btn-secondary shrink-0"
                :disabled="isAssessmentStartPending"
                @click="previewAssessmentAudio"
              >
                Test audio
              </button>
              <p class="text-sm text-muted">Make sure you can hear the cue before you start.</p>
            </div>

            <p
              v-if="sensorStatusMessage"
              class="rounded-xl border border-clay/25 bg-clay/8 p-3 text-sm text-sand"
              role="status"
            >
              {{ sensorStatusMessage }}
            </p>
          </template>

          <!-- ======================== WARMUP / TRIALS / REST ======================== -->
          <template v-else-if="isPacedPhase">
            <ol class="flex gap-1.5" aria-hidden="true">
              <li
                v-for="(trial, index) in trials"
                :key="trial.rate"
                class="h-1 flex-1 rounded-full"
                :class="
                  index < finishedTrials
                    ? 'bg-sage'
                    : phase === 'TRIAL_BREATHING' && index === currentTrialIndex
                      ? 'bg-sage/45'
                      : 'bg-line-strong'
                "
              />
            </ol>
            <div class="trial-step">
              <div class="space-y-6">
                <header class="text-center">
                  <h2
                    ref="phaseHeadingRef"
                    data-assessment-phase-heading
                    class="flow-heading"
                    tabindex="-1"
                    aria-live="polite"
                  >
                    {{ phaseHeaderText }}
                  </h2>
                  <p class="mt-1 text-secondary">{{ phaseDetailText }}</p>
                  <p
                    v-if="isBreathingPhase"
                    data-testid="time-left"
                    class="mt-1 text-sm text-muted tabular-nums"
                    :class="{ invisible: !timeLeft }"
                  >
                    {{ timeLeft }} left
                  </p>
                  <div v-if="isSensorTrial" role="status" class="mt-1 text-sm text-sage">
                    <span v-if="acquiring">Waiting for a pulse</span>
                    <span v-else-if="!trialSeconds">Letting the signal settle</span>
                    <span v-else-if="isFinishingTrialData" data-testid="finishing-trial-data">
                      Almost done. Keep breathing with the cues.
                    </span>
                  </div>
                </header>
                <p
                  v-if="sensorStatusMessage && phase !== 'WARMUP'"
                  class="rounded-xl border border-clay/25 bg-clay/8 p-3 text-center text-sm text-sand"
                  role="status"
                >
                  {{ sensorStatusMessage }}
                </p>
              </div>

              <p v-if="phase === 'TRIAL_REST'" class="trial-guide trial-count">
                {{ formatTime(restTimeRemaining) }}
              </p>

              <!-- The phone is under a fingertip or on the chest here, so the words are large and the sound leads. -->
              <div v-else-if="isSensorTrial" class="trial-guide">
                <div>
                  <p
                    data-testid="sensor-breathing-phase"
                    role="status"
                    aria-atomic="true"
                    class="flow-heading trial-cue"
                  >
                    {{ timer.isRunning.value ? timer.phaseInfo.value.label : 'Getting ready' }}
                  </p>
                  <p class="trial-count mt-2" :class="{ invisible: !timer.isRunning.value }">
                    {{ formatTime(timer.currentTime.value) }}
                  </p>
                </div>
                <SignalQualityIndicator
                  :quality="sensorQuality"
                  :sensor-type="selectedSensorMode === 'accelerometer' ? 'scg' : 'ppg'"
                />
                <p class="max-w-xs text-secondary">Follow the audio breathing cues. {{ activeSensor.reminder }}</p>
              </div>

              <div v-else data-testid="breathing-visualizer" class="trial-guide">
                <BreathingVisualizer
                  :phase="timer.phase.value"
                  :current-time="timer.currentTime.value"
                  :total-time="timer.totalPhaseTime.value"
                  :scale="timer.breathingScale.value"
                  :is-running="timer.isRunning.value"
                  :config="timerConfig"
                />
              </div>
            </div>
          </template>

          <!-- ======================== SCORING PHASE ======================== -->
          <template v-else-if="phase === 'SCORING'">
            <header>
              <h2
                ref="phaseHeadingRef"
                data-assessment-phase-heading
                class="flow-heading"
                tabindex="-1"
                aria-live="polite"
              >
                Rate your trials
              </h2>
              <p class="mt-2 text-secondary">Rate how comfortable each pace felt. Everything else is optional.</p>
            </header>

            <section
              v-for="(trial, index) in trials"
              :key="trial.rate"
              data-testid="trial-card"
              class="chart-card gap-5"
              :aria-labelledby="`trial-${index}-title`"
            >
              <div class="flex flex-wrap items-baseline justify-between gap-x-4">
                <h3 :id="`trial-${index}-title`">{{ trial.rate }} breaths/min</h3>
                <p class="text-sm text-muted">{{ describeRhythm(trial) }}</p>
              </div>
              <p
                v-if="!trialAnalyses[index] && selectedSensorMode !== 'none'"
                class="rounded-xl bg-clay/8 p-3 text-sm text-sand"
              >
                This trial did not produce enough clean beats to score for you. Rate it by how it felt.
              </p>

              <div data-testid="comfort-rating">
                <p :id="`trial-${index}-comfort`" class="form-label">Comfort</p>
                <div
                  class="duration-strip !mt-0"
                  role="group"
                  :aria-labelledby="`trial-${index}-comfort`"
                  :aria-describedby="`trial-${index}-comfort-scale`"
                >
                  <button
                    v-for="rating in 5"
                    :key="rating"
                    type="button"
                    :aria-pressed="trial.comfortRating === rating"
                    @click="trial.comfortRating = rating"
                  >
                    {{ rating }}
                  </button>
                </div>
                <p
                  :id="`trial-${index}-comfort-scale`"
                  class="mt-1.5 flex justify-between gap-4 px-3 text-xs text-muted"
                >
                  <span>1 is uncomfortable</span> <span>5 is very comfortable</span>
                </p>
              </div>

              <div>
                <p :id="`trial-${index}-symptoms`" class="form-label">Symptoms</p>
                <div class="flex flex-wrap gap-2" role="group" :aria-labelledby="`trial-${index}-symptoms`">
                  <button
                    v-for="symptom in symptomOptions"
                    :key="symptom.value"
                    type="button"
                    class="choice-chip"
                    :aria-pressed="trial.symptoms.includes(symptom.value)"
                    @click="toggleSymptom(index, symptom.value)"
                  >
                    {{ symptom.label }}
                  </button>
                </div>
              </div>

              <button
                type="button"
                class="-my-2 flex items-center justify-between gap-3 text-left text-sm text-secondary"
                data-testid="trial-details-toggle"
                :aria-expanded="openDetails[index]"
                :aria-controls="`trial-${index}-details`"
                @click="openDetails[index] = !openDetails[index]"
              >
                Pulse response and notes
                <FlowIcon
                  name="chevron-down"
                  class="transition-transform"
                  :class="{ 'rotate-180': openDetails[index] }"
                />
              </button>
              <div v-if="openDetails[index]" :id="`trial-${index}-details`" class="space-y-5">
                <template v-if="trialAnalyses[index]">
                  <div v-if="resonanceValueAt(index)">
                    <HrOscillation
                      :hr-data="getHrDataForTrial(index)"
                      :inhale-seconds="trial.inhaleTime"
                      :exhale-seconds="trial.exhaleTime"
                    />
                    <MetricRows class="mt-3" :rows="responseRows(resonanceValueAt(index)!)" />
                  </div>
                  <p v-else class="rounded-xl bg-clay/8 p-3 text-sm text-sand">
                    Automatic breathing-response metrics were unavailable for this trial.
                  </p>
                </template>

                <div>
                  <p :id="`trial-${index}-amplitude`" class="form-label">Pulse swing with each breath</p>
                  <div class="duration-strip !mt-0" role="group" :aria-labelledby="`trial-${index}-amplitude`">
                    <button
                      v-for="opt in hrAmplitudeOptions"
                      :key="opt.value"
                      type="button"
                      :aria-pressed="trial.hrAmplitude === opt.value"
                      @click="trial.hrAmplitude = trial.hrAmplitude === opt.value ? undefined : opt.value"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                </div>

                <div>
                  <p :id="`trial-${index}-smoothness`" class="form-label">Shape of the pulse wave</p>
                  <div class="duration-strip !mt-0" role="group" :aria-labelledby="`trial-${index}-smoothness`">
                    <button
                      v-for="opt in smoothnessOptions"
                      :key="opt.value"
                      type="button"
                      :aria-pressed="trial.waveformSmoothness === opt.value"
                      @click="trial.waveformSmoothness = trial.waveformSmoothness === opt.value ? undefined : opt.value"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                </div>
                <p class="!mt-2 text-sm text-muted">
                  {{
                    selectedSensorMode === 'none'
                      ? 'Fill these in if you watched a heart rate monitor.'
                      : 'Filled in for you from trials with enough clean beats.'
                  }}
                </p>

                <div>
                  <label :for="`trial-${index}-notes`" class="form-label">Notes</label>
                  <textarea
                    :id="`trial-${index}-notes`"
                    v-model="trial.notes"
                    rows="2"
                    :maxlength="MAX_TRIAL_NOTES_LENGTH"
                    class="form-input resize-none"
                    placeholder="Anything you noticed"
                  ></textarea>
                </div>
              </div>
            </section>
          </template>

          <!-- ======================== RESULT PHASE ======================== -->
          <template v-else>
            <header class="text-center">
              <h2
                ref="phaseHeadingRef"
                data-assessment-phase-heading
                class="flow-heading"
                tabindex="-1"
                aria-live="polite"
              >
                {{ selectedRate === suggestedRate ? 'Suggested rate' : 'Your chosen rate' }}
              </h2>
              <p data-testid="selected-rate" class="mt-4 text-5xl font-semibold tracking-tight text-primary">
                {{ selectedRate
                }}<span class="text-xl font-normal tracking-normal text-secondary">&nbsp;breaths/min</span>
              </p>
              <p class="mt-1 text-secondary">{{ describeRhythm(selectedTrial) }}</p>
            </header>

            <div class="chart-card !py-1" role="group" aria-label="Practice rate">
              <button
                v-for="(trial, index) in trials"
                :key="trial.rate"
                type="button"
                class="choice-row"
                :disabled="isSavingResult"
                :aria-pressed="selectedRate === trial.rate"
                @click="chooseRate(trial.rate)"
              >
                <FlowIcon name="check" :class="{ invisible: selectedRate !== trial.rate }" />
                <span>
                  <b>{{ trial.rate }} breaths/min</b>
                  <span>{{ trialRatings[index] }}</span>
                </span>
                <span v-if="trial.rate === suggestedRate">Best match</span>
              </button>
            </div>

            <p class="text-sm text-secondary">
              The best match weighs comfort, symptoms, and pulse response. If two rates felt alike, practice with each
              and keep the easier one.
            </p>
            <button type="button" class="btn-ghost self-center" :disabled="isSavingResult" @click="phase = 'SCORING'">
              Edit ratings
            </button>
          </template>
        </div>
      </div>

      <div class="task-actions">
        <p v-if="isSensorTrial">This trial can’t pause while it records your pulse.</p>
        <p v-if="phase === 'SCORING' && !allTrialsRated">Rate comfort for all 5 trials to continue</p>
        <p v-if="phase === 'RESULT' && resultSaveError" class="!text-danger" role="alert">{{ resultSaveError }}</p>
        <button data-testid="cancel-btn" class="btn-secondary" :disabled="isSavingResult" @click="requestCancel">
          {{ phase !== 'RESULT' ? 'Cancel' : isResultUnsaved ? 'Close without saving' : 'Done' }}
        </button>
        <button
          v-if="phase === 'INTRO'"
          data-testid="start-btn"
          class="btn-primary"
          :disabled="isAssessmentStartPending"
          :aria-busy="isAssessmentStartPending"
          @click="startAssessment"
        >
          Start assessment
        </button>
        <button v-else-if="isPacedPhase && !isSensorTrial" class="btn-primary" @click="togglePause">
          {{ isPaused ? 'Resume' : 'Pause' }}
        </button>
        <button
          v-else-if="phase === 'SCORING'"
          class="btn-primary"
          :disabled="!allTrialsRated"
          @click="calculateResult"
        >
          See your result
        </button>
        <button
          v-else-if="phase === 'RESULT'"
          class="btn-primary"
          :disabled="isSavingResult"
          @click="isResultUnsaved ? saveResult() : saveAsRoutine()"
        >
          {{ isResultUnsaved ? 'Try again' : 'Save as routine' }}
        </button>
      </div>
    </div>

    <!-- ======================== CANCEL CONFIRMATION MODAL ======================== -->
    <div v-if="showCancelConfirm" class="flow-overlay z-[60]" @click.self="showCancelConfirm = false">
      <div
        ref="cancelDialogRef"
        data-testid="cancel-assessment-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="cancel-assessment-title"
        aria-describedby="cancel-assessment-description"
        tabindex="-1"
        class="flow-confirm flow-paper animate-scale-in"
      >
        <FlowIcon name="activity" class="confirm-icon text-danger" />
        <h3 id="cancel-assessment-title" class="mb-2">End the assessment?</h3>
        <p id="cancel-assessment-description" class="text-secondary">
          {{
            savedResult
              ? 'Your latest changes will be lost. The result saved earlier stays.'
              : 'Your progress so far will be lost.'
          }}
        </p>
        <div class="flow-actions">
          <button ref="cancelSafeActionRef" class="btn-secondary" @click="showCancelConfirm = false">Keep going</button>
          <button class="btn-danger" @click="confirmCancel">End assessment</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
export const RESONANCE_TRIAL_DURATION_SECONDS = 120;

interface AssessmentTrialTiming {
  readonly rate: number;
  readonly inhaleTime: number;
  readonly exhaleTime: number;
}

export function buildAssessmentTrials(
  trialTimings: readonly AssessmentTrialTiming[],
  durationSeconds = RESONANCE_TRIAL_DURATION_SECONDS
) {
  return trialTimings.map((trial) => ({
    ...trial,
    repetitions: Math.ceil(durationSeconds / (trial.inhaleTime + trial.exhaleTime)),
    symptoms: [],
  }));
}
</script>

<script setup lang="ts">
import FlowIcon from './FlowIcon.vue';
import { ref, reactive, computed, nextTick, onMounted, onUnmounted, watch } from 'vue';
import BreathingVisualizer from './BreathingVisualizer.vue';
import HrOscillation from './hrv/HrOscillation.vue';
import MetricRows from './hrv/MetricRows.vue';
import SignalQualityIndicator from './hrv/SignalQualityIndicator.vue';
import { useBreathingTimer } from '../composables/useBreathingTimer';
import { useHrvStorage } from '../composables/useHrvStorage';
import { useStorage } from '../composables/useStorage';
import { useAppLifecycle } from '../composables/useAppLifecycle';
import { useModalIsolation } from '../composables/useModalIsolation';
import {
  ASSESSMENT_TRIALS,
  DEFAULT_BREATHING_CONFIG,
  formatTime,
  analyzeHRV,
  finalizeMeasurement,
  MAX_TRIAL_NOTES_LENGTH,
  type BreathingConfig,
  type AssessmentTrial,
  type AssessmentConfig,
  type AssessmentSymptom,
  type HrAmplitude,
  type WaveformSmoothness,
  type IBISample,
  type HRVAnalysis,
  type ResonanceMetrics,
  type HeartRateEstimate,
  type SoundTheme,
} from '@breath-in-flow/shared';
import { getPulseSensors, isComputer, oneSensorNotice, type PulseSensor } from '../constants/pulseSensors';
import { ppgService } from '../services/ppgService';
import { scgService } from '../services/scgService';
import { sensorFusionService } from '../services/sensorFusion';
import type { FusedIBISample } from '../services/sensorFusion';
import {
  CAPTURE_TRIM,
  CAPTURE_PADDING_SECONDS,
  maximumTrialSeconds,
  MeasurementSession,
  type MeasurementStartOutcome,
} from '../services/measurementSession';
import { getPermissionDeniedMessage, requestSensorPermissions } from '../services/permissionService';
import { setScreenAwake } from '../services/screenWake';
import { soundService } from '../services/soundService';
import { ttsService } from '../services/ttsService';
import { findSuggestedRate } from '../utils/assessmentScoring';
import { breakBetweenParts, remainingPracticeTime } from '../utils/practiceSummary';
import { v4 as uuidv4 } from 'uuid';

// ======================== Props & Emits ========================

const props = defineProps<{
  soundEnabled?: boolean;
  soundTheme?: SoundTheme;
  ttsEnabled?: boolean;
  ttsVoice?: string;
}>();

const emit = defineEmits<{
  cancel: [];
  /** The assessment is saved, with the routine it was turned into, if any. */
  complete: [routine?: BreathingConfig];
}>();

// ======================== Types ========================

type AssessmentPhase = 'INTRO' | 'WARMUP' | 'TRIAL_BREATHING' | 'TRIAL_REST' | 'SCORING' | 'RESULT';
type SensorMode = PulseSensor | 'none';

// ======================== Sensor Mode ========================

const selectedSensorMode = ref<SensorMode>(isComputer() ? 'none' : 'camera');

const sensorModes = [
  ...getPulseSensors(),
  {
    value: 'none' as const,
    label: 'None',
    description: 'Rate each trial by how it feels, or by what your own heart rate monitor shows.',
    reminder: '',
  },
];
const activeSensor = computed(() => sensorModes.find((mode) => mode.value === selectedSensorMode.value)!);

// ======================== Scoring UI Options ========================

const symptomOptions: { value: AssessmentSymptom; label: string }[] = [
  { value: 'airHunger', label: 'Short of breath' },
  { value: 'dizziness', label: 'Dizzy' },
  { value: 'chestEffort', label: 'Chest effort' },
  { value: 'urgeToSigh', label: 'Urge to sigh' },
];

const hrAmplitudeOptions: { value: HrAmplitude; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

const smoothnessOptions: { value: WaveformSmoothness; label: string }[] = [
  { value: 'jagged', label: 'Jagged' },
  { value: 'somewhatSmooth', label: 'Fairly smooth' },
  { value: 'verySmooth', label: 'Very smooth' },
];

// ======================== Assessment State ========================

const phase = ref<AssessmentPhase>('INTRO');
const currentTrialIndex = ref(0);
const isPaused = ref(false);
const showCancelConfirm = ref(false);
const assessmentContentRef = ref<HTMLElement | null>(null);
const stepRef = ref<HTMLElement | null>(null);
const phaseHeadingRef = ref<HTMLElement | null>(null);
const cancelDialogRef = ref<HTMLElement | null>(null);
const cancelSafeActionRef = ref<HTMLElement | null>(null);

watch(phase, async () => {
  await nextTick();
  // Every step shares this scroll area. Without this, a step opens as far down as the last one was scrolled.
  if (stepRef.value) stepRef.value.scrollTop = 0;
  phaseHeadingRef.value?.focus();
});

useModalIsolation(cancelDialogRef, showCancelConfirm, {
  backgroundRef: assessmentContentRef,
  initialFocus: () => cancelSafeActionRef.value,
  onEscape: () => {
    showCancelConfirm.value = false;
  },
});

// Warmup config (user-adjustable on INTRO)
const assessmentConfig = reactive<AssessmentConfig>({
  warmupDurationSeconds: 120,
  warmupRate: 6.0,
  restDurationSeconds: 120,
});

// Build trials with computed repetitions
const trials = ref<AssessmentTrial[]>(buildAssessmentTrials(ASSESSMENT_TRIALS));

// Reactive timer config — mutated between phases
const timerConfig = reactive<BreathingConfig>({
  ...DEFAULT_BREATHING_CONFIG,
  name: 'Assessment',
  inhaleHoldTime: 0,
  exhaleHoldTime: 0,
  extendedHoldEnabled: false,
  secondExtendedHoldEnabled: false,
  targetSets: 1,
  soundEnabled: props.soundEnabled ?? true,
  soundTheme: props.soundTheme ?? 'wood',
  ttsEnabled: props.ttsEnabled ?? false,
  ttsVoice: props.ttsVoice,
});

function syncAudioPreferences() {
  timerConfig.soundEnabled = props.soundEnabled ?? true;
  timerConfig.soundTheme = props.soundTheme ?? 'wood';
  timerConfig.ttsEnabled = props.ttsEnabled ?? false;
  timerConfig.ttsVoice = props.ttsVoice;
  soundService.setEnabled(timerConfig.soundEnabled);
  soundService.setTheme(timerConfig.soundTheme);
  ttsService.setEnabled(timerConfig.ttsEnabled);
  ttsService.setVoiceByUri(timerConfig.ttsVoice ?? '');
}

onMounted(syncAudioPreferences);
watch(() => [props.soundEnabled, props.soundTheme, props.ttsEnabled, props.ttsVoice], syncAudioPreferences);

function previewAssessmentAudio() {
  if (timerConfig.ttsEnabled) void ttsService.speak('Full Breath In');
  else soundService.playPhaseCue();
}

const timer = useBreathingTimer(timerConfig, {
  onPhaseChange: (breathingPhase, state) => {
    if (phase.value !== 'WARMUP' && phase.value !== 'TRIAL_BREATHING') return;
    // The timer pauses itself only after a sleep or suspension, which breaks the trial.
    if (breathingPhase === 'PAUSED' && !isPaused.value) {
      interruptAssessment();
      return;
    }
    if (breathingPhase !== 'INHALE' && breathingPhase !== 'EXHALE') return;

    if (timerConfig.ttsEnabled) {
      const phrase = breathingPhase === 'INHALE' ? 'Full Breath In' : 'Full Breath Out';
      void ttsService.speak(phrase, { targetDurationSeconds: state.currentTime });
    }
  },
  onSessionComplete: () => handlePhaseComplete(),
});

const restTimeRemaining = ref(120);
let restIntervalId: ReturnType<typeof setInterval> | null = null;

// ======================== Sensor / IBI State ========================

const currentTrialIBIs = ref<IBISample[]>([]);
const trialAnalyses = ref<(HRVAnalysis | null)[]>([null, null, null, null, null]);
const sensorQuality = ref(0);
const sensorStatusMessage = ref('');
const trialSeconds = ref(0);
const acquiring = ref(true);
const isFinishingTrialData = computed(
  () => trialSeconds.value >= RESONANCE_TRIAL_DURATION_SECONDS - CAPTURE_PADDING_SECONDS
);
// This trial's sensor never started or has stopped, so the trial goes on without it.
const sensorIsOff = ref(false);
let measurementSession: MeasurementSession | null = null;
let sensorTrialCompletionStarted = false;
// When each trial's first paced breath began, on the clock that times the beats.
const pacingStartedAt: number[] = [];

// Trials with their pulse response and notes open while scoring
const openDetails = reactive<boolean[]>([false, false, false, false, false]);

// ======================== Computed ========================

const currentTrial = computed(() => trials.value[currentTrialIndex.value]);

const isBreathingPhase = computed(() => phase.value === 'WARMUP' || phase.value === 'TRIAL_BREATHING');
const isPacedPhase = computed(() => isBreathingPhase.value || phase.value === 'TRIAL_REST');
const isSensorTrial = computed(
  () => phase.value === 'TRIAL_BREATHING' && selectedSensorMode.value !== 'none' && !sensorIsOff.value
);

const finishedTrials = computed(() => currentTrialIndex.value + (phase.value === 'TRIAL_REST' ? 1 : 0));

function describeRhythm({ inhaleTime, exhaleTime }: { inhaleTime: number; exhaleTime: number }): string {
  return `${inhaleTime}s in · ${exhaleTime}s out`;
}

const phaseHeaderText = computed(() => {
  if (phase.value === 'WARMUP') return 'Warm-up';
  if (phase.value === 'TRIAL_REST') return 'Rest quietly';
  return `Trial ${currentTrialIndex.value + 1} of ${trials.value.length}`;
});
const phaseDetailText = computed(() => {
  if (phase.value === 'TRIAL_REST') {
    const next = currentTrialIndex.value + 1;
    return `Next: trial ${next + 1} of ${trials.value.length}, at ${trials.value[next]?.rate} breaths/min`;
  }
  const rate = phase.value === 'WARMUP' ? assessmentConfig.warmupRate : currentTrial.value.rate;
  return breakBetweenParts(`${rate} breaths/min · ${describeRhythm(timerConfig)}`);
});

// A trial with a sensor breathes on past its two minutes until it has enough clean beats.
const timeLeft = computed(() => {
  if (isSensorTrial.value) return formatTime(RESONANCE_TRIAL_DURATION_SECONDS - trialSeconds.value);
  const repetitions = phase.value === 'WARMUP' ? timerConfig.repetitions : currentTrial.value.repetitions;
  if (!timer.isRunning.value || timer.currentRepetition.value > repetitions) return null;
  return remainingPracticeTime(
    { ...timerConfig, repetitions },
    timer.pausedPhase.value ?? timer.phase.value,
    timer.currentRepetition.value,
    timer.currentTime.value
  );
});

const allTrialsRated = computed(() => trials.value.every((t) => t.comfortRating != null));

const suggestedRate = computed(() => findSuggestedRate(trials.value));
const trialRatings = computed(() =>
  trials.value.map(({ comfortRating, symptoms, hrAmplitude, waveformSmoothness }) => {
    const swing = hrAmplitudeOptions.find(({ value }) => value === hrAmplitude);
    const shape = smoothnessOptions.find(({ value }) => value === waveformSmoothness);
    const parts = [
      `Comfort ${comfortRating ?? 0} of 5`,
      symptoms.length && `${symptoms.length} ${symptoms.length === 1 ? 'symptom' : 'symptoms'}`,
      swing && `${swing.label.toLowerCase()} pulse swing`,
      shape && `${shape.label.toLowerCase()} wave`,
    ];
    return breakBetweenParts(parts.filter(Boolean).join(' · '));
  })
);

// ======================== HRV Helpers ========================

function getHrDataForTrial(index: number) {
  const analysis = trialAnalyses.value[index];
  if (!analysis) return [];
  const { timestamps, instantaneousHR } = analysis.raw;
  return timestamps.map((timestamp, beat) => ({
    time: (timestamp - pacingStartedAt[index]) / 1_000,
    hr: instantaneousHR[beat],
  }));
}

function responseRows(response: ResonanceMetrics) {
  return [
    { label: 'Pulse swing', hint: 'Low to high', value: `${response.peakToTroughAmplitude.toFixed(1)} BPM` },
    { label: 'Smoothness', hint: '0 to 1', value: response.waveformSmoothness.toFixed(2) },
    {
      label: 'LF peak share',
      hint: 'How much of the rhythm sits at one rate',
      value: `${response.lfPeakAmplitude.toFixed(1)}%`,
    },
  ];
}

function resonanceValueAt(index: number): ResonanceMetrics | null {
  const resonance = trialAnalyses.value[index]?.resonance;
  return resonance?.available ? resonance.value : null;
}

function autoPopulateScoring() {
  for (let i = 0; i < trials.value.length; i++) {
    const analysis = trialAnalyses.value[i];
    if (!analysis) continue;

    if (!analysis.resonance.available) continue;

    const trial = trials.value[i];
    const amp = analysis.resonance.value.peakToTroughAmplitude;
    const smooth = analysis.resonance.value.waveformSmoothness;

    // Map amplitude to category
    if (amp >= 15) trial.hrAmplitude = 'large';
    else if (amp >= 5) trial.hrAmplitude = 'medium';
    else trial.hrAmplitude = 'small';

    // Map smoothness to category
    if (smooth >= 0.7) trial.waveformSmoothness = 'verySmooth';
    else if (smooth >= 0.3) trial.waveformSmoothness = 'somewhatSmooth';
    else trial.waveformSmoothness = 'jagged';
  }
}

// ======================== Sensor Start/Stop ========================

function continueWithoutSensor(reason: string) {
  sensorIsOff.value = true;
  timerConfig.repetitions = currentTrial.value.repetitions;
  sensorStatusMessage.value = `${reason} Keep breathing with the guide, and rate this trial by how it felt.`;
}

async function startSensor(): Promise<MeasurementStartOutcome> {
  if (selectedSensorMode.value === 'none') return { ok: true };

  currentTrialIBIs.value = [];
  sensorQuality.value = 0;
  sensorStatusMessage.value = '';
  measurementSession = new MeasurementSession({
    protocol: 'resonance-trial',
    onElapsed: () => {
      if (!isSensorTrial.value || !measurementSession) return;
      const progress = measurementSession.captureProgress(RESONANCE_TRIAL_DURATION_SECONDS);
      trialSeconds.value = progress.analyzedSeconds;
      if (progress.done) completeCurrentTrial();
    },
    onStateChange: (state) => {
      acquiring.value = state === 'acquiring';
      if (state === 'no-data') {
        continueWithoutSensor(measurementSession?.getResult().errorMessage ?? 'No heartbeat was detected.');
        if (selectedSensorMode.value === 'dual') sensorFusionService.reset();
      }
    },
  });

  const onError = (error: Error) => measurementSession?.reportSensorError(error);
  if (selectedSensorMode.value === 'dual') {
    sensorFusionService.reset();
    sensorFusionService.setCallbacks({
      onFusedIBI: (sample: FusedIBISample) => measurementSession?.addDetectedSample(sample),
      onQualityChange: (q: number) => {
        sensorQuality.value = q;
      },
    });

    const ppgCallbacks = {
      onIBI: (sample: IBISample) => sensorFusionService.addPPGSample(sample),
      onHeartRateEstimate: (estimate: HeartRateEstimate) => measurementSession?.addHeartRateEstimate(estimate),
      onQualityChange: (q: number) => sensorFusionService.setSourceQuality('ppg', q),
      onError,
    };
    scgService.setCallbacks({
      onIBI: (sample) => sensorFusionService.addSCGSample(sample),
      onHeartRateEstimate: (estimate) => measurementSession?.addHeartRateEstimate(estimate),
      onQualityChange: (q) => sensorFusionService.setSourceQuality('scg', q),
      onError,
    });
    return measurementSession.start({
      ppg: {
        start: () => ppgService.start(ppgCallbacks),
        stop: () => ppgService.stop(),
      },
      scg: {
        start: () => scgService.start(),
        stop: () => scgService.stop(),
      },
    });
  } else {
    const callbacks = {
      onIBI: (sample: IBISample) => measurementSession?.addDetectedSample(sample),
      onHeartRateEstimate: (estimate: HeartRateEstimate) => measurementSession?.addHeartRateEstimate(estimate),
      onQualityChange: (q: number) => {
        sensorQuality.value = q;
      },
      onError,
    };

    if (selectedSensorMode.value === 'camera') {
      return measurementSession.start({
        ppg: {
          start: () => ppgService.start(callbacks),
          stop: () => ppgService.stop(),
        },
      });
    } else {
      scgService.setCallbacks(callbacks);
      return measurementSession.start({
        scg: {
          start: () => scgService.start(),
          stop: () => scgService.stop(),
        },
      });
    }
  }
}

function stopSensorAndAnalyze() {
  if (selectedSensorMode.value === 'none') return;

  if (selectedSensorMode.value === 'dual') sensorFusionService.reset();
  const finalized = finalizeMeasurement(measurementSession?.getResult().samples ?? [], 'resonance-trial', CAPTURE_TRIM);
  const sessionResult = measurementSession?.stop(finalized.samples);
  measurementSession = null;
  currentTrialIBIs.value = sessionResult?.samples ?? [];

  // Analyze collected IBI data
  if (sessionResult?.eligibility?.eligible && currentTrialIBIs.value.length >= 10) {
    const trial = trials.value[currentTrialIndex.value];
    trialAnalyses.value[currentTrialIndex.value] = analyzeHRV(
      {
        samples: currentTrialIBIs.value,
        analyzedDurationSeconds: finalized.analyzedDurationSeconds,
        eligibility: sessionResult.eligibility,
      },
      trial.rate
    );
  } else if (sensorIsOff.value || sessionResult?.eligibility?.eligible === false) {
    sensorStatusMessage.value =
      'That trial did not produce enough clean beats to score for you. Check the sensor before the next one, and rate it by how it felt.';
  }
}

// ======================== Phase Transitions ========================

const ASSESSMENT_INTERRUPTION_MESSAGE =
  'Assessment interrupted when the app became inactive. Return to setup and restart when ready.';
const isAssessmentStartPending = ref(false);
let appIsActive = true;
let assessmentStartGeneration = 0;
let assessmentLifecycleGeneration = 0;
let assessmentUnmounted = false;

async function startAssessment() {
  const generation = ++assessmentStartGeneration;
  const lifecycleAtStart = assessmentLifecycleGeneration;
  isAssessmentStartPending.value = true;

  try {
    ttsService.stop();
    sensorStatusMessage.value = '';
    if (selectedSensorMode.value !== 'none') {
      const permissions = await requestSensorPermissions(selectedSensorMode.value);
      if (generation !== assessmentStartGeneration) return;
      if (lifecycleAtStart !== assessmentLifecycleGeneration || !appIsActive) {
        if (!assessmentUnmounted) sensorStatusMessage.value = ASSESSMENT_INTERRUPTION_MESSAGE;
        return;
      }

      const permissionMessage = getPermissionDeniedMessage(permissions);
      if (permissionMessage) {
        sensorStatusMessage.value = permissionMessage;
        return;
      }
    }

    if (generation !== assessmentStartGeneration) return;
    if (lifecycleAtStart !== assessmentLifecycleGeneration || !appIsActive) {
      if (!assessmentUnmounted) sensorStatusMessage.value = ASSESSMENT_INTERRUPTION_MESSAGE;
      return;
    }

    void setScreenAwake(true);
    const warmupTrial = ASSESSMENT_TRIALS.find((t) => t.rate === assessmentConfig.warmupRate) ?? ASSESSMENT_TRIALS[1];
    const warmupReps = Math.ceil(
      assessmentConfig.warmupDurationSeconds / (warmupTrial.inhaleTime + warmupTrial.exhaleTime)
    );
    timerConfig.inhaleTime = warmupTrial.inhaleTime;
    timerConfig.exhaleTime = warmupTrial.exhaleTime;
    timerConfig.repetitions = warmupReps;
    syncAudioPreferences();
    phase.value = 'WARMUP';
    timer.start();
  } finally {
    if (generation === assessmentStartGeneration) isAssessmentStartPending.value = false;
  }
}

function handlePhaseComplete() {
  timer.stop();
  if (phase.value === 'WARMUP') {
    startTrial(0);
  } else if (phase.value === 'TRIAL_BREATHING') {
    completeCurrentTrial();
  }
}

function completeCurrentTrial() {
  if (phase.value !== 'TRIAL_BREATHING' || sensorTrialCompletionStarted) return;
  sensorTrialCompletionStarted = true;
  timer.stop();
  stopSensorAndAnalyze();
  trialSeconds.value = 0;

  if (currentTrialIndex.value < 4) {
    startRest();
  } else {
    void setScreenAwake(false);
    autoPopulateScoring();
    phase.value = 'SCORING';
  }
}

async function startTrial(index: number) {
  currentTrialIndex.value = index;
  const trial = trials.value[index];
  sensorTrialCompletionStarted = false;
  trialSeconds.value = 0;
  sensorIsOff.value = false;
  isPaused.value = false;
  timerConfig.inhaleTime = trial.inhaleTime;
  timerConfig.exhaleTime = trial.exhaleTime;
  timerConfig.repetitions =
    selectedSensorMode.value === 'none'
      ? trial.repetitions
      : Math.ceil(maximumTrialSeconds(RESONANCE_TRIAL_DURATION_SECONDS) / (trial.inhaleTime + trial.exhaleTime));
  phase.value = 'TRIAL_BREATHING';

  // Start sensor for IBI collection
  const outcome = await startSensor();
  if (!appIsActive || phase.value !== 'TRIAL_BREATHING') return;

  if (!outcome.ok) {
    continueWithoutSensor(outcome.message ?? 'The sensor could not start.');
  } else if (outcome.degradedSources?.length) {
    sensorStatusMessage.value = oneSensorNotice(outcome.degradedSources);
  }

  pacingStartedAt[index] = performance.now();
  timer.start();
}

function startRest() {
  phase.value = 'TRIAL_REST';
  restTimeRemaining.value = assessmentConfig.restDurationSeconds;
  if (timerConfig.ttsEnabled) void ttsService.speak('Rest quietly');
  restIntervalId = setInterval(() => {
    if (isPaused.value) return;
    restTimeRemaining.value -= 1;
    if (restTimeRemaining.value <= 0) {
      clearRestInterval();
      startTrial(currentTrialIndex.value + 1);
    }
  }, 1000);
}

function clearRestInterval() {
  if (restIntervalId) {
    clearInterval(restIntervalId);
    restIntervalId = null;
  }
}

// ======================== Pause / Cancel ========================

function togglePause() {
  if (isSensorTrial.value) return;
  if (isPaused.value) {
    isPaused.value = false;
    if (isBreathingPhase.value) timer.resume();
  } else {
    isPaused.value = true;
    ttsService.stop();
    if (isBreathingPhase.value) timer.pause();
  }
}

function requestCancel() {
  // Leaving mid-save could still create the preset after the dialog is gone.
  if (isSavingResult.value) return;
  if (phase.value === 'INTRO') {
    emit('cancel');
    return;
  }
  // Everything here is saved, so nothing is lost by leaving.
  if (savedResult.value === currentResult()) {
    emit('complete');
    return;
  }
  if (phase.value === 'RESULT' && !isResultUnsaved.value) {
    void saveResult().then((saved) => saved && emit('complete'));
    return;
  }
  showCancelConfirm.value = true;
}

function confirmCancel() {
  timer.stop();
  ttsService.stop();
  clearRestInterval();
  void setScreenAwake(false);
  if (selectedSensorMode.value === 'dual') sensorFusionService.reset();
  measurementSession?.interrupt('Assessment cancelled before completion.');
  measurementSession = null;
  showCancelConfirm.value = false;
  emit('cancel');
}

function interruptAssessment() {
  if (phase.value !== 'WARMUP' && phase.value !== 'TRIAL_BREATHING' && phase.value !== 'TRIAL_REST') {
    return;
  }

  timer.stop();
  ttsService.stop();
  clearRestInterval();
  void setScreenAwake(false);
  if (selectedSensorMode.value === 'dual') sensorFusionService.reset();
  measurementSession?.interrupt(ASSESSMENT_INTERRUPTION_MESSAGE);
  measurementSession = null;
  currentTrialIBIs.value = [];
  trialAnalyses.value = [null, null, null, null, null];
  sensorQuality.value = 0;
  isPaused.value = false;
  showCancelConfirm.value = false;
  phase.value = 'INTRO';
  sensorStatusMessage.value = ASSESSMENT_INTERRUPTION_MESSAGE;
}

useAppLifecycle({
  onInactive: () => {
    appIsActive = false;
    assessmentLifecycleGeneration += 1;
    assessmentStartGeneration += 1;
    if (isAssessmentStartPending.value) {
      sensorStatusMessage.value = ASSESSMENT_INTERRUPTION_MESSAGE;
    }
    isAssessmentStartPending.value = false;
    interruptAssessment();
  },
  onActive: () => {
    appIsActive = true;
  },
});

// ======================== Scoring Helpers ========================

function toggleSymptom(trialIndex: number, symptom: AssessmentSymptom) {
  const trial = trials.value[trialIndex];
  const idx = trial.symptoms.indexOf(symptom);
  if (idx >= 0) {
    trial.symptoms.splice(idx, 1);
  } else {
    trial.symptoms.push(symptom);
  }
}

// ======================== Result & Save ========================

const storage = useStorage();
const hrvStorage = useHrvStorage();
const selectedRate = ref<number>(5.5);
const selectedTrial = computed(() => trials.value.find((trial) => trial.rate === selectedRate.value)!);
const resultSaveError = ref('');
const isSavingResult = ref(false);
// The last save of the assessment itself failed.
const isResultUnsaved = ref(false);
// The ratings and rate in the saved copy, to tell whether leaving would lose any.
const savedResult = ref('');
const currentResult = () => JSON.stringify([trials.value, selectedRate.value]);
// One ID for the whole assessment, so saving it again replaces the earlier copy.
const assessmentId = uuidv4();
let assessedAt: Date | undefined;

function calculateResult() {
  chooseRate(suggestedRate.value);
  phase.value = 'RESULT';
  // Closing the app here should not cost 25 minutes of trials. The buttons need not wait for it.
  void storeResult();
}

function chooseRate(rate: number) {
  selectedRate.value = rate;
  resultSaveError.value = '';
  isResultUnsaved.value = false;
}

async function saveAssessment(routine?: BreathingConfig) {
  assessedAt ??= new Date();
  const result = currentResult();
  await hrvStorage.saveAssessment({
    id: assessmentId,
    trials: trials.value,
    selectedRate: selectedRate.value,
    completedAt: assessedAt,
    config: { ...assessmentConfig },
    ...(routine?.id ? { createdPresetId: routine.id, generatedPresetRevision: routine.updatedAt?.getTime() } : {}),
  });
  savedResult.value = result;
}

async function storeResult(): Promise<boolean> {
  resultSaveError.value = '';
  let saved = true;
  try {
    if (savedResult.value !== currentResult()) await saveAssessment();
  } catch {
    saved = false;
  }
  isResultUnsaved.value = !saved;
  resultSaveError.value = saved ? '' : 'Your assessment could not be saved. Please try again.';
  return saved;
}

async function saveResult(): Promise<boolean> {
  isSavingResult.value = true;
  const saved = await storeResult();
  isSavingResult.value = false;
  return saved;
}

async function saveAsRoutine() {
  if (isSavingResult.value) return;
  isSavingResult.value = true;
  // The assessment comes first, because it can't be made again as easily as its routine.
  if (await storeResult()) await storeRoutine();
  isSavingResult.value = false;
}

const routineName = (rate: number) => `My Resonance Frequency \u2014 ${rate} breaths/min`;

// A link identifies which routine we wrote. Only a matching revision says we still own the settings.
async function findEarlierRoutine(): Promise<BreathingConfig | undefined> {
  for (const { createdPresetId, selectedRate: rate, generatedPresetRevision } of await hrvStorage.getAssessments()) {
    const routine = createdPresetId ? storage.getConfig(createdPresetId) : undefined;
    if (!routine || routine.name !== routineName(rate)) continue;
    if (generatedPresetRevision !== undefined) {
      if (generatedPresetRevision === routine.updatedAt?.getTime()) return routine;
      continue;
    }
    // Legacy assessments saved only a link. Preserve every setting unless the generated values still match.
    const timing = ASSESSMENT_TRIALS.find((trial) => trial.rate === rate);
    if (timing) {
      const expected = routineSettings(timing);
      const keys = Object.keys(expected) as (keyof typeof expected)[];
      if (keys.every((key) => expected[key] === routine[key])) return routine;
    }
  }
  return undefined;
}

// The routine from an earlier try, whose link to the assessment failed.
let savedRoutine: BreathingConfig | undefined;
function findSavedRoutine({ id, updatedAt }: BreathingConfig): BreathingConfig | undefined {
  const routine = storage.getConfig(id!);
  // One that another window has changed since then belongs to the person too.
  return Number(routine?.updatedAt) === Number(updatedAt) ? routine : undefined;
}

function routineSettings(selected: AssessmentTrialTiming) {
  return {
    ...DEFAULT_BREATHING_CONFIG,
    name: routineName(selected.rate),
    inhaleTime: selected.inhaleTime,
    exhaleTime: selected.exhaleTime,
    inhaleHoldTime: 0,
    exhaleHoldTime: 0,
    repetitions: Math.round(600 / (selected.inhaleTime + selected.exhaleTime)),
    targetSets: 0,
    extendedHoldEnabled: false,
    secondExtendedHoldEnabled: false,
    soundEnabled: props.soundEnabled ?? true,
    soundTheme: props.soundTheme ?? 'wood',
    ttsEnabled: props.ttsEnabled ?? false,
    ttsVoice: props.ttsVoice,
  };
}

async function storeRoutine() {
  const routineInput = routineSettings(selectedTrial.value);
  let problem = 'Your assessment was saved, but the practice routine could not be saved. Please try again.';
  try {
    const existing = savedRoutine ? findSavedRoutine(savedRoutine) : await findEarlierRoutine();
    // The revision can change before this tab receives a storage event.
    const updated = existing?.id ? storage.updateConfig(existing.id, routineInput, existing) : undefined;
    const routine = updated ?? storage.createConfig(routineInput);
    if (!routine?.id) throw new Error('Routine unavailable after saving');
    savedRoutine = routine;

    problem = 'Your routine was saved, but it could not be linked to the assessment. Please try again.';
    await saveAssessment(routine);
    emit('complete', routine);
  } catch {
    resultSaveError.value = problem;
  }
}

defineExpose({ requestCancel });

// ======================== Cleanup ========================

onUnmounted(() => {
  assessmentUnmounted = true;
  appIsActive = false;
  assessmentLifecycleGeneration += 1;
  assessmentStartGeneration += 1;
  timer.stop();
  ttsService.stop();
  ttsService.setEnabled(false);
  clearRestInterval();
  void setScreenAwake(false);
  if (selectedSensorMode.value === 'dual') sensorFusionService.reset();
  measurementSession?.interrupt('Assessment closed before completion.');
  measurementSession = null;
});
</script>
