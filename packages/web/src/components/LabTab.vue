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
          <button class="btn-primary" @click="showPrepScreen(selectedProtocol)">Try again</button>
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
            <b>{{ measurementTypeNames[protocol.id] }}</b>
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
                {{ measurementTypeNames[prepProtocol?.id ?? 'freeform'] }}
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

            <p v-else class="text-sm text-muted">
              Record at least one minute of usable beats. The timer leaves out the first five and last three seconds.
            </p>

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
              ref="prepErrorRef"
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
                    <p class="text-sm text-secondary">{{ measurementTypeNames[selectedProtocol?.id ?? 'freeform'] }}</p>
                    <p class="text-2xl font-semibold text-primary tabular-nums">
                      {{ formatTimer(analyzedSeconds) }}
                      <span v-if="selectedProtocol" class="text-base font-normal text-muted"
                        >/ {{ formatTimer(customDuration) }}</span
                      >
                      <span v-else class="text-base font-normal text-muted">usable · 1 min minimum</span>
                    </p>
                  </div>
                  <SignalQualityIndicator
                    inline
                    :quality="sensorQuality"
                    :sensor-type="effectiveSensor === 'accelerometer' ? 'scg' : 'ppg'"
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

              <p v-if="!analyzedSeconds && hrDataPoints.length" role="status" class="text-sage">
                {{ acquiring ? 'Waiting for a pulse' : 'Letting the signal settle' }}
              </p>
              <p class="text-secondary">{{ activeMeasureSensor.reminder }}</p>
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
                <p v-if="notesConflict" class="mt-2 whitespace-pre-wrap text-sm text-secondary">
                  Saved notes: {{ notesConflict.notes || 'No notes' }}
                </p>
                <button
                  v-if="openedMeasurement && notesConflict === undefined"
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
              <button
                v-if="measurementSaveError"
                class="btn-secondary"
                :disabled="isSavingMeasurement"
                @click="closeResults"
              >
                Close without saving
              </button>
              <button
                v-if="notesConflict"
                class="btn-primary"
                :disabled="isSavingMeasurement"
                @click="replaceConflictingNotes"
              >
                Replace saved notes
              </button>
              <button
                v-else-if="notesConflict === undefined"
                class="btn-primary"
                :disabled="isSavingMeasurement"
                @click="closeOpenedResult"
              >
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
      <p v-if="assessmentReadFailed" class="text-danger" role="alert">
        Could not load your practice rate.
        <button class="btn-secondary" @click="loadLatestAssessment">Retry</button>
      </p>
      <dl v-else-if="latestAssessment" class="mt-3">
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
      <p v-if="historyReadFailed" class="text-danger" role="alert">
        Could not refresh your readings. Some results may be missing.
        <button class="btn-secondary" @click="loadRecentResults">Retry</button>
      </p>
      <LabInsights v-if="measurements.length && !historyReadFailed" :measurements="measurements" />
      <HrvTrends v-if="!historyReadFailed" :measurements="measurements">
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
import { computed, nextTick, ref, shallowRef, watch, onMounted, onUnmounted } from 'vue';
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
import { listCameras } from '../services/ppgService';
import { setScreenAwake } from '../services/screenWake';
import { soundService } from '../services/soundService';
import { sensorFusionService } from '../services/sensorFusion';
import { startPulseSensorCapture } from '../services/pulseSensorCapture';
import {
  CAPTURE_TRIM,
  CAPTURE_PADDING_SECONDS,
  MeasurementSession,
  type MeasurementStartOutcome,
} from '../services/measurementSession';
import { requestSensorPermissions, getPermissionDeniedMessage } from '../services/permissionService';
import { BreathingConfigSchema, analyzeHRV, finalizeMeasurement } from '@breath-in-flow/shared';
import {
  getPulseSensors,
  isComputer,
  oneSensorNotice,
  resolveEffectiveSensor,
  type PulseSensor,
} from '../constants/pulseSensors';
import { LAST_CONFIG_STORAGE_KEY } from '../constants/storageKeys';
import { useStorage } from '../composables/useStorage';
import { useHrvStorage, type HrvMeasurement } from '../composables/useHrvStorage';
import { useAppLifecycle } from '../composables/useAppLifecycle';
import { useModalIsolation } from '../composables/useModalIsolation';
import { mediumDateFormat } from '../utils/formatting';
import { measurementTypeNames } from '../utils/measurementTrends';
import { formatSeconds } from '../utils/practiceSummary';
import type {
  AssessmentResult,
  BreathingConfig,
  EligibilityWarning,
  HRVAnalysis,
  MeasurementProtocol,
  MeasurementEligibility,
  SampleProvenance,
} from '@breath-in-flow/shared';

