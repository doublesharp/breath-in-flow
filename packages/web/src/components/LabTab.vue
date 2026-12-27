<template>
  <div class="mx-auto max-w-4xl space-y-8">
    <div class="page-heading"><h2 class="page-title">Pulse Variability</h2></div>

    <section class="chart-card" aria-labelledby="take-reading-title">
      <h3 id="take-reading-title">Take a reading</h3>
      <div
        v-if="pulseSensors.length > 1"
        ref="sensorSelectionRef"
        class="duration-strip !mt-4 sm:max-w-sm"
        data-testid="sensor-selection"
        role="group"
        aria-label="Pulse sensor"
      >
        <button
          v-for="sensor in pulseSensors"
          :key="sensor.value"
          type="button"
          :data-testid="`sensor-${sensor.value}`"
          :aria-pressed="selectedSensor === sensor.value"
          @click="selectedSensor = sensor.value"
        >
          {{ sensor.label }}
        </button>
      </div>
      <p data-testid="sensor-description" class="mt-3 text-sm text-muted">{{ activeSensor.description }}</p>

      <div
        v-if="permissionError"
        ref="recoveryRef"
        data-testid="measurement-problem"
        class="relative mt-4 rounded-xl border border-clay/25 bg-clay/10 p-4"
        role="alert"
      >
        <p class="text-sm text-primary" :class="{ 'pr-8': showRecoveryActions }">{{ permissionError }}</p>
        <div v-if="showRecoveryActions" class="mt-3 flex flex-wrap gap-2">
          <button class="btn-primary" @click="retryMeasurement">Try again</button>
          <button v-if="pulseSensors.length > 1" class="btn-secondary" @click="chooseAnotherSensor">
            Change sensor
          </button>
          <button class="btn-ghost absolute top-1 right-1 size-11 p-0" aria-label="Dismiss" @click="dismissRecovery">
            <FlowIcon name="x" />
          </button>
        </div>
      </div>

      <div class="mt-4">
        <button
          v-for="protocol in protocols"
          :key="protocol.id"
          type="button"
          class="choice-row"
          :data-testid="`protocol-${protocol.id}`"
          @click="showPrepScreen(protocol)"
        >
          <FlowIcon :name="protocol.icon" />
          <span>
            <b>{{ protocol.name }}</b>
            <span :data-testid="`protocol-description-${protocol.id}`">{{ protocol.description }}</span>
          </span>
          <span class="tabular-nums">{{ protocol.duration / 60 }} min</span>
          <FlowIcon name="chevron-right" />
        </button>
        <button type="button" class="choice-row" data-testid="protocol-freeform" @click="showPrepScreen(null)">
          <FlowIcon name="infinity" />
          <span>
            <b>Freeform</b>
            <span>Runs until you stop it</span>
          </span>
          <span>1 min or more</span>
          <FlowIcon name="chevron-right" />
        </button>
      </div>
    </section>

    <!-- Preparation -->
    <Teleport to="body">
      <div
        v-if="showPrep"
        ref="prepDialogRef"
        data-testid="prep-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pulse-prep-dialog-title"
        tabindex="-1"
        class="task-dialog"
      >
        <div data-testid="prep-content" :inert="isStartPending || undefined" class="task-body">
          <div class="mx-auto flex min-h-full max-w-md flex-col justify-center gap-6 py-6">
            <header class="text-center">
              <FlowIcon :name="prepProtocol?.icon ?? 'infinity'" class="mx-auto mb-3 size-9 text-sage" />
              <h2 id="pulse-prep-dialog-title" class="flow-heading">
                {{ prepProtocol?.name || 'Freeform' }}
              </h2>
              <p class="mt-1 text-secondary">{{ prepProtocol?.description ?? 'Runs until you stop it' }}</p>
            </header>

            <div v-if="prepProtocol">
              <div class="flex items-baseline justify-between">
                <label for="measurement-duration" class="text-sm text-secondary">Length</label>
                <span class="text-lg font-semibold text-primary">{{ formatDuration(customDuration) }}</span>
              </div>
              <input
                id="measurement-duration"
                v-model.number="customDuration"
                data-testid="measurement-duration"
                type="range"
                :min="minimumProtocolDuration"
                :max="maximumProtocolDuration"
                step="30"
                aria-describedby="measurement-duration-note"
                :aria-valuetext="formatDuration(customDuration)"
                class="w-full"
                :style="{ '--filled': `${durationFilled}%` }"
              />
              <p id="measurement-duration-note" class="text-sm text-muted">
                Allow about {{ formatDuration(customDuration + CAPTURE_PADDING_SECONDS) }} after the first beat for the
                signal to settle and the reading to finish.
              </p>
            </div>

            <div class="rounded-2xl border border-line-subtle bg-surface-inset p-5">
              <h3 class="font-semibold text-primary">For a good reading</h3>
              <ol class="mt-3 list-decimal space-y-2 pl-5 text-secondary marker:text-sage">
                <li v-for="step in activeSensor.steps" :key="step">{{ step }}</li>
              </ol>
            </div>

            <div
              v-if="selectedSensor !== 'accelerometer' && (!onComputer || availableCameras.length > 1)"
              class="space-y-4"
            >
              <div v-if="availableCameras.length > 1">
                <label for="measurement-camera" class="form-label">Camera</label>
                <select id="measurement-camera" v-model="selectedCameraId" class="form-select">
                  <option value="">{{ onComputer ? 'Default' : 'Default (rear)' }}</option>
                  <option v-for="camera in availableCameras" :key="camera.deviceId" :value="camera.deviceId">
                    {{ camera.label }}
                  </option>
                </select>
              </div>
              <SwitchRow v-if="!onComputer" v-model="useTorch">Use the flash</SwitchRow>
            </div>

            <p
              v-if="permissionError"
              class="rounded-xl border border-terracotta/30 bg-terracotta/10 p-3 text-sm text-danger"
              role="alert"
            >
              {{ permissionError }}
            </p>
          </div>
        </div>

        <div data-testid="prep-actions" class="task-actions">
          <button class="btn-secondary" @click="cancelPendingStart">Cancel</button>
          <button class="btn-primary" :disabled="isStartPending" :aria-busy="isStartPending" @click="confirmStart">
            Start
          </button>
        </div>
      </div>
    </Teleport>

    <!-- Measuring, then its result. A saved result opens here too. -->
    <Teleport to="body">
      <div
        v-if="isMeasuring || showResults"
        ref="measurementDialogRef"
        data-testid="measurement-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pulse-measurement-dialog-title"
        tabindex="-1"
        class="task-dialog"
      >
        <template v-if="isMeasuring">
          <div class="task-body">
            <div class="mx-auto max-w-3xl space-y-5 py-4">
              <h2
                id="pulse-measurement-dialog-title"
                ref="measurementPhaseHeadingRef"
                data-testid="measurement-phase-heading"
                class="sr-only"
                tabindex="-1"
                aria-live="polite"
              >
                Pulse variability measurement in progress
              </h2>
              <div>
                <div class="flex min-h-14 items-center justify-between gap-4">
                  <div>
                    <p class="text-sm text-secondary">{{ selectedProtocol?.name ?? 'Freeform' }}</p>
                    <p class="text-2xl font-semibold text-primary tabular-nums">
                      {{ formatTimer(selectedProtocol ? analyzedSeconds : elapsedSeconds) }}
                      <span v-if="selectedProtocol" class="text-base font-normal text-muted"
                        >/ {{ formatTimer(customDuration) }}</span
                      >
                    </p>
                  </div>
                  <SignalQualityIndicator
                    inline
                    :quality="sensorQuality"
                    :sensor-type="selectedSensor === 'accelerometer' ? 'scg' : 'ppg'"
                  />
                </div>
                <div v-if="selectedProtocol" class="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-raised">
                  <div
                    data-testid="measurement-progress"
                    class="h-full rounded-full bg-sage transition-all duration-1000"
                    :style="{ width: `${Math.min(100, (analyzedSeconds / customDuration) * 100)}%` }"
                  />
                </div>
              </div>

              <p v-if="selectedProtocol && !analyzedSeconds && hrDataPoints.length" role="status" class="text-sage">
                {{ acquiring ? 'Waiting for a pulse' : 'Letting the signal settle' }}
              </p>
              <p class="text-secondary">{{ activeSensor.reminder }}</p>
              <p
                v-if="measurementNotice"
                class="rounded-xl border border-clay/25 bg-clay/10 p-3 text-sm text-sand"
                role="status"
              >
                {{ measurementNotice }}
              </p>

              <HrTachogram
                v-if="hrDataPoints.length > 0"
                :hr-data="hrDataPoints"
                :duration="Math.min(60, Math.max(15, elapsedSeconds))"
              />
              <p
                v-else
                class="flex h-36 items-center justify-center rounded-xl bg-surface-inset p-4 text-center text-secondary"
                role="status"
              >
                {{ signalGuidance }}
              </p>

              <figure>
                <figcaption class="mb-2 flex items-baseline justify-between gap-4 text-sm text-secondary">
                  Sensor signal
                  <span class="inline-flex items-center gap-2 text-xs text-muted">
                    <span class="size-1.5 rounded-full bg-clay" aria-hidden="true" />
                    Beat
                  </span>
                </figcaption>
                <div class="h-24 rounded-xl bg-surface-inset">
                  <canvas
                    ref="rawSignalCanvas"
                    class="h-full w-full"
                    role="img"
                    aria-label="Live sensor signal with each detected beat marked"
                  />
                </div>
              </figure>

              <template v-if="debugControlsEnabled">
                <button class="w-full text-center text-xs text-muted" @click="showDebug = !showDebug">
                  {{ showDebug ? 'Hide' : 'Show' }} Debug
                </button>
                <div
                  v-if="showDebug"
                  class="max-h-32 space-y-px overflow-y-auto rounded-lg border border-line-subtle bg-black/50 p-2 font-mono text-xs text-muted"
                >
                  <div v-for="(line, i) in debugLog" :key="i">{{ line }}</div>
                </div>
              </template>
            </div>
          </div>
          <div class="task-actions">
            <p v-if="leaveHint" data-testid="leave-hint" role="status">{{ leaveHint }}</p>
            <button :class="selectedProtocol ? 'btn-secondary' : 'btn-primary'" @click="stopMeasurement">
              Stop measurement
            </button>
          </div>
        </template>

        <template v-else-if="currentAnalysis">
          <div class="task-body">
            <div class="mx-auto max-w-3xl space-y-4 py-5">
              <header>
                <h2
                  id="pulse-measurement-dialog-title"
                  ref="measurementPhaseHeadingRef"
                  data-testid="measurement-phase-heading"
                  class="flow-heading"
                  tabindex="-1"
                  aria-live="polite"
                >
                  Pulse Variability results
                </h2>
                <p data-testid="result-context" class="mt-1 text-sm text-muted">{{ resultContext }}</p>
              </header>
              <HrvMetricsDashboard :analysis="currentAnalysis" :eligibility="currentEligibility" />

              <section
                v-if="currentEligibility"
                data-testid="measurement-quality"
                class="chart-card"
                aria-labelledby="measurement-quality-title"
              >
                <h3 id="measurement-quality-title">Measurement quality</h3>
                <ul
                  v-if="qualityWarnings.length > 0"
                  class="mt-3 space-y-2 rounded-xl border border-clay/25 bg-clay/8 p-3 text-sm text-sand"
                >
                  <li v-for="warning in qualityWarnings" :key="warning">{{ warning }}</li>
                </ul>
                <MetricRows class="mt-3" :rows="qualityRows" />
                <p class="mt-3 text-sm text-muted">
                  This is a wellness estimate, not a medical measurement. Results with limited coverage or elevated
                  corrections remain in your history but are not used for trend comparisons.
                </p>
              </section>

              <div>
                <label for="measurement-notes" class="form-label">Notes</label>
                <textarea
                  id="measurement-notes"
                  v-model="measurementNotes"
                  rows="2"
                  :readonly="isSavingMeasurement"
                  class="form-input resize-none"
                  placeholder="Time of day, how you felt, anything that might matter later"
                />
                <button
                  v-if="openedMeasurement"
                  type="button"
                  class="btn-ghost discard-action under-notes"
                  :class="{ invisible: isConfirmingDelete }"
                  :disabled="isSavingMeasurement"
                  @click="confirmDelete"
                >
                  Delete result
                </button>
              </div>
            </div>
          </div>
          <div class="task-actions">
            <p v-if="measurementSaveError" class="!text-danger" role="alert">{{ measurementSaveError }}</p>
            <p v-if="leaveHint" data-testid="leave-hint" role="status">{{ leaveHint }}</p>
            <template v-if="isConfirmingDelete">
              <p id="delete-result-question">Delete this result? This can’t be undone.</p>
              <button ref="keepResultRef" class="btn-secondary" :disabled="isSavingMeasurement" @click="keepResult">
                Keep
              </button>
              <button
                class="btn-danger"
                aria-describedby="delete-result-question"
                :disabled="isSavingMeasurement"
                @click="deleteOpenedResult"
              >
                Delete
              </button>
            </template>
            <template v-else-if="openedMeasurement">
              <button v-if="measurementSaveError" class="btn-secondary" @click="closeResults">
                Close without saving
              </button>
              <button class="btn-primary" :disabled="isSavingMeasurement" @click="closeOpenedResult">
                {{ measurementSaveError ? 'Try again' : 'Done' }}
              </button>
            </template>
            <template v-else>
              <button class="btn-secondary" :disabled="isSavingMeasurement" @click="closeResults">Discard</button>
              <button class="btn-primary" :disabled="isSavingMeasurement" @click="saveResults">Save</button>
            </template>
          </div>
        </template>
      </div>
    </Teleport>

    <section class="chart-card" aria-labelledby="breathing-response-title">
      <h3 id="breathing-response-title">Estimated Breathing Response</h3>
      <p class="chart-summary">Five breathing trials to suggest a practice rate. Takes about 25 minutes.</p>
      <dl v-if="latestAssessment" class="mt-3">
        <dt class="text-sm text-muted">Your practice rate</dt>
        <dd class="text-2xl font-semibold text-primary">
          {{ latestAssessment.selectedRate }}
          <span class="text-base font-normal text-secondary">breaths/min</span>
          <span class="ml-2 text-sm font-normal text-muted">{{ formatDate(latestAssessment.completedAt) }}</span>
        </dd>
      </dl>
      <p v-if="assessmentNotice" data-testid="assessment-notice" class="mt-3 text-sm text-sage" role="status">
        {{ assessmentNotice }}
      </p>
      <button type="button" class="btn-secondary mt-4 self-start" @click="startAssessment">
        Estimate my breathing response
      </button>
    </section>

    <Teleport to="body">
      <div
        v-if="showAssessment"
        ref="assessmentDialogRef"
        role="dialog"
        aria-modal="true"
        aria-label="Estimated Breathing Response"
        data-testid="assessment-dialog"
        tabindex="-1"
        class="task-dialog"
      >
        <ResonanceAssessment
          ref="assessmentRef"
          :sound-enabled="true"
          :sound-theme="storage.soundTheme.value"
          :tts-enabled="true"
          :tts-voice="assessmentVoice"
          @cancel="closeAssessment"
          @complete="onAssessmentComplete"
        />
      </div>
    </Teleport>

    <section class="space-y-4">
      <h2 class="section-title" :class="{ 'sr-only': !measurements.length }">Trends</h2>
      <LabInsights v-if="measurements.length" :measurements="measurements" />
      <HrvTrends :measurements="measurements">
        <template #empty-action>
          <button class="btn-primary mt-4 self-start" @click="showPrepScreen(quickCheckProtocol)">
            Start Quick Check
          </button>
        </template>
      </HrvTrends>
    </section>

    <section v-if="measurements.length" class="space-y-4">
      <h2 ref="resultsHeadingRef" class="section-title" tabindex="-1">Recent results</h2>
      <div class="chart-card !py-1">
        <button
          v-for="measurement in shownMeasurements"
          :key="measurement.id"
          type="button"
          class="choice-row"
          data-testid="saved-result"
          @click="openResult(measurement)"
        >
          <span>
            <b>{{ measurementTypeNames[measurement.type] }}</b>
            <span>{{ formatDate(measurement.completedAt) }}</span>
          </span>
          <span class="text-right tabular-nums">
            {{ Math.round(measurement.analysis.timeDomain.meanHR) }} BPM<br />
            RMSSD {{ measurement.analysis.timeDomain.rmssd.toFixed(1) }} ms
          </span>
          <FlowIcon name="chevron-right" />
        </button>
      </div>
      <button
        v-if="shownMeasurements.length < measurements.length"
        type="button"
        class="btn-secondary"
        @click="showsAllResults = true"
      >
        Show all {{ measurements.length }} results
      </button>
    </section>

    <p class="text-sm text-muted">
      Pulse estimates are for general wellness and personal trend tracking, not for medical diagnosis.
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch, onMounted, onUnmounted } from 'vue';
import FlowIcon from './FlowIcon.vue';
import { chartColors } from './charts/chartColors';
import { drawDot, drawLabel, drawLine, drawWash, prepareCanvas, type Point } from './charts/canvas';
import HrTachogram from './hrv/HrTachogram.vue';
import SignalQualityIndicator from './hrv/SignalQualityIndicator.vue';
import HrvMetricsDashboard from './hrv/HrvMetricsDashboard.vue';
import MetricRows from './hrv/MetricRows.vue';
import SwitchRow from './SwitchRow.vue';
import ResonanceAssessment from './ResonanceAssessment.vue';
import HrvTrends from './HrvTrends.vue';
import LabInsights from './LabInsights.vue';
import { ppgService, listCameras } from '../services/ppgService';
import type { PPGCallbacks } from '../services/ppgService';
import { setScreenAwake } from '../services/screenWake';
import { soundService } from '../services/soundService';
import { scgService } from '../services/scgService';
import { sensorFusionService } from '../services/sensorFusion';
import {
  CAPTURE_TRIM,
  CAPTURE_PADDING_SECONDS,
  MeasurementSession,
  type MeasurementStartOutcome,
} from '../services/measurementSession';
import { requestSensorPermissions, getPermissionDeniedMessage } from '../services/permissionService';
import { BreathingConfigSchema, analyzeHRV, finalizeMeasurement } from '@breath-in-flow/shared';
import { getPulseSensors, isComputer, oneSensorNotice, type PulseSensor } from '../constants/pulseSensors';
import { LAST_CONFIG_STORAGE_KEY } from '../constants/storageKeys';
import { useStorage } from '../composables/useStorage';
import { useHrvStorage, type HrvMeasurement } from '../composables/useHrvStorage';
import { useAppLifecycle } from '../composables/useAppLifecycle';
import { useModalIsolation } from '../composables/useModalIsolation';
import { measurementTypeNames } from '../utils/measurementTrends';
import { formatSeconds } from '../utils/practiceSummary';
import type {
  AssessmentResult,
  BreathingConfig,
  EligibilityWarning,
  HeartRateEstimate,
  HRVAnalysis,
  IBISample,
  MeasurementProtocol,
  MeasurementEligibility,
  SampleProvenance,
} from '@breath-in-flow/shared';

