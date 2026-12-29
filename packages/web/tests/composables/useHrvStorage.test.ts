import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { reactive } from 'vue';
import type { AssessmentResult, MeasurementEligibility } from '@breath-in-flow/shared';
import { useHrvStorage, type HrvMeasurement } from '@/composables/useHrvStorage';
import { withDataReplacement } from '@/services/dataReplacement';
import { deleteHrvDatabase, makeAssessment, makeMeasurement } from '../utils/hrvStorage';

function makePreAvailabilityMeasurement() {
  const current = makeMeasurement();
  return {
    ...current,
    breathingRateBPM: 6,
    analysis: {
      timeDomain: current.analysis.timeDomain,
      frequencyDomain: {
        available: true,
        vlfPower: 100,
        lfPower: 300,
        hfPower: 200,
        totalPower: 600,
        lfPowerNorm: 60,
        hfPowerNorm: 40,
        lfHfRatio: 1.5,
        lfPeak: 0.1,
        hfPeak: 0.25,
        spectrum: [
          { frequency: 0.1, power: 2 },
          { frequency: 0.2, power: 3 },
        ],
      },
      resonance: {
        peakToTroughAmplitude: 15,
        waveformSmoothness: 0.7,
        phaseSynchrony: 0.8,
        lfPeakCount: 1,
        lfPeakAmplitude: 50,
      },
      quality: current.analysis.quality,
      raw: {
        rrIntervals: [800, 820, 790],
        timestamps: [0, 800, 1620],
        instantaneousHR: [75, 73.2, 75.9],
      },
    },
  };
}

async function putRawRecord(storeName: 'measurements' | 'assessments', value: unknown) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('breath-in-flow-hrv', 1);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  localStorage.clear();
  await deleteHrvDatabase();
});