interface Protocol {
  id: 'quick-check' | 'full-analysis' | 'morning-readiness';
  duration: number;
  description: string;
  icon: string;
}

const quickCheckProtocol: Protocol = {
  id: 'quick-check',
  duration: 120,
  description: 'Your pulse and how much it varies',
  icon: 'timer',
};

const protocols: Protocol[] = [
  quickCheckProtocol,
  {
    id: 'morning-readiness',
    duration: 180,
    description: 'The same check each morning, to follow your own trend',
    icon: 'sun',
  },
  {
    id: 'full-analysis',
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

const isMeasuring = ref(false);
const showResults = ref(false);
const showAssessment = ref(false);
const currentAnalysis = shallowRef<HRVAnalysis | null>(null);
const sensorQuality = ref(0);
const elapsedSeconds = ref(0);
const analyzedSeconds = ref(0);
const acquiring = ref(true);
const onComputer = isComputer();
const pulseSensors = getPulseSensors();
const selectedSensor = ref<PulseSensor>('camera');
const degradedSources = ref<Array<'ppg' | 'scg'>>([]);
const effectiveSensor = computed<PulseSensor>(() =>
  resolveEffectiveSensor(selectedSensor.value, degradedSources.value)
);
const activeSensor = computed(() => pulseSensors.find((sensor) => sensor.value === selectedSensor.value)!);
const activeMeasureSensor = computed(
  () => pulseSensors.find((sensor) => sensor.value === effectiveSensor.value) ?? activeSensor.value
);
const selectedProtocol = ref<Protocol | null>(null);
const showPrep = ref(false);
const prepDialogRef = ref<HTMLElement | null>(null);
// Start is fixed below the scroll area. Reveal its error even when the user hasn't scrolled
// or when an existing error updates in place.
const prepErrorRef = ref<HTMLElement | null>(null);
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
/** The saved result on screen. A new, unsaved result leaves this empty. */
const openedMeasurement = shallowRef<HrvMeasurement | null>(null);
const isConfirmingDelete = ref(false);
const keepResultRef = ref<HTMLElement | null>(null);
const resultsHeadingRef = ref<HTMLElement | null>(null);
const measurementNotes = ref('');
const measurementSaveError = ref('');
// Undefined while editing, null if deleted elsewhere, otherwise the version to compare before overwriting.
const notesConflict = shallowRef<HrvMeasurement | null>();
const historyReadFailed = ref(false);
const assessmentReadFailed = ref(false);
const isSavingMeasurement = ref(false);
let measurementStartTime = new Date();
const measurementEndTime = ref(new Date());
const currentEligibility = shallowRef<MeasurementEligibility | null>(null);
let currentSampleProvenance: SampleProvenance[] = [];
let currentAcquisitionSources: Array<'ppg' | 'scg'> = [];
const measurements = shallowRef<HrvMeasurement[]>([]);
const showsAllResults = ref(false);
const shownMeasurements = computed(() => (showsAllResults.value ? measurements.value : measurements.value.slice(0, 5)));
const latestAssessment = shallowRef<AssessmentResult | null>(null);
interface HrDataPoint {
  /** Seconds since the capture started. */
  time: number;
  hr: number;
  quality: number;
  /** False for an estimate made while no beats could be detected. */
  isBeat: boolean;
}
const hrDataPoints = shallowRef<HrDataPoint[]>([]);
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
    return effectiveSensor.value === 'accelerometer'
      ? 'Too much movement. Keep the phone still on your chest.'
      : 'The signal is weak. Reposition your finger over the camera.';
  }
  if (sensorQuality.value < 0.6) return 'Hold still for a steadier signal';
  return 'Pulse detected. Keep still.';
});

const RAW_SIGNAL_MS = 7_000;
const DEBUG_LOG_MAX = 100;