interface Protocol {
  id: 'quick-check' | 'full-analysis' | 'morning-readiness';
  name: string;
  duration: number;
  description: string;
  icon: string;
}

const quickCheckProtocol: Protocol = {
  id: 'quick-check',
  name: 'Quick Check',
  duration: 120,
  description: 'Your pulse and how much it varies',
  icon: 'timer',
};

const protocols: Protocol[] = [
  quickCheckProtocol,
  {
    id: 'morning-readiness',
    name: 'Morning Readiness',
    duration: 180,
    description: 'The same check each morning, to follow your own trend',
    icon: 'sun',
  },
  {
    id: 'full-analysis',
    name: 'Full Analysis',
    duration: 300,
    description: 'Adds frequency bands and a Poincaré plot',
    icon: 'chart-spline',
  },
];

const hrvStorage = useHrvStorage();
const storage = useStorage();
const assessmentVoice = ref('');

function startAssessment() {
  try {
    const lastConfig = JSON.parse(localStorage.getItem(LAST_CONFIG_STORAGE_KEY) ?? 'null');
    const voice = BreathingConfigSchema.shape.ttsVoice.safeParse(lastConfig?.ttsVoice);
    assessmentVoice.value = voice.success ? (voice.data ?? '') : '';
  } catch {
    assessmentVoice.value = '';
  }
  assessmentNotice.value = '';
  showAssessment.value = true;
}

