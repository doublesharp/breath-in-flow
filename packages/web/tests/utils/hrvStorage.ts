import type { AssessmentResult } from '@breath-in-flow/shared';
import type { HrvMeasurement } from '@/composables/useHrvStorage';

export function makeMeasurement(overrides: Partial<HrvMeasurement> = {}): HrvMeasurement {
  return {
    id: crypto.randomUUID(),
    type: 'quick-check',
    startedAt: new Date(),
    completedAt: new Date(),
    durationSeconds: 120,
    sensorMode: 'camera',
    analysis: {
      timeDomain: {
        meanRR: 800,
        sdnn: 50,
        rmssd: 40,
        pnn50: 20,
        meanHR: 75,
        minHR: 65,
        maxHR: 85,
        hrRange: 20,
      },
      frequencyDomain: {
        available: true,
        value: {
          lfPowerNorm: 60,
          hfPowerNorm: 40,
          lfHfRatio: 1.5,
          lfPeak: 0.1,
          hfPeak: 0.25,
          spectrum: [],
        },
      },
      poincare: {
        available: true,
        value: { points: [] },
      },
      resonance: {
        available: true,
        value: {
          peakToTroughAmplitude: 15,
          waveformSmoothness: 0.7,
          phaseSynchrony: 0.8,
          lfPeakCount: 1,
          lfPeakAmplitude: 50,
        },
      },
      quality: {
        totalSamples: 120,
        artifactsDetected: 2,
        artifactPercentage: 1.7,
        meanSignalQuality: 0.85,
      },
      raw: { rrIntervals: [], timestamps: [], instantaneousHR: [] },
    },
    ...overrides,
  };
}

export function makeAssessment(overrides: Partial<AssessmentResult> = {}): AssessmentResult {
  return {
    id: crypto.randomUUID(),
    trials: [
      {
        rate: 6.0,
        inhaleTime: 5,
        exhaleTime: 5,
        repetitions: 5,
        comfortRating: 4,
        symptoms: [],
      },
    ],
    selectedRate: 6.0,
    completedAt: new Date(),
    config: {
      warmupDurationSeconds: 120,
      warmupRate: 6.0,
      restDurationSeconds: 120,
    },
    ...overrides,
  };
}

export function deleteHrvDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('breath-in-flow-hrv');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Pulse variability database deletion was blocked.'));
  });
}