function addDebugLine(msg: string) {
  if (!debugControlsEnabled) return;
  const now = new Date();
  const ts =
    now.toLocaleTimeString('en-US', { hour12: false }) +
    '.' +
    String(now.getMilliseconds()).padStart(3, '0').slice(0, 1);
  debugLog.value.push(`[${ts}] ${msg}`);
  if (debugLog.value.length > DEBUG_LOG_MAX) debugLog.value.shift();
}

let measurementSession: MeasurementSession | null = null;

async function startSensor(protocol: MeasurementProtocol): Promise<MeasurementStartOutcome> {
  const session: MeasurementSession = new MeasurementSession({
    protocol,
    onElapsed: (seconds) => {
      elapsedSeconds.value = seconds;
      const progress = session.captureProgress(customDuration.value);
      const retained = Math.floor(progress.analyzedSeconds);
      analyzedSeconds.value = selectedProtocol.value ? Math.min(customDuration.value, retained) : retained;
      if (selectedProtocol.value && progress.done) stopMeasurement();
    },
    onStateChange: (state) => {
      acquiring.value = state === 'acquiring';
      if (state === 'no-data') {
        if (selectedSensor.value === 'dual') sensorFusionService.reset();
        permissionError.value =
          session.getResult().errorMessage ?? 'No heartbeat was detected. Reposition the sensor and try again.';
        isMeasuring.value = false;
        showRecoveryActions.value = true;
        void setScreenAwake(false);
      }
    },
  });

  if (selectedSensor.value === 'camera') {
    addDebugLine(`Starting camera PPG (torch=${useTorch.value}, camera=${selectedCameraId.value || 'default'})...`);
  } else if (selectedSensor.value === 'accelerometer') {
    addDebugLine('Starting accelerometer SCG...');
  }

  const isDual = selectedSensor.value === 'dual';
  measurementSession = session;
  return startPulseSensorCapture(session, selectedSensor.value, {
    onBeat: (sample) => {
      if (measurementSession !== session) return;
      session.addDetectedSample(sample);
      addHrDataPoint(sample.timestamp, { hr: 60_000 / sample.interval, quality: sample.quality, isBeat: true });
      if (debugControlsEnabled && !isDual) {
        addDebugLine(
          `IBI: ${sample.interval.toFixed(0)}ms (${(60000 / sample.interval).toFixed(0)} BPM) q=${sample.quality.toFixed(2)}`
        );
      }
    },
    onHeartRateEstimate: (estimate) => {
      if (measurementSession !== session) return;
      session.addHeartRateEstimate(estimate);
      addHrDataPoint(estimate.timestamp, { hr: estimate.bpm, quality: estimate.quality, isBeat: false });
    },
    onRawSignal: (value, timestamp) => {
      if (measurementSession === session) addRawSignal(value, timestamp);
    },
    shouldForwardScgRawInDual: () => degradedSources.value.includes('ppg'),
    onQualityChange: (q) => {
      if (measurementSession !== session) return;
      sensorQuality.value = q;
      if (debugControlsEnabled && !isDual) addDebugLine(`Quality: ${(q * 100).toFixed(0)}%`);
    },
    onError: (error, source) => {
      session.reportSensorError(error, source);
      const prefix = source === 'camera' ? 'CAMERA ERROR' : source === 'motion' ? 'MOTION ERROR' : 'ERROR';
      addDebugLine(`${prefix}: ${error.message}`);
    },
    ppgOptions: {
      cameraDeviceId: selectedCameraId.value || undefined,
      torchEnabled: useTorch.value,
    },
  });
}

function addHrDataPoint(timestamp: number, point: Omit<HrDataPoint, 'time'>) {
  // One sensor can report while the other is still starting, before the capture clock is set.
  if (!isMeasuring.value) return;
  const time = (timestamp - captureStartedAt) / 1_000;
  const points = hrDataPoints.value;
  // Two sensors report with different delays, so a point can arrive after a later one.
  let index = points.length;
  while (index > 0 && points[index - 1].time > time) index -= 1;
  const next = points.slice();
  next.splice(index, 0, { time, ...point });
  hrDataPoints.value = next;
}