// State
const isMeasuring = ref(false);
const showResults = ref(false);
const showAssessment = ref(false);
const currentAnalysis = ref<HRVAnalysis | null>(null);
const sensorQuality = ref(0);
const elapsedSeconds = ref(0);
const analyzedSeconds = ref(0);
const acquiring = ref(true);
const onComputer = isComputer();
const pulseSensors = getPulseSensors();
const selectedSensor = ref<PulseSensor>('camera');
const activeSensor = computed(() => pulseSensors.find((sensor) => sensor.value === selectedSensor.value)!);
const selectedProtocol = ref<Protocol | null>(null);
const showPrep = ref(false);
const prepDialogRef = ref<HTMLElement | null>(null);
const measurementDialogRef = ref<HTMLElement | null>(null);
const measurementPhaseHeadingRef = ref<HTMLElement | null>(null);
const assessmentDialogRef = ref<HTMLElement | null>(null);
const assessmentRef = ref<InstanceType<typeof ResonanceAssessment> | null>(null);
const sensorSelectionRef = ref<HTMLElement | null>(null);
const prepProtocol = ref<Protocol | null>(null);
const availableCameras = ref<{ deviceId: string; label: string }[]>([]);
const selectedCameraId = ref('');
const useTorch = ref(!onComputer);
const customDuration = ref(120); // seconds, adjustable in prep screen
const collectedIBIs = ref<IBISample[]>([]);
/** The saved result on screen. A new, unsaved result leaves this empty. */
const openedMeasurement = ref<HrvMeasurement | null>(null);
const isConfirmingDelete = ref(false);
const keepResultRef = ref<HTMLElement | null>(null);
const resultsHeadingRef = ref<HTMLElement | null>(null);
const measurementNotes = ref('');
const measurementSaveError = ref('');
const isSavingMeasurement = ref(false);
const measurementStartTime = ref<Date>(new Date());
const measurementEndTime = ref(new Date());
const currentEligibility = ref<MeasurementEligibility | null>(null);
const currentSampleProvenance = ref<SampleProvenance[]>([]);
const currentAcquisitionSources = ref<Array<'ppg' | 'scg'>>([]);
const measurements = ref<HrvMeasurement[]>([]);
const showsAllResults = ref(false);
const shownMeasurements = computed(() => (showsAllResults.value ? measurements.value : measurements.value.slice(0, 5)));
const latestAssessment = ref<AssessmentResult | null>(null);
interface HrDataPoint {
  /** Seconds since the capture started. */
  time: number;
  hr: number;
  quality: number;
  /** False for an estimate made while no beats could be detected. */
  isBeat: boolean;
}
const hrDataPoints = ref<HrDataPoint[]>([]);
// Every sensor stamps its samples on the performance.now() timeline.
let captureStartedAt = 0;
// Drawn from an animation loop, so changes don't need to reach the template.
let rawSignal: { time: number; value: number }[] = [];
const debugLog = ref<string[]>([]);
const showDebug = ref(false);
const debugControlsEnabled = import.meta.env.DEV && import.meta.env.MODE !== 'test';
const showRecoveryActions = ref(false);
const minimumProtocolDuration = computed(() => prepProtocol.value?.duration ?? 30);
const maximumProtocolDuration = computed(() => (prepProtocol.value?.id === 'full-analysis' ? 600 : 300));
const durationFilled = computed(() => {
  const shortest = minimumProtocolDuration.value;
  return ((customDuration.value - shortest) / (maximumProtocolDuration.value - shortest)) * 100;
});
const measurementDialogOpen = computed(() => isMeasuring.value || showResults.value);
const measurementPhaseKey = computed(() =>
  isMeasuring.value ? 'measuring' : showResults.value ? 'results' : 'closed'
);