describe('useHrvStorage', () => {
  it('blocks normal writes during replacement while allowing migration and backup operations', async () => {
    const hrv = useHrvStorage();
    const reading = makeMeasurement();
    const assessment = makeAssessment();
    await hrv.saveMeasurement(reading);
    localStorage.setItem('breath-in-flow-assessments', JSON.stringify([assessment]));

    await withDataReplacement(async () => {
      await expect(hrv.saveMeasurement(makeMeasurement())).rejects.toThrow(/restored or erased/i);
      await expect(hrv.saveAssessment(makeAssessment())).rejects.toThrow(/restored or erased/i);
      await expect(hrv.updateMeasurementNotes(reading, 'edit')).rejects.toThrow(
        /restored or erased/i
      );
      await expect(hrv.deleteMeasurement(reading.id)).rejects.toThrow(/restored or erased/i);
      const snapshot = await hrv.exportHrvState();
      expect(snapshot).toEqual({ measurements: [reading], assessments: [assessment] });
      await hrv.clearHrvData();
      expect(await hrv.exportHrvState()).toEqual({ measurements: [], assessments: [] });
      await hrv.replaceHrvState(snapshot);
    });

    await hrv.deleteMeasurement(reading.id);
    expect(await hrv.exportHrvState()).toEqual({ measurements: [], assessments: [assessment] });
  });

  it('rejects a by-ID read aborted after a successful request', async () => {
    const hrv = useHrvStorage();
    const reading = makeMeasurement();
    await hrv.saveMeasurement(reading);
    const realGet = IDBObjectStore.prototype.get;
    const get = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(function (
      this: IDBObjectStore,
      key
    ) {
      const request = realGet.call(this, key);
      request.addEventListener('success', () => this.transaction.abort());
      return request;
    });
    onTestFinished(() => get.mockRestore());

    await expect(hrv.getMeasurementById(reading.id)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('rejects a snapshot when the transaction aborts after the final cursor read', async () => {
    const hrv = useHrvStorage();
    await hrv.saveMeasurement(makeMeasurement());
    const realOpen = IDBIndex.prototype.openCursor;
    const open = vi.spyOn(IDBIndex.prototype, 'openCursor').mockImplementationOnce(function (
      this: IDBIndex,
      ...args
    ) {
      const request = realOpen.apply(this, args);
      request.addEventListener('success', () => {
        if (!request.result) this.objectStore.transaction.abort();
      });
      return request;
    });
    onTestFinished(() => open.mockRestore());

    await expect(hrv.exportHrvState()).rejects.toMatchObject({ name: 'AbortError' });
  });

  describe('saveMeasurement and getMeasurementById round-trip', () => {
    it('preserves historical non-UUID measurement IDs through save and backup', async () => {
      const hrv = useHrvStorage();
      const measurement = makeMeasurement({ id: 'historical-1' });
      await hrv.saveMeasurement(measurement);
      expect(await hrv.getMeasurementById(measurement.id)).toEqual(measurement);
      expect((await hrv.exportHrvState()).measurements).toEqual([measurement]);
    });

    it.each(['', '  '])('rejects blank measurement IDs (%j) on save and parse', async (id) => {
      const hrv = useHrvStorage();
      const invalid = makeMeasurement({ id });
      await expect(hrv.saveMeasurement(invalid)).rejects.toThrow(/invalid/i);
      expect(hrv.parseMeasurement(invalid)).toBeNull();
    });

    it('returns null for unknown id', async () => {
      const { getMeasurementById } = useHrvStorage();
      const result = await getMeasurementById('nonexistent-id');
      expect(result).toBeNull();
    });

    it('deeply unwraps Vue-reactive measurement DTOs before writing to IndexedDB', async () => {
      const { saveMeasurement, getMeasurementById } = useHrvStorage();
      const base = makeMeasurement();
      const measurement: HrvMeasurement = {
        ...base,
        acquisitionSources: ['ppg'],
        analysis: reactive(base.analysis),
        eligibility: reactive<MeasurementEligibility>({
          eligible: true,
          reasons: [],
          warnings: ['short-recording-sdnn'],
          availableMetrics: ['average-pulse', 'rmssd', 'pnn50', 'sdnn-short-recording'],
          artifactPercentage: 1,
          meanQuality: 0.9,
          detectedBeatCount: 120,
          observedDurationSeconds: 120,
          coveragePercentage: 97,
          maximumGapSeconds: 1.2,
        }),
        sampleProvenance: reactive<NonNullable<HrvMeasurement['sampleProvenance']>>({
          sources: ['ppg'],
          detectionMethods: ['peak-detected'],
        }),
      };

      await expect(saveMeasurement(measurement)).resolves.toBeUndefined();

      const stored = await getMeasurementById(measurement.id);
      expect(stored).toMatchObject({
        id: measurement.id,
        acquisitionSources: ['ppg'],
        eligibility: {
          eligible: true,
          detectedBeatCount: 120,
          coveragePercentage: 97,
          maximumGapSeconds: 1.2,
        },
        sampleProvenance: { sources: ['ppg'], detectionMethods: ['peak-detected'] },
      });
      expect(stored?.analysis).toEqual(measurement.analysis);
    });

    it('persists only validated measurement fields so transient values cannot reach IndexedDB', async () => {
      const { saveMeasurement, getMeasurementById } = useHrvStorage();
      const measurement = {
        ...makeMeasurement(),
        transientCallback: () => undefined,
      };

      await expect(saveMeasurement(measurement)).resolves.toBeUndefined();

      const stored = await getMeasurementById(measurement.id);
      expect(stored).not.toHaveProperty('transientCallback');
    });
  });

  describe('getMeasurements', () => {
    it('normalizes the exact pre-availability analysis shape without exposing absolute power', async () => {
      const { getMeasurements, getMeasurementById } = useHrvStorage();
      const legacy = makePreAvailabilityMeasurement();
      await getMeasurements();
      await putRawRecord('measurements', legacy);

      const result = await getMeasurementById(legacy.id);

      expect(result).not.toBeNull();
      expect(result?.analysis.frequencyDomain).toEqual({
        available: true,
        value: {
          lfPowerNorm: 60,
          hfPowerNorm: 40,
          lfHfRatio: 1.5,
          lfPeak: 0.1,
          hfPeak: 0.25,
          spectrum: [
            { frequency: 0.1, power: 40 },
            { frequency: 0.2, power: 60 },
          ],
        },
      });
      expect(result?.analysis.frequencyDomain).not.toHaveProperty('lfPower');
      expect(result?.analysis.poincare).toEqual({
        available: true,
        value: {
          points: [
            { previousInterval: 800, nextInterval: 820 },
            { previousInterval: 820, nextInterval: 790 },
          ],
        },
      });
      expect(result?.analysis.resonance).toEqual({
        available: true,
        value: {
          peakToTroughAmplitude: 15,
          waveformSmoothness: 0.7,
          phaseSynchrony: 0.8,
          lfPeakCount: 1,
          lfPeakAmplitude: 40,
        },
      });
    });

    it('validates every optional field and bounds warnings while preserving valid siblings', async () => {
      const { saveMeasurement, getMeasurements } = useHrvStorage();
      const valid = makeMeasurement({
        breathingRateBPM: 6,
        assessmentId: 'assessment-1',
        notes: 'Morning practice',
        tags: ['morning'],
        algorithmVersion: 2,
        eligibility: {
          eligible: true,
          reasons: [],
          warnings: [],
          availableMetrics: ['average-pulse'],
          artifactPercentage: 1,
          meanQuality: 0.9,
          detectedBeatCount: 100,
          observedDurationSeconds: 120,
        },
        sampleProvenance: {
          sources: ['ppg'],
          detectionMethods: ['peak-detected'],
        },
      });
      const invalidOverrides = [
        { breathingRateBPM: Number.NaN },
        { assessmentId: 42 },
        { notes: false },
        { tags: ['valid', 7] },
        { algorithmVersion: 1.5 },
        { eligibility: { eligible: true } },
        { eligibility: { ...valid.eligibility, detectedBeatCount: 1.5 } },
        {
          sampleProvenance: {
            sources: ['synthetic'],
            detectionMethods: ['peak-detected'],
          },
        },
        {
          sampleProvenance: {
            sources: ['ppg'],
            detectionMethods: ['autocorrelation-estimate'],
          },
        },
        { acquisitionSources: [] },
      ];
      await saveMeasurement(valid);
      for (const [index, override] of invalidOverrides.entries()) {
        await putRawRecord('measurements', {
          ...makeMeasurement(),
          ...override,
          completedAt: new Date(Date.now() + index + 1),
        });
      }
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      onTestFinished(() => warn.mockRestore());

      expect((await getMeasurements()).map((measurement) => measurement.id)).toEqual([valid.id]);
      expect(warn).toHaveBeenCalledTimes(4);
      expect(warn.mock.calls.at(-1)?.[0]).toContain('Skipped 10 invalid records');
    });

    it('rejects availability reasons outside the current analysis contract', async () => {
      const { saveMeasurement, getMeasurements } = useHrvStorage();
      const valid = makeMeasurement();
      await saveMeasurement(valid);
      await putRawRecord('measurements', {
        ...makeMeasurement(),
        analysis: {
          ...valid.analysis,
          frequencyDomain: { available: false, reason: 'fabricated-reason' },
        },
      });

      expect((await getMeasurements()).map((measurement) => measurement.id)).toEqual([valid.id]);
    });

    it('returns results sorted by completedAt descending', async () => {
      const { saveMeasurement, getMeasurements } = useHrvStorage();

      const older = makeMeasurement({ completedAt: new Date('2025-01-01T10:00:00Z') });
      const newer = makeMeasurement({ completedAt: new Date('2025-01-03T10:00:00Z') });
      const middle = makeMeasurement({ completedAt: new Date('2025-01-02T10:00:00Z') });

      await saveMeasurement(older);
      await saveMeasurement(newer);
      await saveMeasurement(middle);

      expect(await getMeasurements()).toEqual([newer, middle, older]);
    });

    it('returns the newest valid measurements in descending order up to the limit', async () => {
      const { saveMeasurement, getMeasurements } = useHrvStorage();
      const readings = Array.from({ length: 5 }, (_, i) =>
        makeMeasurement({ completedAt: new Date(i * 1000) })
      );
      for (const reading of readings) await saveMeasurement(reading);
      await putRawRecord('measurements', { id: 'broken', completedAt: new Date(5000) });

      expect(await getMeasurements({ limit: 3 })).toEqual([readings[4], readings[3], readings[2]]);
    });

    it('skips malformed nested analysis without hiding valid siblings', async () => {
      const { saveMeasurement, getMeasurements, getMeasurementById } = useHrvStorage();
      const valid = makeMeasurement();
      const invalid = { ...makeMeasurement(), analysis: {} };
      await saveMeasurement(valid);
      await putRawRecord('measurements', invalid);

      expect(await getMeasurements()).toEqual([valid]);
      expect(await getMeasurementById(invalid.id)).toBeNull();
    });
  });

  describe('updateMeasurementNotes', () => {
    it('changes only the notes, and never brings back or overwrites a newer record', async () => {
      const { saveMeasurement, updateMeasurementNotes, getMeasurementById, deleteMeasurement } =
        useHrvStorage();
      const reading = makeMeasurement({ notes: 'After coffee' });
      await saveMeasurement(reading);

      expect(await updateMeasurementNotes(reading, 'After tea')).toBe(true);
      expect(await getMeasurementById(reading.id)).toEqual({ ...reading, notes: 'After tea' });

      // Still holding the old notes, as a second window would.
      expect(await updateMeasurementNotes(reading, 'After water')).toBe(false);
      expect((await getMeasurementById(reading.id))?.notes).toBe('After tea');

      await deleteMeasurement(reading.id);
      expect(await updateMeasurementNotes({ ...reading, notes: 'After tea' }, undefined)).toBe(
        false
      );
      expect(await getMeasurementById(reading.id)).toBeNull();
    });
  });

  describe('deleteMeasurement', () => {
    it('removes the record', async () => {
      const { saveMeasurement, getMeasurementById, deleteMeasurement } = useHrvStorage();

      const m = makeMeasurement();
      await saveMeasurement(m);
      expect(await getMeasurementById(m.id)).not.toBeNull();

      await deleteMeasurement(m.id);
      expect(await getMeasurementById(m.id)).toBeNull();
    });
  });

  describe('hasAnyMeasurements', () => {
    it('returns false when database is empty', async () => {
      const { hasAnyMeasurements } = useHrvStorage();
      expect(await hasAnyMeasurements()).toBe(false);
    });

    it('returns true after saving a measurement', async () => {
      const { saveMeasurement, hasAnyMeasurements } = useHrvStorage();
      await saveMeasurement(makeMeasurement());
      expect(await hasAnyMeasurements()).toBe(true);
    });

    it('does not count a malformed IndexedDB record as a usable measurement', async () => {
      const { getMeasurements, hasAnyMeasurements } = useHrvStorage();
      await getMeasurements();
      await putRawRecord('measurements', { ...makeMeasurement(), analysis: {} });

      expect(await hasAnyMeasurements()).toBe(false);
    });
  });

  describe('saveAssessment and getAssessments round-trip', () => {
    it('deeply unwraps Vue-reactive assessment trials before writing to IndexedDB', async () => {
      const { saveAssessment, getLatestAssessment } = useHrvStorage();
      const assessment = makeAssessment({
        trials: reactive([
          {
            rate: 6,
            inhaleTime: 5,
            exhaleTime: 5,
            repetitions: 12,
            comfortRating: 4,
            symptoms: ['airHunger'],
            notes: 'Kept the breath light.',
          },
        ]) as AssessmentResult['trials'],
      });

      await expect(saveAssessment(assessment)).resolves.toBeUndefined();

      expect(await getLatestAssessment()).toMatchObject({
        id: assessment.id,
        trials: [
          {
            rate: 6,
            comfortRating: 4,
            symptoms: ['airHunger'],
            notes: 'Kept the breath light.',
          },
        ],
      });
    });

    it('saves and retrieves assessments sorted by completedAt descending', async () => {
      const { saveAssessment, getAssessments } = useHrvStorage();

      const a1 = makeAssessment({ completedAt: new Date('2025-01-01T00:00:00Z') });
      const a2 = makeAssessment({ completedAt: new Date('2025-06-01T00:00:00Z') });

      await saveAssessment(a1);
      await saveAssessment(a2);

      expect(await getAssessments()).toEqual([a2, a1]);
    });

    it('getLatestAssessment returns the most recent', async () => {
      const { saveAssessment, getLatestAssessment } = useHrvStorage();

      const a1 = makeAssessment({ completedAt: new Date('2025-01-01T00:00:00Z') });
      const a2 = makeAssessment({ completedAt: new Date('2025-06-01T00:00:00Z') });

      await saveAssessment(a1);
      await saveAssessment(a2);

      expect(await getLatestAssessment()).toEqual(a2);
    });

    it('bounds corrupt IndexedDB assessment warnings and summarizes skipped records', async () => {
      const { saveAssessment, getAssessments } = useHrvStorage();
      const valid = makeAssessment();
      await saveAssessment(valid);
      for (let index = 0; index < 5; index += 1) {
        await putRawRecord('assessments', {
          id: crypto.randomUUID(),
          completedAt: new Date(Date.now() + index + 1),
        });
      }
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      onTestFinished(() => warn.mockRestore());

      expect(await getAssessments()).toEqual([expect.objectContaining({ id: valid.id })]);
      expect(warn).toHaveBeenCalledTimes(4);
      expect(warn.mock.calls.at(-1)?.[0]).toContain('Skipped 5 invalid records');
    });
  });

  describe('migrateLegacyAssessments', () => {
    it('moves assessments from localStorage to IndexedDB and removes the key', async () => {
      const { migrateLegacyAssessments, getAssessments } = useHrvStorage();

      const a = makeAssessment();
      localStorage.setItem('breath-in-flow-assessments', JSON.stringify([a]));

      await migrateLegacyAssessments();

      expect(localStorage.getItem('breath-in-flow-assessments')).toBeNull();

      expect(await getAssessments()).toEqual([a]);
    });

    it('does nothing when localStorage key is absent', async () => {
      const { migrateLegacyAssessments, getAssessments } = useHrvStorage();

      await migrateLegacyAssessments();

      expect(await getAssessments()).toEqual([]);
    });

    it('initializes an idempotent authoritative assessment migration without duplicating partial imports', async () => {
      const { initialize, saveAssessment, getAssessments } = useHrvStorage();
      const alreadyImported = makeAssessment();
      const legacyOnly = makeAssessment();
      await saveAssessment(alreadyImported);
      localStorage.setItem(
        'breath-in-flow-assessments',
        JSON.stringify([alreadyImported, legacyOnly])
      );

      await initialize();
      await initialize();

      const results = await getAssessments();
      expect(results.map((assessment) => assessment.id).sort()).toEqual(
        [alreadyImported.id, legacyOnly.id].sort()
      );
      expect(results.every((assessment) => assessment.completedAt instanceof Date)).toBe(true);
      expect(localStorage.getItem('breath-in-flow-assessments')).toBeNull();
      expect(localStorage.getItem('breath-in-flow-assessments-migration-v1')).toBe('complete');
    });

    it('rolls back queued migration writes and preserves the legacy source for retry', async () => {
      const { migrateLegacyAssessments, getAssessments } = useHrvStorage();
      const first = makeAssessment({ completedAt: new Date(0) });
      const second = makeAssessment({ completedAt: new Date(1000) });
      const legacySource = JSON.stringify([first, second]);
      localStorage.setItem('breath-in-flow-assessments', legacySource);
      const realPut = IDBObjectStore.prototype.put;
      const put = vi
        .spyOn(IDBObjectStore.prototype, 'put')
        .mockImplementationOnce(realPut)
        .mockImplementationOnce(() => {
          throw new Error('simulated IndexedDB write failure');
        });
      onTestFinished(() => put.mockRestore());

      await migrateLegacyAssessments();

      expect(put).toHaveBeenCalledTimes(2);
      expect(await getAssessments()).toEqual([]);
      expect(localStorage.getItem('breath-in-flow-assessments')).toBe(legacySource);
      expect(localStorage.getItem('breath-in-flow-assessments-migration-v1')).toBeNull();

      await migrateLegacyAssessments();
      expect(await getAssessments()).toEqual([second, first]);
      expect(localStorage.getItem('breath-in-flow-assessments')).toBeNull();
      expect(localStorage.getItem('breath-in-flow-assessments-migration-v1')).toBe('complete');
    });

    it('skips corrupt legacy records while migrating valid siblings', async () => {
      const { migrateLegacyAssessments, getAssessments } = useHrvStorage();
      const valid = makeAssessment();
      localStorage.setItem(
        'breath-in-flow-assessments',
        JSON.stringify([valid, { id: 'not-a-uuid', completedAt: 'not-a-date' }])
      );

      await migrateLegacyAssessments();

      expect(await getAssessments()).toEqual([expect.objectContaining({ id: valid.id })]);
    });

    it('bounds warnings while individually skipping scientifically invalid legacy assessments', async () => {
      const { migrateLegacyAssessments, getAssessments } = useHrvStorage();
      const valid = makeAssessment();
      const invalid = Array.from({ length: 5 }, (_, index) =>
        makeAssessment({ selectedRate: 4.5 + index * 0.1 })
      );
      localStorage.setItem('breath-in-flow-assessments', JSON.stringify([valid, ...invalid]));
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      onTestFinished(() => warn.mockRestore());

      await migrateLegacyAssessments();

      expect(await getAssessments()).toEqual([expect.objectContaining({ id: valid.id })]);
      expect(warn).toHaveBeenCalledTimes(4);
      expect(warn.mock.calls.at(-1)?.[0]).toContain('Skipped 5 invalid records');
    });
  });

  describe('empty database sensible defaults', () => {
    it('getMeasurements returns empty array', async () => {
      const { getMeasurements } = useHrvStorage();
      expect(await getMeasurements()).toEqual([]);
    });

    it('getAssessments returns empty array', async () => {
      const { getAssessments } = useHrvStorage();
      expect(await getAssessments()).toEqual([]);
    });

    it('getLatestAssessment returns null', async () => {
      const { getLatestAssessment } = useHrvStorage();
      expect(await getLatestAssessment()).toBeNull();
    });
  });

  describe('snapshot repository (backup)', () => {
    it('requires migration before replacement so initialization cannot reintroduce legacy data', async () => {
      const hrv = useHrvStorage();
      localStorage.setItem('breath-in-flow-assessments', JSON.stringify([makeAssessment()]));

      await hrv.replaceHrvState({ measurements: [], assessments: [] });
      await hrv.initialize();

      expect(await hrv.getAssessments()).toEqual([]);
    });

    it('blocks export and replacement if legacy storage cannot be read', async () => {
      const hrv = useHrvStorage();
      const original = makeMeasurement();
      await hrv.saveMeasurement(original);
      const getItem = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
        throw new Error('storage access blocked');
      });
      onTestFinished(() => getItem.mockRestore());

      await expect(hrv.exportHrvState()).rejects.toThrow(/migrat/i);
      await expect(hrv.replaceHrvState({ measurements: [], assessments: [] })).rejects.toThrow(
        /migrat/i
      );
      expect(await hrv.getMeasurementById(original.id)).toEqual(original);
    });

    it.each(['measurements', 'assessments'] as const)(
      'rejects duplicate %s before replacing either store',
      async (collection) => {
        const hrv = useHrvStorage();
        const original = makeMeasurement();
        await hrv.saveMeasurement(original);
        const snapshot = { measurements: [makeMeasurement()], assessments: [makeAssessment()] };
        snapshot[collection].push(snapshot[collection][0] as never);

        await expect(hrv.replaceHrvState(snapshot)).rejects.toThrow(/ID/i);
        expect(await hrv.getMeasurements()).toEqual([original]);
        expect(await hrv.getAssessments()).toEqual([]);
      }
    );

    it.each([false, true])(
      'aborts both stores when enqueuing throws, already aborted: %s',
      async (alreadyAborted) => {
        const hrv = useHrvStorage();
        const originalMeasurement = makeMeasurement();
        const originalAssessment = makeAssessment();
        await hrv.saveMeasurement(originalMeasurement);
        await hrv.saveAssessment(originalAssessment);
        const realPut = IDBObjectStore.prototype.put;
        const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
          this: IDBObjectStore,
          value: unknown
        ) {
          if (this.name === 'assessments') {
            if (alreadyAborted) this.transaction.abort();
            throw new Error('Cannot enqueue assessment');
          }
          return realPut.call(this, value);
        });
        onTestFinished(() => put.mockRestore());

        await expect(
          hrv.replaceHrvState({
            measurements: [makeMeasurement()],
            assessments: [makeAssessment()],
          })
        ).rejects.toThrow('Cannot enqueue assessment');

        expect(await hrv.getMeasurements()).toEqual([originalMeasurement]);
        expect(await hrv.getAssessments()).toEqual([originalAssessment]);
      }
    );

    it('requires legacy cleanup to succeed before replacing assessments', async () => {
      const hrv = useHrvStorage();
      const original = makeAssessment();
      localStorage.setItem('breath-in-flow-assessments', JSON.stringify([original]));
      const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
        throw new Error('legacy cleanup blocked');
      });
      onTestFinished(() => remove.mockRestore());

      await expect(hrv.replaceHrvState({ measurements: [], assessments: [] })).rejects.toThrow(
        /migrat/i
      );
      expect(await hrv.getAssessments()).toEqual([original]);
      expect(localStorage.getItem('breath-in-flow-assessments')).not.toBeNull();

      remove.mockRestore();
      await hrv.replaceHrvState({ measurements: [], assessments: [] });
      await hrv.initialize();
      expect(await hrv.getAssessments()).toEqual([]);
    });

    it('shares in-flight migration between Lab initialization and backup reads', async () => {
      const hrv = useHrvStorage();
      const original = makeAssessment();
      localStorage.setItem('breath-in-flow-assessments', JSON.stringify([original]));
      const put = vi.spyOn(IDBObjectStore.prototype, 'put');
      onTestFinished(() => put.mockRestore());

      const [, snapshot] = await Promise.all([hrv.initialize(), hrv.exportHrvState()]);

      expect(snapshot.assessments).toEqual([original]);
      expect(put).toHaveBeenCalledTimes(1);
    });

    it('exports only valid records from both stores and clears both on replacement', async () => {
      const hrv = useHrvStorage();
      const measurement = makeMeasurement();
      const assessment = makeAssessment();
      await hrv.saveMeasurement(measurement);
      await hrv.saveAssessment(assessment);
      await putRawRecord('measurements', makeMeasurement({ id: ' ' }));
      const cyclic = makeAssessment({ completedAt: new Date(Date.now() + 1000) });
      Object.assign(cyclic, { extra: cyclic });
      await putRawRecord('assessments', cyclic);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      onTestFinished(() => warn.mockRestore());

      expect(await hrv.getLatestAssessment()).toEqual(assessment);
      expect(await hrv.getMeasurementById(' ')).toBeNull();
      expect(await hrv.exportHrvState()).toEqual({
        measurements: [measurement],
        assessments: [assessment],
      });

      await hrv.replaceHrvState({ measurements: [], assessments: [] });
      expect(await hrv.getMeasurements()).toEqual([]);
      expect(await hrv.getAssessments()).toEqual([]);
    });

    it('replaceHrvState swaps prior records for the provided snapshot', async () => {
      const hrv = useHrvStorage();
      await hrv.saveMeasurement(makeMeasurement());

      const replacement = makeMeasurement();
      const replacementAssessment = makeAssessment();
      await hrv.replaceHrvState({
        measurements: [replacement],
        assessments: [replacementAssessment],
      });

      expect((await hrv.getMeasurements()).map((m) => m.id)).toEqual([replacement.id]);
      expect((await hrv.getAssessments()).map((a) => a.id)).toEqual([replacementAssessment.id]);
    });

    it('rejects the replacement before opening a transaction when a record is invalid', async () => {
      const hrv = useHrvStorage();
      const original = makeMeasurement();
      await hrv.saveMeasurement(original);

      const transaction = vi.spyOn(IDBDatabase.prototype, 'transaction');
      onTestFinished(() => transaction.mockRestore());
      const invalid = { ...makeMeasurement(), analysis: {} } as unknown as HrvMeasurement;
      await expect(
        hrv.replaceHrvState({ measurements: [makeMeasurement(), invalid], assessments: [] })
      ).rejects.toThrow();

      expect(transaction).not.toHaveBeenCalled();
      expect(await hrv.getMeasurements()).toEqual([original]);
    });

    it('leaves neither store partially replaced when the transaction aborts', async () => {
      const hrv = useHrvStorage();
      const originalMeasurement = makeMeasurement();
      const originalAssessment = makeAssessment();
      await hrv.saveMeasurement(originalMeasurement);
      await hrv.saveAssessment(originalAssessment);

      const realPut = IDBObjectStore.prototype.put;
      // Abort the single transaction while writing the assessments store. If the
      // implementation used two transactions the measurements write would have
      // already committed, so this proves both stores roll back together.
      const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        value: unknown
      ) {
        if (this.name === 'assessments') {
          this.transaction.abort();
          return {} as IDBRequest;
        }
        return realPut.call(this, value);
      });
      onTestFinished(() => put.mockRestore());

      await expect(
        hrv.replaceHrvState({
          measurements: [makeMeasurement()],
          assessments: [makeAssessment()],
        })
      ).rejects.toMatchObject({ name: 'AbortError' });

      expect(await hrv.getMeasurements()).toEqual([originalMeasurement]);
      expect(await hrv.getAssessments()).toEqual([originalAssessment]);
    });

    it('exposes validated measurement parsing without exposing raw IndexedDB access', () => {
      const hrv = useHrvStorage();
      expect(hrv).not.toHaveProperty('openDB');
      expect(hrv.parseMeasurement(makeMeasurement())).not.toBeNull();
      expect(hrv.parseMeasurement({ id: 'not-a-measurement' })).toBeNull();
    });
  });
});