function addRawSignal(value: number, timestamp: number) {
  rawSignal.push({ time: timestamp, value });
  while (rawSignal[0].time < timestamp - RAW_SIGNAL_MS) rawSignal.shift();
}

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

  // A 5-point moving average hides the sensor's own noise without per-sample slice allocations.
  const count = rawSignal.length;
  const smoothed = new Float64Array(count);
  const sorted = new Float64Array(count);
  for (let index = 0; index < count; index++) {
    const start = Math.max(0, index - 2);
    const end = Math.min(count, index + 3);
    let sum = 0;
    for (let j = start; j < end; j++) sum += rawSignal[j].value;
    const avg = sum / (end - start);
    smoothed[index] = avg;
    sorted[index] = avg;
  }
  // Scaled around the middle half of the values, so one movement can't flatten the pulse.
  sorted.sort();
  const quantile = (share: number) => sorted[Math.floor(count * share)];
  const middle = quantile(0.5);
  const reach = 1.5 * (quantile(0.75) - quantile(0.25) || 0.01);

  const from = rawSignal[0].time;
  const to = rawSignal[count - 1].time;
  const x = (time: number) => ((time - from) / (to - from || 1)) * width;
  const y = (value: number) => {
    const offset = Math.max(-1, Math.min(1, (value - middle) / reach));
    return 20 + (1 - offset) * 0.5 * (height - 28);
  };
  const points: Point[] = new Array(count);
  for (let index = 0; index < count; index++) {
    points[index] = [x(rawSignal[index].time), y(smoothed[index])];
  }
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

const permissionError = ref<string | null>(null);
watch(
  [permissionError, prepErrorRef],
  ([message, error]) => {
    if (message) error?.scrollIntoView?.({ block: 'center' });
  },
  { flush: 'post' }
);
const measurementNotice = ref<string | null>(null);
const pendingStart = shallowRef<AbortController | null>(null);
const isStartPending = computed(() => pendingStart.value !== null);
let appIsActive = true;
let cameraRequest = 0;

async function refreshCameras() {
  if (!showPrep.value || selectedSensor.value === 'accelerometer') return;
  const request = ++cameraRequest;
  const previous = selectedCameraId.value;
  // Start can be tapped before enumeration settles. Never apply a stale exact constraint.
  availableCameras.value = [];
  selectedCameraId.value = '';
  const cameras = await listCameras();
  if (request !== cameraRequest || !showPrep.value) return;
  availableCameras.value = cameras;
  if (cameras.length > 1 && cameras.some(({ deviceId }) => deviceId === previous)) selectedCameraId.value = previous;
}

function showPrepScreen(protocol: Protocol | null) {
  prepProtocol.value = protocol;
  customDuration.value = protocol?.duration ?? 120;
  dismissRecovery();
  showPrep.value = true;
  void refreshCameras();
}

async function confirmStart() {
  if (pendingStart.value || !appIsActive) return;
  const controller = new AbortController();
  pendingStart.value = controller;
  const { signal } = controller;
  try {
    permissionError.value = null;
    const permissions = await requestSensorPermissions(selectedSensor.value, signal);
    if (signal.aborted) return;
    const problem = getPermissionDeniedMessage(permissions);
    if (problem) {
      permissionError.value = problem;
      return;
    }

    await startCapture(prepProtocol.value, signal);
    if (signal.aborted) return;
    showPrep.value = false;
    prepProtocol.value = null;
  } finally {
    // Even a cancelled sensor must release its hardware before a retry.
    pendingStart.value = null;
  }
}

function cancelPendingStart() {
  pendingStart.value?.abort();
  degradedSources.value = [];
  if (measurementSession) {
    if (selectedSensor.value === 'dual') sensorFusionService.reset();
    measurementSession.interrupt('Measurement start cancelled.');
    measurementSession = null;
  }
  showPrep.value = false;
  prepProtocol.value = null;
}