useModalIsolation(prepDialogRef, showPrep, { onEscape: cancelPendingStart });
useModalIsolation(measurementDialogRef, measurementDialogOpen, {
  focusKey: measurementPhaseKey,
  initialFocus: () => measurementPhaseHeadingRef.value,
  onEscape: leaveOpenedResult,
  onBack: () => (openedMeasurement.value ? leaveOpenedResult() : explainHowToLeave()),
});
useModalIsolation(assessmentDialogRef, showAssessment, {
  onBack: () => assessmentRef.value?.requestCancel(),
});

// Closing the dialog returns to the button that opened it, which can leave the reason
// for a stopped reading off screen.
const recoveryRef = ref<HTMLElement | null>(null);
const needsRecovery = computed(() => showRecoveryActions.value && !showPrep.value && !measurementDialogOpen.value);
watch(needsRecovery, async (needed) => {
  if (!needed) return;
  await nextTick();
  recoveryRef.value?.querySelector('button')?.focus();
});

// Back is easy to press by accident while holding the phone still, so it points to
// the visible actions rather than ending a capture or dropping an unsaved result.
const leaveHint = ref('');
function explainHowToLeave() {
  leaveHint.value = isMeasuring.value
    ? 'Still measuring. Use Stop measurement to end early.'
    : 'Save or discard this result to leave.';
}
watch(measurementPhaseKey, () => {
  leaveHint.value = '';
});

