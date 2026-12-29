import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount, shallowMount } from '@vue/test-utils';
import type { HRVAnalysis, MeasurementEligibility, SampleProvenance } from '@breath-in-flow/shared';
import LabTab from '@/components/LabTab.vue';
import ResonanceAssessment from '@/components/ResonanceAssessment.vue';
import { useHrvStorage } from '@/composables/useHrvStorage';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';
import { deleteHrvDatabase } from '../utils/hrvStorage';

enableAutoUnmount(afterEach);

vi.mock('@/composables/useAppLifecycle', () => ({
  useAppLifecycle: () => ({ dispose: vi.fn().mockResolvedValue(undefined) }),
}));

function analysisFixture(): HRVAnalysis {
  return {
    timeDomain: {
      meanRR: 1_000,
      sdnn: 24,
      rmssd: 22,
      pnn50: 8,
      meanHR: 60,
      minHR: 57,
      maxHR: 63,
      hrRange: 6,
    },
    frequencyDomain: { available: false, reason: 'protocol-not-supported' },
    poincare: { available: false, reason: 'protocol-not-supported' },
    resonance: { available: false, reason: 'protocol-not-supported' },
    quality: {
      totalSamples: 60,
      artifactsDetected: 0,
      artifactPercentage: 0,
      meanSignalQuality: 0.94,
    },
    raw: {
      rrIntervals: [1_000, 990, 1_010],
      timestamps: [0, 1_000, 1_990],
      instantaneousHR: [60, 60.6, 59.4],
    },
  };
}

describe('pulse variability component persistence integration', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetStorageForTesting();
    await deleteHrvDatabase();
  });

  afterEach(async () => {
    await deleteHrvDatabase();
    localStorage.clear();
    resetStorageForTesting();
  });

  it('persists Lab analysis, eligibility, and sensor provenance in IndexedDB', async () => {
    const wrapper = shallowMount(LabTab);
    await flushPromises();

    const eligibility: MeasurementEligibility = {
      eligible: true,
      reasons: [],
      warnings: [],
      availableMetrics: ['average-pulse', 'rmssd', 'pnn50'],
      artifactPercentage: 0,
      meanQuality: 0.94,
      detectedBeatCount: 60,
      observedDurationSeconds: 120,
    };
    const provenance: SampleProvenance[] = [
      { source: 'ppg', method: 'peak-detected' },
      { source: 'ppg', method: 'peak-detected' },
    ];
    const vm = wrapper.vm as unknown as {
      currentAnalysis: HRVAnalysis | null;
      currentEligibility: MeasurementEligibility | null;
      currentSampleProvenance: SampleProvenance[];
      elapsedSeconds: number;
      saveResults: () => Promise<void>;
    };
    vm.currentAnalysis = analysisFixture();
    vm.currentEligibility = eligibility;
    vm.currentSampleProvenance = provenance;
    vm.elapsedSeconds = 120;

    await expect(vm.saveResults()).resolves.toBeUndefined();

    const stored = await useHrvStorage().getMeasurements();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      analysis: { timeDomain: { rmssd: 22 }, quality: { meanSignalQuality: 0.94 } },
      eligibility: { detectedBeatCount: 60, availableMetrics: ['average-pulse', 'rmssd', 'pnn50'] },
      sampleProvenance: { sources: ['ppg'], detectionMethods: ['peak-detected'] },
    });
  });

  it('persists reactive assessment trials and links the practice routine in IndexedDB', async () => {
    const wrapper = mount(ResonanceAssessment, {
      global: {
        stubs: {
          BreathingVisualizer: true,
          HrOscillation: true,
          SignalQualityIndicator: true,
        },
      },
    });
    const vm = wrapper.vm as unknown as {
      phase: string;
      trials: Array<{ comfortRating?: number; notes?: string }>;
    };
    vm.phase = 'SCORING';
    await wrapper.vm.$nextTick();
    vm.trials.forEach((trial, index) => {
      trial.comfortRating = index + 1;
      trial.notes = index === 0 ? 'Comfortable and steady.' : undefined;
    });
    await wrapper.vm.$nextTick();

    const startedSaving = Date.now();
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'See your result')!
      .trigger('click');
    const result = await vi.waitFor(async () => {
      const assessments = await useHrvStorage().getAssessments();
      expect(assessments).toHaveLength(1);
      return assessments[0];
    });
    expect(+result.completedAt).toBeGreaterThanOrEqual(startedSaving);
    expect(+result.completedAt).toBeLessThanOrEqual(Date.now());
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Save as routine')!
      .trigger('click');
    await vi.waitFor(() => {
      expect(wrapper.emitted('complete'), wrapper.text()).toHaveLength(1);
    });

    const stored = await useHrvStorage().getAssessments();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      id: result.id,
      completedAt: result.completedAt,
      selectedRate: 4.5,
      trials: [
        { rate: 6.5, comfortRating: 1, notes: 'Comfortable and steady.' },
        { rate: 6, comfortRating: 2 },
        { rate: 5.5, comfortRating: 3 },
        { rate: 5, comfortRating: 4 },
        { rate: 4.5, comfortRating: 5 },
      ],
    });
    const [preset] = useStorage().getAllConfigs();
    expect(preset.id).toBeDefined();
    expect(stored[0].createdPresetId).toBe(preset.id);
    expect(stored[0].generatedPresetRevision).toBe(Number(preset.updatedAt));
    expect(wrapper.emitted('complete')).toEqual([[preset]]);
  });
});