async function startCapture(protocol: Protocol | null, signal: AbortSignal) {
  selectedProtocol.value = protocol;
  degradedSources.value = [];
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
  currentSampleProvenance = [];
  currentAcquisitionSources = [];
  showRecoveryActions.value = false;
  measurementNotice.value = null;

  addDebugLine(`Starting ${measurementTypeNames[protocol?.id ?? 'freeform']} with ${selectedSensor.value} sensor`);
  const outcome = await startSensor((protocol?.id ?? 'freeform') as MeasurementProtocol);
  // Cancelling or leaving the app ends the start on purpose; that is not an error to recover from.
  if (signal.aborted) return;
  if (!outcome.ok) {
    permissionError.value = outcome.message ?? 'Unable to start the selected sensor.';
    showRecoveryActions.value = true;
    return;
  }
  if (outcome.degradedSources?.length) {
    sensorFusionService.reset();
    degradedSources.value = [...outcome.degradedSources];
    addDebugLine(`Continuing without ${outcome.degradedSources.join(' and ')}`);
    measurementNotice.value = oneSensorNotice(outcome.degradedSources);
  }
  measurementStartTime = new Date();
  captureStartedAt = performance.now();
  isMeasuring.value = true;
  void setScreenAwake(true);
}

function stopMeasurement() {
  if (!isMeasuring.value || !measurementSession) return;
  measurementEndTime.value = new Date();
  void setScreenAwake(false);
  degradedSources.value = [];
  if (selectedSensor.value === 'dual') sensorFusionService.reset();
  const capturedSamples = measurementSession.getResult().samples;
  const protocol = (selectedProtocol.value?.id as MeasurementProtocol | undefined) ?? 'freeform';
  const finalized = finalizeMeasurement(capturedSamples, protocol, CAPTURE_TRIM);
  const sessionResult = measurementSession.stop(finalized);
  measurementSession = null;
  const ibis = sessionResult.samples;
  currentEligibility.value = sessionResult.eligibility ?? null;
  currentAcquisitionSources = sessionResult.activeSources;
  currentSampleProvenance = ibis.flatMap((sample) => (sample.provenance ? [sample.provenance] : []));
  isMeasuring.value = false;

  addDebugLine(`Finalized IBIs: ${capturedSamples.length} → ${ibis.length} (removed 5s start, 3s end)`);

  if (!sessionResult.eligibility?.eligible) {
    permissionError.value = measurementEligibilityMessage(sessionResult.eligibility?.reasons ?? []);
    showRecoveryActions.value = true;
    return;
  }
  currentAnalysis.value = analyzeHRV(finalized);
  showResults.value = true;
  soundService.playCompletionChime();
}

const MEASUREMENT_INTERRUPTION_MESSAGE =
  'Measurement interrupted when the app became inactive. Reposition the sensor and restart.';

function interruptMeasurement(keepPrep = false) {
  const sessionState = measurementSession?.getResult().state;
  const hasActiveSession = sessionState === 'starting' || sessionState === 'acquiring' || sessionState === 'measuring';
  if (!hasActiveSession && !isMeasuring.value) return;

  void setScreenAwake(false);
  degradedSources.value = [];
  if (selectedSensor.value === 'dual') sensorFusionService.reset();
  measurementSession?.interrupt(MEASUREMENT_INTERRUPTION_MESSAGE);
  measurementSession = null;
  isMeasuring.value = false;
  showResults.value = false;
  currentAnalysis.value = null;
  currentEligibility.value = null;
  currentSampleProvenance = [];
  currentAcquisitionSources = [];
  hrDataPoints.value = [];
  rawSignal = [];
  sensorQuality.value = 0;
  measurementNotice.value = null;
  permissionError.value = MEASUREMENT_INTERRUPTION_MESSAGE;
  showRecoveryActions.value = !keepPrep;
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
    return selectedProtocol.value
      ? 'This recording was too short for the selected protocol. Try again and complete the full timer.'
      : 'This recording was too short. Try again and wait for at least 1:00 of usable beats before stopping.';
  }
  if (reasons.includes('low-signal-quality') || reasons.includes('too-many-artifacts')) {
    return 'Signal quality was too low for a reliable result. Reposition the sensor, stay still, and try again.';
  }
  if (reasons.includes('insufficient-coverage') || reasons.includes('sample-gap-too-long')) {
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
    startedAt: measurementStartTime,
    completedAt: measurementEndTime.value,
    durationSeconds: currentEligibility.value?.observedDurationSeconds ?? elapsedSeconds.value,
    sensorMode: selectedSensor.value,
    acquisitionSources: currentAcquisitionSources.length > 0 ? [...currentAcquisitionSources] : undefined,
    analysis: currentAnalysis.value,
    algorithmVersion: 4,
    eligibility: currentEligibility.value ?? undefined,
    sampleProvenance: {
      sources: [...new Set(currentSampleProvenance.map((item) => item.source))],
      detectionMethods: [...new Set(currentSampleProvenance.map((item) => item.method))],
    },
    notes: measurementNotes.value || undefined,
  };
  const problem = 'Your measurement could not be saved. Please try again.';
  if (!(await store(() => hrvStorage.saveMeasurement(measurement), problem))) return;
  measurements.value = [measurement, ...measurements.value];
  closeResults();
  await loadRecentResults();
}

