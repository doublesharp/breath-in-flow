<template>
  <div class="space-y-4">
    <dl class="practice-totals">
      <div data-label="Average pulse">
        <dt>Average pulse</dt>
        <dd>{{ Math.round(time.meanHR) }} <small>BPM</small></dd>
      </div>
      <div data-label="RMSSD">
        <dt>RMSSD, change from beat to beat</dt>
        <dd>{{ time.rmssd.toFixed(1) }} <small>ms</small></dd>
      </div>
    </dl>
    <MetricRows
      class="chart-card"
      :rows="[
        {
          label: 'Pulse range',
          hint: 'Lowest to highest',
          value: `${Math.round(time.minHR)}–${Math.round(time.maxHR)} BPM`,
        },
        {
          label: 'SDNN',
          hint: isShortRecording ? 'Short recording · Spread of all intervals' : 'Spread of all intervals',
          value: `${time.sdnn.toFixed(1)} ms`,
        },
        { label: 'pNN50', hint: 'Beats that shifted more than 50 ms', value: `${time.pnn50.toFixed(1)}%` },
        { label: 'Mean interval', hint: 'Time between beats', value: `${Math.round(time.meanRR)} ms` },
      ]"
    />

    <p v-if="isShortProtocol" data-testid="short-protocol-note" class="text-sm text-muted">
      Full Analysis adds frequency bands and a Poincaré plot.
    </p>
    <template v-else>
      <section class="chart-card" data-testid="frequency-section">
        <h3>Frequency bands</h3>
        <template v-if="analysis.frequencyDomain.available">
          <p class="chart-summary">
            Breathing at a usual pace shows in the high band (HF). Slow, paced breathing shows near 0.1 Hz.
          </p>
          <FrequencySpectrum
            class="mt-4 mb-2"
            :spectrum="analysis.frequencyDomain.value.spectrum"
            :lf-peak="analysis.frequencyDomain.value.lfPeak"
            :hf-peak="analysis.frequencyDomain.value.hfPeak"
          />
          <MetricRows
            :rows="[
              {
                label: 'LF share',
                hint: '0.04 to 0.15 Hz',
                value: `${analysis.frequencyDomain.value.lfPowerNorm.toFixed(1)}%`,
              },
              {
                label: 'HF share',
                hint: '0.15 to 0.4 Hz',
                value: `${analysis.frequencyDomain.value.hfPowerNorm.toFixed(1)}%`,
              },
              { label: 'LF/HF ratio', value: analysis.frequencyDomain.value.lfHfRatio.toFixed(2) },
            ]"
          />
        </template>
        <p v-else class="chart-summary" role="status">
          {{ frequencyUnavailableMessage(analysis.frequencyDomain.reason) }}
        </p>
      </section>

      <section class="chart-card" data-testid="poincare-section">
        <h3>Poincaré plot</h3>
        <template v-if="analysis.poincare.available">
          <p class="chart-summary">
            Each dot compares one interval with the next. Dots farther from the dashed line changed more from beat to
            beat.
          </p>
          <PoincarePlot class="mt-4" :points="analysis.poincare.value.points" />
        </template>
        <p v-else class="chart-summary" role="status">
          {{ poincareUnavailableMessage(analysis.poincare.reason) }}
        </p>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type {
  FrequencyDomainUnavailableReason,
  HRVAnalysis,
  MeasurementEligibility,
  PoincareUnavailableReason,
} from '@breath-in-flow/shared';
import FrequencySpectrum from './FrequencySpectrum.vue';
import MetricRows from './MetricRows.vue';
import PoincarePlot from './PoincarePlot.vue';

const props = defineProps<{ analysis: HRVAnalysis; eligibility?: MeasurementEligibility | null }>();

const time = computed(() => props.analysis.timeDomain);

// Short protocols never include these results, so nothing went wrong with the reading.
const isShortProtocol = computed(
  () =>
    !props.analysis.frequencyDomain.available &&
    props.analysis.frequencyDomain.reason === 'protocol-not-supported' &&
    !props.analysis.poincare.available
);

const isShortRecording = computed(
  () =>
    props.eligibility?.warnings.includes('short-recording-sdnn') ||
    props.eligibility?.availableMetrics.includes('sdnn-short-recording') ||
    isShortProtocol.value
);

function frequencyUnavailableMessage(reason: FrequencyDomainUnavailableReason): string {
  switch (reason) {
    case 'no-variability':
      return 'This recording did not contain enough beat-to-beat variation for a reliable spectrum.';
    case 'invalid-series':
      return 'The detected beats did not form a valid continuous series. Try another reading while staying still.';
    case 'insufficient-beats':
      return 'More clean detected beats are needed before these metrics can be calculated.';
    case 'low-signal-quality':
    case 'too-many-artifacts':
      return 'Signal quality was not stable enough for frequency metrics. Stay still and try another reading.';
    default:
      return 'A longer clean recording is needed before these metrics can be calculated.';
  }
}

function poincareUnavailableMessage(reason: PoincareUnavailableReason): string {
  switch (reason) {
    case 'insufficient-data':
    case 'insufficient-beats':
      return 'More clean pulse intervals are needed before this plot can be calculated.';
    case 'low-signal-quality':
    case 'too-many-artifacts':
      return 'Signal quality was not stable enough for a Poincaré plot. Stay still and try again.';
    default:
      return 'This recording did not provide a valid interval series for a Poincaré plot.';
  }
}
</script>