const signalGuidance = computed(() => {
  if (hrDataPoints.value.length === 0 && sensorQuality.value <= 0) return 'Waiting for a pulse';
  if (sensorQuality.value < 0.35) {
    return selectedSensor.value === 'accelerometer'
      ? 'Too much movement. Keep the phone still on your chest.'
      : 'The signal is weak. Reposition your finger over the camera.';
  }
  if (sensorQuality.value < 0.6) return 'Hold still for a steadier signal';
  return 'Pulse detected. Keep still.';
});

const RAW_SIGNAL_MS = 7_000;
const DEBUG_LOG_MAX = 100;

function addDebugLine(msg: string) {
  const now = new Date();
  const ts =
    now.toLocaleTimeString('en-US', { hour12: false }) +
    '.' +
    String(now.getMilliseconds()).padStart(3, '0').slice(0, 1);
  debugLog.value.push(`[${ts}] ${msg}`);
  if (debugLog.value.length > DEBUG_LOG_MAX) debugLog.value.shift();
}

let measurementSession: MeasurementSession | null = null;

// Sensor management
async function startSensor(protocol: MeasurementProtocol): Promise<MeasurementStartOutcome> {
  measurementSession = new MeasurementSession({
    protocol,
    onElapsed: (seconds) => {
      elapsedSeconds.value = seconds;
      if (!measurementSession || !selectedProtocol.value) return;
      const progress = measurementSession.captureProgress(customDuration.value);
      analyzedSeconds.value = Math.min(customDuration.value, Math.floor(progress.analyzedSeconds));
      if (progress.done) stopMeasurement();
    },
    onStateChange: (state) => {
      acquiring.value = state === 'acquiring';
      if (state === 'no-data') {
        if (selectedSensor.value === 'dual') sensorFusionService.reset();
        permissionError.value =
          measurementSession?.getResult().errorMessage ??
          'No heartbeat was detected. Reposition the sensor and try again.';
        isMeasuring.value = false;
        showRecoveryActions.value = true;
        void setScreenAwake(false);
      }
    },
  });

  if (selectedSensor.value === 'dual') {
    sensorFusionService.reset();
    sensorFusionService.setCallbacks({
      onFusedIBI: addBeat,
      onQualityChange: (q: number) => {
        sensorQuality.value = q;
      },
    });

    // Detected beats flow through fusion exactly once. If only one sensor sees
    // a beat, fusion emits that source after its short match window.
    const ppgCallbacks = {
      onIBI: (sample) => {
        sensorFusionService.addPPGSample(sample);
      },
      onHeartRateEstimate: recordHeartRateEstimate,
      onRawSignal: addRawSignal,
      onQualityChange: (q: number) => sensorFusionService.setSourceQuality('ppg', q),
      onError: (error: Error) => {
        measurementSession?.reportSensorError(error);
        addDebugLine(`CAMERA ERROR: ${error.message}`);
      },
    } satisfies PPGCallbacks;
    scgService.setCallbacks({
      onIBI: (sample) => {
        sensorFusionService.addSCGSample(sample);
      },
      onHeartRateEstimate: recordHeartRateEstimate,
      onQualityChange: (q: number) => sensorFusionService.setSourceQuality('scg', q),
      onError: (error: Error) => {
        measurementSession?.reportSensorError(error);
        addDebugLine(`MOTION ERROR: ${error.message}`);
      },
    });
    return measurementSession.start({
      ppg: {
        start: () =>
          ppgService.start({
            callbacks: ppgCallbacks,
            cameraDeviceId: selectedCameraId.value || undefined,
            torchEnabled: useTorch.value,
          }),
        stop: () => ppgService.stop(),
      },
      scg: {
        start: () => scgService.start(),
        stop: () => scgService.stop(),
      },
    });
  } else {
    const callbacks = {
      onIBI: (sample: IBISample) => {
        addBeat(sample);
        addDebugLine(
          `IBI: ${sample.interval.toFixed(0)}ms (${(60000 / sample.interval).toFixed(0)} BPM) q=${sample.quality.toFixed(2)}`
        );
      },
      onHeartRateEstimate: recordHeartRateEstimate,
      onRawSignal: addRawSignal,
      onQualityChange: (q: number) => {
        sensorQuality.value = q;
        addDebugLine(`Quality: ${(q * 100).toFixed(0)}%`);
      },
      onError: (err: Error) => {
        measurementSession?.reportSensorError(err);
        addDebugLine(`ERROR: ${err.message}`);
      },
    };

    if (selectedSensor.value === 'camera') {
      addDebugLine(`Starting camera PPG (torch=${useTorch.value}, camera=${selectedCameraId.value || 'default'})...`);
      return measurementSession.start({
        ppg: {
          start: () =>
            ppgService.start({
              callbacks,
              cameraDeviceId: selectedCameraId.value || undefined,
              torchEnabled: useTorch.value,
            }),
          stop: () => ppgService.stop(),
        },
      });
    } else {
      addDebugLine('Starting accelerometer SCG...');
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

function addHrDataPoint(timestamp: number, point: Omit<HrDataPoint, 'time'>) {
  // One sensor can report while the other is still starting, before the capture clock is set.
  if (!isMeasuring.value) return;
  const time = (timestamp - captureStartedAt) / 1_000;
  const points = hrDataPoints.value;
  // Two sensors report with different delays, so a point can arrive after a later one.
  let index = points.length;
  while (index > 0 && points[index - 1].time > time) index -= 1;
  points.splice(index, 0, { time, ...point });
}

function addBeat(sample: IBISample) {
  measurementSession?.addDetectedSample(sample);
  addHrDataPoint(sample.timestamp, { hr: 60_000 / sample.interval, quality: sample.quality, isBeat: true });
}

function recordHeartRateEstimate(estimate: HeartRateEstimate) {
  measurementSession?.addHeartRateEstimate(estimate);
  addHrDataPoint(estimate.timestamp, { hr: estimate.bpm, quality: estimate.quality, isBeat: false });
}

function addRawSignal(value: number, timestamp: number) {
  rawSignal.push({ time: timestamp, value });
  while (rawSignal[0].time < timestamp - RAW_SIGNAL_MS) rawSignal.shift();
}

// Raw signal canvas
const rawSignalCanvas = ref<HTMLCanvasElement | null>(null);
let rawSignalAnimId: number | null = null;

function drawRawSignal() {
  const surface = prepareCanvas(rawSignalCanvas.value);
  if (!surface) return;
  const { ctx, width, height } = surface;
  if (rawSignal.length < 3) {
    drawLabel(ctx, 'Waiting for the sensor', [width / 2, height / 2]);
    return;
  }

  // A 5-point moving average hides the sensor's own noise.
  const smoothed = rawSignal.map((_, index) => {
    const near = rawSignal.slice(Math.max(0, index - 2), index + 3);
    return near.reduce((sum, sample) => sum + sample.value, 0) / near.length;
  });
  // Scaled around the middle half of the values, so one movement can't flatten the pulse.
  const sorted = [...smoothed].sort((a, b) => a - b);
  const quantile = (share: number) => sorted[Math.floor(sorted.length * share)];
  const middle = quantile(0.5);
  const reach = 1.5 * (quantile(0.75) - quantile(0.25) || 0.01);

  const from = rawSignal[0].time;
  const to = rawSignal[rawSignal.length - 1].time;
  const x = (time: number) => ((time - from) / (to - from || 1)) * width;
  const y = (value: number) => {
    const offset = Math.max(-1, Math.min(1, (value - middle) / reach));
    return 20 + (1 - offset) * 0.5 * (height - 28);
  };
  const points = smoothed.map((value, index): Point => [x(rawSignal[index].time), y(value)]);
  drawWash(ctx, points, height);
  drawLine(ctx, points);

  // Newest first, so the loop ends with the oldest beat still on screen.
  for (let i = hrDataPoints.value.length - 1; i >= 0; i--) {
    const { time, isBeat } = hrDataPoints.value[i];
    const beatTime = captureStartedAt + time * 1_000;
    if (beatTime < from) break;
    if (isBeat && beatTime <= to) drawDot(ctx, [x(beatTime), 10], chartColors.clay, 3);
  }
}

// Redraw raw signal at ~15fps when measuring
watch(isMeasuring, (measuring) => {
  if (measuring) {
    let lastDraw = 0;
    const drawLoop = (time: number) => {
      if (!isMeasuring.value) return;
      // Draw at ~15fps
      if (time - lastDraw > 66) {
        drawRawSignal();
        lastDraw = time;
      }
      rawSignalAnimId = requestAnimationFrame(drawLoop);
    };
    rawSignalAnimId = requestAnimationFrame(drawLoop);
  } else {
    if (rawSignalAnimId) {
      cancelAnimationFrame(rawSignalAnimId);
      rawSignalAnimId = null;
    }
  }
});

// Measurement control
const permissionError = ref<string | null>(null);
const measurementNotice = ref<string | null>(null);
const isStartPending = ref(false);
let appIsActive = true;
let startGeneration = 0;
let lifecycleGeneration = 0;
let pendingStartGeneration: number | null = null;

async function showPrepScreen(protocol: Protocol | null) {
  prepProtocol.value = protocol;
  customDuration.value = protocol?.duration ?? 120;
  permissionError.value = null;
  showRecoveryActions.value = false;
  showPrep.value = true;

  // Load available cameras when camera sensor is selected
  if (selectedSensor.value === 'camera' || selectedSensor.value === 'dual') {
    availableCameras.value = await listCameras();
  }
}

async function confirmStart() {
  if (isStartPending.value) return;
  const generation = ++startGeneration;
  const lifecycleAtStart = lifecycleGeneration;
  pendingStartGeneration = generation;
  isStartPending.value = true;
  const protocol = prepProtocol.value;

  try {
    permissionError.value = null;
    measurementNotice.value = null;
    addDebugLine(`Requesting permissions for ${selectedSensor.value} mode...`);

    const permissions = await requestSensorPermissions(selectedSensor.value);
    addDebugLine(`Permissions: camera=${permissions.camera} motion=${permissions.motion}`);

    if (generation !== startGeneration) return;
    if (lifecycleAtStart !== lifecycleGeneration || !appIsActive) {
      permissionError.value = MEASUREMENT_INTERRUPTION_MESSAGE;
      showRecoveryActions.value = false;
      showPrep.value = true;
      return;
    }

    const permissionMessage = getPermissionDeniedMessage(permissions);
    if (permissionMessage) {
      permissionError.value = permissionMessage;
      addDebugLine(`Permission denied: ${permissionMessage}`);
      return;
    }

    await startCapture(protocol, generation);

    if (generation !== startGeneration) return;
    if (lifecycleAtStart !== lifecycleGeneration || !appIsActive) {
      permissionError.value = MEASUREMENT_INTERRUPTION_MESSAGE;
      showPrep.value = true;
      prepProtocol.value = protocol;
      return;
    }
    showPrep.value = false;
    prepProtocol.value = null;
  } finally {
    if (pendingStartGeneration === generation) {
      pendingStartGeneration = null;
      isStartPending.value = false;
    }
  }
}

function cancelPendingStart() {
  startGeneration += 1;
  if (measurementSession) {
    if (selectedSensor.value === 'dual') sensorFusionService.reset();
    measurementSession.interrupt('Measurement start cancelled.');
    measurementSession = null;
  }
  showPrep.value = false;
  prepProtocol.value = null;
}

// A null protocol is a freeform capture that runs until it is stopped.
async function startCapture(protocol: Protocol | null, generation: number) {
  selectedProtocol.value = protocol;
  collectedIBIs.value = [];
  hrDataPoints.value = [];
  rawSignal = [];
  debugLog.value = [];
  isMeasuring.value = false;
  showResults.value = false;
  elapsedSeconds.value = 0;
  analyzedSeconds.value = 0;
  sensorQuality.value = 0;
  measurementNotes.value = '';
  measurementSaveError.value = '';
  openedMeasurement.value = null;
  currentEligibility.value = null;
  currentSampleProvenance.value = [];
  currentAcquisitionSources.value = [];
  showRecoveryActions.value = false;

  addDebugLine(`Starting ${protocol?.name ?? 'freeform'} with ${selectedSensor.value} sensor`);
  const outcome = await startSensor((protocol?.id ?? 'freeform') as MeasurementProtocol);
  // Cancelling or leaving the app ends the start on purpose; that is not an error to recover from.
  if (generation !== startGeneration) return;
  if (!outcome.ok) {
    permissionError.value = outcome.message ?? 'Unable to start the selected sensor.';
    showRecoveryActions.value = true;
    return;
  }
  if (outcome.degradedSources?.length) {
    addDebugLine(`Continuing without ${outcome.degradedSources.join(' and ')}`);
    measurementNotice.value = oneSensorNotice(outcome.degradedSources);
  }
  measurementStartTime.value = new Date();
  captureStartedAt = performance.now();
  isMeasuring.value = true;
  void setScreenAwake(true);
}

function stopMeasurement() {
  measurementEndTime.value = new Date();
  void setScreenAwake(false);
  if (selectedSensor.value === 'dual') sensorFusionService.reset();
  const capturedSamples = measurementSession?.getResult().samples ?? [];
  const protocol = (selectedProtocol.value?.id as MeasurementProtocol | undefined) ?? 'freeform';
  const finalized = finalizeMeasurement(capturedSamples, protocol, CAPTURE_TRIM);
  const sessionResult = measurementSession?.stop(finalized.samples);
  measurementSession = null;
  collectedIBIs.value = sessionResult?.samples ?? [];
  currentEligibility.value = sessionResult?.eligibility ?? null;
  currentAcquisitionSources.value = sessionResult?.activeSources ?? [];
  currentSampleProvenance.value =
    sessionResult?.samples.flatMap((sample) => (sample.provenance ? [sample.provenance] : [])) ?? [];
  isMeasuring.value = false;

  const ibis = collectedIBIs.value;
  addDebugLine(`Finalized IBIs: ${capturedSamples.length} → ${ibis.length} (removed 5s start, 3s end)`);

  if (sessionResult?.eligibility && !sessionResult.eligibility.eligible) {
    permissionError.value = measurementEligibilityMessage(sessionResult.eligibility.reasons);
    showRecoveryActions.value = true;
    addDebugLine(`Measurement unavailable: ${sessionResult.eligibility.reasons.join(', ')}`);
  } else if (ibis.length >= 10) {
    currentAnalysis.value = analyzeHRV({
      samples: ibis,
      analyzedDurationSeconds: finalized.analyzedDurationSeconds,
      eligibility: sessionResult?.eligibility ?? finalized.eligibility,
    });
    showResults.value = true;
    soundService.playCompletionChime();
  } else {
    addDebugLine(`Not enough IBIs after trimming: ${ibis.length} (need >= 10)`);
    permissionError.value =
      'There were not enough clean pulse beats for a reliable result. Reposition the sensor and try again.';
    showRecoveryActions.value = true;
  }
}

const MEASUREMENT_INTERRUPTION_MESSAGE =
  'Measurement interrupted when the app became inactive. Reposition the sensor and restart.';

function interruptMeasurement() {
  const sessionState = measurementSession?.getResult().state;
  const hasActiveSession = sessionState === 'starting' || sessionState === 'acquiring' || sessionState === 'measuring';
  if (!hasActiveSession && !isMeasuring.value) return;

  void setScreenAwake(false);
  if (selectedSensor.value === 'dual') sensorFusionService.reset();
  measurementSession?.interrupt(MEASUREMENT_INTERRUPTION_MESSAGE);
  measurementSession = null;
  isMeasuring.value = false;
  showResults.value = false;
  currentAnalysis.value = null;
  collectedIBIs.value = [];
  currentEligibility.value = null;
  currentSampleProvenance.value = [];
  currentAcquisitionSources.value = [];
  hrDataPoints.value = [];
  rawSignal = [];
  sensorQuality.value = 0;
  measurementNotice.value = null;
  permissionError.value = MEASUREMENT_INTERRUPTION_MESSAGE;
  showRecoveryActions.value = true;
}

async function retryMeasurement() {
  const protocol = selectedProtocol.value;
  permissionError.value = null;
  showRecoveryActions.value = false;
  await showPrepScreen(protocol);
}

function chooseAnotherSensor() {
  dismissRecovery();
  sensorSelectionRef.value?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
}

function dismissRecovery() {
  permissionError.value = null;
  measurementNotice.value = null;
  showRecoveryActions.value = false;
}

function measurementEligibilityMessage(reasons: string[]): string {
  if (reasons.includes('duration-too-short')) {
    return 'This recording was too short for the selected protocol. Try again and complete the full timer.';
  }
  if (reasons.includes('low-signal-quality') || reasons.includes('too-many-artifacts')) {
    return 'Signal quality was too low for a reliable result. Reposition the sensor, stay still, and try again.';
  }
  if (
    reasons.includes('insufficient-coverage') ||
    reasons.includes('sample-gap-too-long') ||
    reasons.includes('sensor-error')
  ) {
    return 'The sensor stream was interrupted or incomplete. Keep the app open, reposition the sensor, and try again.';
  }
  return 'There were not enough clean detected beats for a reliable result. Reposition the sensor and try again.';
}

// Every short recording carries an SDNN warning as well. The SDNN row covers that one.
const qualityWarningMessages: Partial<Record<EligibilityWarning, string>> = {
  'elevated-artifacts': 'More beats than usual needed correction, so this reading is not used for trend comparisons.',
  'limited-coverage':
    'The sensor covered less than 95% of the recording, so this reading is not used for trend comparisons.',
};
const qualityWarnings = computed(() =>
  (currentEligibility.value?.warnings ?? []).flatMap((warning) => qualityWarningMessages[warning] ?? [])
);

const qualityRows = computed(() => {
  const quality = currentEligibility.value;
  if (!quality) return [];
  const { coveragePercentage, maximumGapSeconds } = quality;
  return [
    {
      label: 'Time covered',
      value: coveragePercentage === undefined ? 'Not recorded' : `${coveragePercentage.toFixed(0)}%`,
    },
    {
      label: 'Longest sample gap',
      value: maximumGapSeconds === undefined ? 'Not recorded' : `${maximumGapSeconds.toFixed(1)} s`,
    },
    { label: 'Corrected beats', value: `${quality.artifactPercentage.toFixed(1)}%` },
    { label: 'Average signal quality', value: `${(quality.meanQuality * 100).toFixed(0)}%` },
  ];
});

const resultContext = computed(() => {
  const saved = openedMeasurement.value;
  const seconds = saved?.durationSeconds ?? currentEligibility.value?.observedDurationSeconds ?? elapsedSeconds.value;
  return [
    measurementTypeNames[saved?.type ?? selectedProtocol.value?.id ?? 'freeform'],
    formatDate(saved?.completedAt ?? measurementEndTime.value),
    formatSeconds(Math.round(seconds)),
  ].join(' · ');
});

// Runs one write at a time, and shows its problem above the buttons until the next one.
async function store(write: () => Promise<unknown>, problem: string): Promise<boolean> {
  isSavingMeasurement.value = true;
  measurementSaveError.value = '';
  try {
    await write();
    return true;
  } catch {
    measurementSaveError.value = problem;
    return false;
  } finally {
    isSavingMeasurement.value = false;
  }
}

async function saveResults() {
  if (!currentAnalysis.value || isSavingMeasurement.value) return;
  const measurement: HrvMeasurement = {
    id: crypto.randomUUID(),
    type: selectedProtocol.value?.id ?? 'freeform',
    startedAt: measurementStartTime.value,
    completedAt: measurementEndTime.value,
    durationSeconds: currentEligibility.value?.observedDurationSeconds ?? elapsedSeconds.value,
    sensorMode: selectedSensor.value,
    acquisitionSources: currentAcquisitionSources.value.length > 0 ? [...currentAcquisitionSources.value] : undefined,
    analysis: currentAnalysis.value,
    algorithmVersion: 4,
    eligibility: currentEligibility.value ?? undefined,
    sampleProvenance: {
      sources: [...new Set(currentSampleProvenance.value.map((item) => item.source))],
      detectionMethods: [...new Set(currentSampleProvenance.value.map((item) => item.method))],
    },
    notes: measurementNotes.value || undefined,
  };
  const problem = 'Your measurement could not be saved. Please try again.';
  if (!(await store(() => hrvStorage.saveMeasurement(measurement), problem))) return;
  closeResults();
  await loadRecentResults();
}

async function closeResults() {
  measurementSaveError.value = '';
  isConfirmingDelete.value = false;
  openedMeasurement.value = null;
  showResults.value = false;
  currentAnalysis.value = null;
  await nextTick();
  // Focus returns to the row that opened this result, unless another window deleted it.
  if (document.activeElement === document.body) resultsHeadingRef.value?.focus();
}

function openResult(measurement: HrvMeasurement) {
  openedMeasurement.value = measurement;
  currentAnalysis.value = measurement.analysis;
  currentEligibility.value = measurement.eligibility ?? null;
  measurementNotes.value = measurement.notes ?? '';
  measurementSaveError.value = '';
  showResults.value = true;
}

async function closeOpenedResult() {
  const measurement = openedMeasurement.value;
  if (!measurement || isSavingMeasurement.value) return;
  const notes = measurementNotes.value || undefined;
  if (notes !== measurement.notes) {
    await store(async () => {
      if (!(await hrvStorage.updateMeasurementNotes(measurement, notes))) {
        const latest = await hrvStorage.getMeasurementById(measurement.id);
        const index = measurements.value.findIndex(({ id }) => id === measurement.id);
        if (index !== -1) measurements.value.splice(index, 1, ...(latest ? [latest] : []));
        measurementSaveError.value =
          'This result was deleted or changed in another window. Copy your notes before you close it.';
        return;
      }
      // Only notes changed. Keep the editor locked through dismissal and skip a full IndexedDB scan.
      const index = measurements.value.findIndex(({ id }) => id === measurement.id);
      if (index !== -1) measurements.value[index] = { ...measurement, notes };
      await closeResults();
    }, 'Your notes could not be saved. Free some device storage, then try again.');
    return;
  }
  await closeResults();
}

/** Back and Escape step out of a saved result. A new one has to be saved or discarded. */
function leaveOpenedResult() {
  if (isSavingMeasurement.value) return;
  if (isConfirmingDelete.value) keepResult();
  else void closeOpenedResult();
}

function keepResult() {
  measurementSaveError.value = '';
  isConfirmingDelete.value = false;
}

async function confirmDelete() {
  measurementSaveError.value = '';
  isConfirmingDelete.value = true;
  await nextTick();
  keepResultRef.value?.focus();
}

async function deleteOpenedResult() {
  if (!openedMeasurement.value || isSavingMeasurement.value) return;
  const { id } = openedMeasurement.value;
  const problem = 'This result could not be deleted. Please try again.';
  if (!(await store(() => hrvStorage.deleteMeasurement(id), problem))) return;
  closeResults();
  await loadRecentResults();
  await nextTick();
  resultsHeadingRef.value?.focus();
}

// An assessment is saved before its practice preset, so leaving after a failed
// preset can still have a new result to show.
function closeAssessment() {
  showAssessment.value = false;
  void loadLatestAssessment();
}

const assessmentNotice = ref('');
function onAssessmentComplete(routine?: BreathingConfig) {
  closeAssessment();
  assessmentNotice.value = `Assessment saved.${routine ? ` “${routine.name}” is ready in Routines.` : ''}`;
}

// Data loading
async function loadRecentResults() {
  try {
    measurements.value = await hrvStorage.getMeasurements();
  } catch {
    // IndexedDB may not be available in tests
  }
}

async function loadLatestAssessment() {
  try {
    latestAssessment.value = await hrvStorage.getLatestAssessment();
  } catch {
    // IndexedDB may not be available in tests
  }
}

// Formatting helpers
function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  if (remaining === 0) return minutes === 1 ? '1 minute' : `${minutes} minutes`;
  return minutes === 0 ? `${remaining} sec` : `${minutes} min ${remaining} sec`;
}

function formatTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function formatDate(date: Date): string {
  if (!(date instanceof Date) || isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Lifecycle
useAppLifecycle({
  onInactive: () => {
    appIsActive = false;
    lifecycleGeneration += 1;
    startGeneration += 1;
    if (pendingStartGeneration !== null) {
      permissionError.value = MEASUREMENT_INTERRUPTION_MESSAGE;
      showRecoveryActions.value = false;
      showPrep.value = true;
    }
    interruptMeasurement();
  },
  onActive: () => {
    appIsActive = true;
  },
});

onMounted(async () => {
  await hrvStorage.initialize();
  await Promise.all([loadRecentResults(), loadLatestAssessment()]);
});

onUnmounted(() => {
  if (rawSignalAnimId !== null) cancelAnimationFrame(rawSignalAnimId);
  appIsActive = false;
  lifecycleGeneration += 1;
  startGeneration += 1;
  if (measurementSession) {
    if (selectedSensor.value === 'dual') sensorFusionService.reset();
    measurementSession.interrupt('Measurement closed before completion.');
    measurementSession = null;
    void setScreenAwake(false);
  }
});
</script>