async function closeResults() {
  measurementSaveError.value = '';
  isConfirmingDelete.value = false;
  notesConflict.value = undefined;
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

function replaceReading(id: string, replacement: HrvMeasurement | null) {
  const next = measurements.value.slice();
  const index = next.findIndex((item) => item.id === id);
  if (index === -1) return;
  next.splice(index, 1, ...(replacement ? [replacement] : []));
  measurements.value = next;
}

function replaceConflictingNotes() {
  if (!notesConflict.value || isSavingMeasurement.value) return;
  openedMeasurement.value = notesConflict.value;
  notesConflict.value = undefined;
  void closeOpenedResult();
}

async function closeOpenedResult() {
  const measurement = openedMeasurement.value;
  if (!measurement || isSavingMeasurement.value || notesConflict.value !== undefined) return;
  const notes = measurementNotes.value || undefined;
  if (notes === measurement.notes) return closeResults();
  await store(async () => {
    if (await hrvStorage.updateMeasurementNotes(measurement, notes)) {
      replaceReading(measurement.id, { ...measurement, notes });
      await closeResults();
      return;
    }
    const latest = await hrvStorage.getMeasurementById(measurement.id);
    replaceReading(measurement.id, latest);
    notesConflict.value = latest;
    measurementSaveError.value = latest
      ? 'Notes changed in another window. Compare the saved notes with your draft before replacing them.'
      : 'This result was deleted in another window. Copy your notes before you close it.';
  }, 'Your notes could not be saved. Free some device storage, then try again.');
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
  replaceReading(id, null);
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

let historyRequest = 0;
let assessmentRequest = 0;
async function loadRecentResults() {
  const request = ++historyRequest;
  try {
    const readings = await hrvStorage.getMeasurements();
    if (request !== historyRequest) return;
    measurements.value = readings;
    historyReadFailed.value = false;
  } catch {
    if (request === historyRequest) historyReadFailed.value = true;
  }
}

async function loadLatestAssessment() {
  const request = ++assessmentRequest;
  try {
    const result = await hrvStorage.getLatestAssessment();
    if (request !== assessmentRequest) return;
    latestAssessment.value = result;
    assessmentReadFailed.value = false;
  } catch {
    if (request === assessmentRequest) assessmentReadFailed.value = true;
  }
}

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
  return mediumDateFormat.format(date);
}

useAppLifecycle({
  onInactive: () => {
    appIsActive = false;
    const wasStartPending = !!pendingStart.value && !pendingStart.value.signal.aborted;
    if (wasStartPending) {
      pendingStart.value?.abort();
      permissionError.value = MEASUREMENT_INTERRUPTION_MESSAGE;
      showRecoveryActions.value = false;
      showPrep.value = true;
    }
    interruptMeasurement(wasStartPending);
  },
  onActive: () => {
    appIsActive = true;
  },
});

onMounted(async () => {
  navigator.mediaDevices?.addEventListener?.('devicechange', refreshCameras);
  await hrvStorage.initialize();
  await Promise.all([loadRecentResults(), loadLatestAssessment()]);
});

onUnmounted(() => {
  if (rawSignalAnimId !== null) cancelAnimationFrame(rawSignalAnimId);
  appIsActive = false;
  pendingStart.value?.abort();
  navigator.mediaDevices?.removeEventListener?.('devicechange', refreshCameras);
  if (measurementSession) {
    if (selectedSensor.value === 'dual') sensorFusionService.reset();
    measurementSession.interrupt('Measurement closed before completion.');
    measurementSession = null;
    void setScreenAwake(false);
  }
});
</script>
