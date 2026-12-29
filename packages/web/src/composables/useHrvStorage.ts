import type {
  AssessmentResult,
  DetectionMethod,
  EligibilityWarning,
  HRVAnalysis,
  MeasurementEligibility,
  MetricGroup,
  SensorSource,
} from '@breath-in-flow/shared';
import { AssessmentResultSchema } from '@breath-in-flow/shared';
import { isProxy, toRaw } from 'vue';
import { assertDataWritable } from '@/services/dataReplacement';
import {
  ELIGIBILITY_REASONS,
  hasFiniteNumbers,
  isHrvAnalysis,
  isRecord,
  normalizeLegacyHrvAnalysis,
} from '@/utils/hrvAnalysisValidation';
import {
  assertUniqueRecordIds,
  createStoredRecordWarningLogger,
  restoreDate,
  unwrapReactiveValue,
  validateStoredArray,
} from '@/utils/storedRecordValidation';

export interface HrvMeasurement {
  id: string;
  type: 'quick-check' | 'full-analysis' | 'morning-readiness' | 'freeform' | 'assessment-trial';
  startedAt: Date;
  completedAt: Date;
  durationSeconds: number;
  sensorMode: 'none' | 'camera' | 'accelerometer' | 'dual';
  acquisitionSources?: Array<'ppg' | 'scg'>;
  analysis: HRVAnalysis;
  breathingRateBPM?: number;
  assessmentId?: string;
  notes?: string;
  tags?: string[];
  algorithmVersion?: number;
  eligibility?: MeasurementEligibility;
  sampleProvenance?: {
    sources: SensorSource[];
    detectionMethods: DetectionMethod[];
  };
}

// A detached copy of the HRV database contents for backup/restore work.
export interface HrvStorageSnapshot {
  measurements: HrvMeasurement[];
  assessments: AssessmentResult[];
}

const DB_NAME = 'breath-in-flow-hrv';
const DB_VERSION = 1;
const MEASUREMENT_LABEL = 'IndexedDB pulse variability measurements';
const LEGACY_ASSESSMENTS_KEY = 'breath-in-flow-assessments';
const ASSESSMENTS_MIGRATION_KEY = 'breath-in-flow-assessments-migration-v1';

const MEASUREMENT_TYPES: ReadonlySet<string> = new Set<HrvMeasurement['type']>([
  'quick-check',
  'full-analysis',
  'morning-readiness',
  'freeform',
  'assessment-trial',
]);
const SENSOR_MODES: ReadonlySet<string> = new Set<HrvMeasurement['sensorMode']>([
  'none',
  'camera',
  'accelerometer',
  'dual',
]);
const ELIGIBILITY_WARNINGS = {
  'elevated-artifacts': true,
  'limited-coverage': true,
  'short-recording-sdnn': true,
} satisfies Record<EligibilityWarning, true>;
const METRIC_GROUPS = {
  'average-pulse': true,
  rmssd: true,
  pnn50: true,
  'sdnn-short-recording': true,
  sdnn: true,
  'frequency-domain': true,
  poincare: true,
  'resonance-training': true,
} satisfies Record<MetricGroup, true>;
const PROVENANCE_SOURCES = {
  ppg: true,
  scg: true,
  fused: true,
} satisfies Record<SensorSource, true>;
const REQUIRED_ELIGIBILITY_NUMBERS = [
  'artifactPercentage',
  'meanQuality',
  'observedDurationSeconds',
] as const;
const OPTIONAL_ELIGIBILITY_NUMBERS = ['coveragePercentage', 'maximumGapSeconds'] as const;

function normalizeAssessment(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return { ...value, completedAt: restoreDate(value.completedAt) };
}

function validateAssessment(value: unknown): AssessmentResult | null {
  const parsed = AssessmentResultSchema.safeParse(normalizeAssessment(unwrapReactiveValue(value)));
  return parsed.success ? parsed.data : null;
}

function sanitizeAnalysis(analysis: HRVAnalysis): HRVAnalysis {
  return {
    timeDomain: {
      meanRR: analysis.timeDomain.meanRR,
      sdnn: analysis.timeDomain.sdnn,
      rmssd: analysis.timeDomain.rmssd,
      pnn50: analysis.timeDomain.pnn50,
      meanHR: analysis.timeDomain.meanHR,
      minHR: analysis.timeDomain.minHR,
      maxHR: analysis.timeDomain.maxHR,
      hrRange: analysis.timeDomain.hrRange,
    },
    frequencyDomain: analysis.frequencyDomain.available
      ? {
          available: true,
          value: {
            lfPowerNorm: analysis.frequencyDomain.value.lfPowerNorm,
            hfPowerNorm: analysis.frequencyDomain.value.hfPowerNorm,
            lfHfRatio: analysis.frequencyDomain.value.lfHfRatio,
            lfPeak: analysis.frequencyDomain.value.lfPeak,
            hfPeak: analysis.frequencyDomain.value.hfPeak,
            spectrum: analysis.frequencyDomain.value.spectrum.map((point) => ({
              frequency: point.frequency,
              power: point.power,
            })),
          },
        }
      : { available: false, reason: analysis.frequencyDomain.reason },
    poincare: analysis.poincare.available
      ? {
          available: true,
          value: {
            points: analysis.poincare.value.points.map((point) => ({
              previousInterval: point.previousInterval,
              nextInterval: point.nextInterval,
            })),
          },
        }
      : { available: false, reason: analysis.poincare.reason },
    resonance: analysis.resonance.available
      ? {
          available: true,
          value: {
            peakToTroughAmplitude: analysis.resonance.value.peakToTroughAmplitude,
            waveformSmoothness: analysis.resonance.value.waveformSmoothness,
            phaseSynchrony: analysis.resonance.value.phaseSynchrony,
            lfPeakCount: analysis.resonance.value.lfPeakCount,
            lfPeakAmplitude: analysis.resonance.value.lfPeakAmplitude,
          },
        }
      : { available: false, reason: analysis.resonance.reason },
    quality: {
      totalSamples: analysis.quality.totalSamples,
      artifactsDetected: analysis.quality.artifactsDetected,
      artifactPercentage: analysis.quality.artifactPercentage,
      meanSignalQuality: analysis.quality.meanSignalQuality,
    },
    raw: {
      rrIntervals: [...analysis.raw.rrIntervals],
      timestamps: [...analysis.raw.timestamps],
      instantaneousHR: [...analysis.raw.instantaneousHR],
    },
  };
}

function validateMeasurement(input: unknown): HrvMeasurement | null {
  const value = isProxy(input) ? toRaw(input) : input;
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id.trim()) return null;

  const analysis = normalizeLegacyHrvAnalysis(
    isProxy(value.analysis) ? toRaw(value.analysis) : value.analysis,
    { breathingRateBPM: value.breathingRateBPM }
  );
  if (!isHrvAnalysis(analysis)) return null;

  const startedAt = restoreDate(value.startedAt);
  const completedAt = restoreDate(value.completedAt);
  const acquisitionSources = value.acquisitionSources;
  const acquisitionSourcesAreValid =
    acquisitionSources === undefined ||
    (Array.isArray(acquisitionSources) &&
      acquisitionSources.length > 0 &&
      acquisitionSources.every((source) => source === 'ppg' || source === 'scg') &&
      new Set(acquisitionSources).size === acquisitionSources.length);
  const eligibility = value.eligibility;
  const eligibilityIsValid =
    eligibility === undefined ||
    (isRecord(eligibility) &&
      typeof eligibility.eligible === 'boolean' &&
      Array.isArray(eligibility.reasons) &&
      eligibility.reasons.every(
        (reason) => typeof reason === 'string' && Object.hasOwn(ELIGIBILITY_REASONS, reason)
      ) &&
      Array.isArray(eligibility.warnings) &&
      eligibility.warnings.every(
        (warning) => typeof warning === 'string' && Object.hasOwn(ELIGIBILITY_WARNINGS, warning)
      ) &&
      Array.isArray(eligibility.availableMetrics) &&
      eligibility.availableMetrics.every(
        (metric) => typeof metric === 'string' && Object.hasOwn(METRIC_GROUPS, metric)
      ) &&
      hasFiniteNumbers(eligibility, REQUIRED_ELIGIBILITY_NUMBERS) &&
      OPTIONAL_ELIGIBILITY_NUMBERS.every(
        (key) =>
          eligibility[key] === undefined ||
          (typeof eligibility[key] === 'number' && Number.isFinite(eligibility[key]))
      ) &&
      typeof eligibility.detectedBeatCount === 'number' &&
      Number.isInteger(eligibility.detectedBeatCount) &&
      eligibility.detectedBeatCount >= 0);
  const provenance = value.sampleProvenance;
  const provenanceIsValid =
    provenance === undefined ||
    (isRecord(provenance) &&
      Array.isArray(provenance.sources) &&
      provenance.sources.every(
        (source) => typeof source === 'string' && Object.hasOwn(PROVENANCE_SOURCES, source)
      ) &&
      Array.isArray(provenance.detectionMethods) &&
      provenance.detectionMethods.every((method) => method === 'peak-detected'));

  if (
    typeof value.type !== 'string' ||
    !MEASUREMENT_TYPES.has(value.type) ||
    typeof value.sensorMode !== 'string' ||
    !SENSOR_MODES.has(value.sensorMode) ||
    !acquisitionSourcesAreValid ||
    typeof value.durationSeconds !== 'number' ||
    !Number.isFinite(value.durationSeconds) ||
    !(startedAt instanceof Date) ||
    Number.isNaN(+startedAt) ||
    !(completedAt instanceof Date) ||
    Number.isNaN(+completedAt) ||
    (value.breathingRateBPM !== undefined &&
      (typeof value.breathingRateBPM !== 'number' || !Number.isFinite(value.breathingRateBPM))) ||
    (value.assessmentId !== undefined && typeof value.assessmentId !== 'string') ||
    (value.notes !== undefined && typeof value.notes !== 'string') ||
    (value.tags !== undefined &&
      (!Array.isArray(value.tags) || !value.tags.every((tag) => typeof tag === 'string'))) ||
    (value.algorithmVersion !== undefined &&
      (typeof value.algorithmVersion !== 'number' ||
        !Number.isInteger(value.algorithmVersion) ||
        value.algorithmVersion <= 0)) ||
    !eligibilityIsValid ||
    !provenanceIsValid
  ) {
    return null;
  }

  const measurement: HrvMeasurement = {
    id: value.id,
    type: value.type as HrvMeasurement['type'],
    startedAt,
    completedAt,
    durationSeconds: value.durationSeconds,
    sensorMode: value.sensorMode as HrvMeasurement['sensorMode'],
    analysis: sanitizeAnalysis(analysis),
  };

  if (Array.isArray(acquisitionSources)) {
    measurement.acquisitionSources = [
      ...acquisitionSources,
    ] as HrvMeasurement['acquisitionSources'];
  }
  if (typeof value.breathingRateBPM === 'number') {
    measurement.breathingRateBPM = value.breathingRateBPM;
  }
  if (typeof value.assessmentId === 'string') measurement.assessmentId = value.assessmentId;
  if (typeof value.notes === 'string') measurement.notes = value.notes;
  if (Array.isArray(value.tags)) measurement.tags = [...value.tags] as string[];
  if (typeof value.algorithmVersion === 'number') {
    measurement.algorithmVersion = value.algorithmVersion;
  }
  if (isRecord(eligibility)) {
    measurement.eligibility = {
      eligible: eligibility.eligible as boolean,
      reasons: [...(eligibility.reasons as MeasurementEligibility['reasons'])],
      warnings: [...(eligibility.warnings as MeasurementEligibility['warnings'])],
      availableMetrics: [
        ...(eligibility.availableMetrics as MeasurementEligibility['availableMetrics']),
      ],
      artifactPercentage: eligibility.artifactPercentage as number,
      meanQuality: eligibility.meanQuality as number,
      detectedBeatCount: eligibility.detectedBeatCount as number,
      observedDurationSeconds: eligibility.observedDurationSeconds as number,
      ...(typeof eligibility.coveragePercentage === 'number'
        ? { coveragePercentage: eligibility.coveragePercentage }
        : {}),
      ...(typeof eligibility.maximumGapSeconds === 'number'
        ? { maximumGapSeconds: eligibility.maximumGapSeconds }
        : {}),
    };
  }
  if (isRecord(provenance)) {
    measurement.sampleProvenance = {
      sources: [...(provenance.sources as SensorSource[])],
      detectionMethods: [...(provenance.detectionMethods as DetectionMethod[])],
    };
  }

  return measurement;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      for (const name of ['measurements', 'assessments']) {
        if (db.objectStoreNames.contains(name)) continue;
        const store = db.createObjectStore(name, { keyPath: 'id' });
        store.createIndex('completedAt', 'completedAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function waitForTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    // Both export cursors wait on the same transaction.
    tx.addEventListener('complete', () => resolve());
    tx.addEventListener('error', (event) => reject((event.target as IDBRequest).error));
    tx.addEventListener('abort', () =>
      reject(tx.error ?? new DOMException('Transaction aborted.', 'AbortError'))
    );
  });
}

async function abortTransaction(tx: IDBTransaction, completion: Promise<void>): Promise<void> {
  try {
    tx.abort();
  } catch {
    // A failed request may have already aborted the transaction.
  }
  await completion.catch(() => {});
}

async function saveMeasurement(measurement: HrvMeasurement): Promise<void> {
  const dto = validateMeasurement(measurement);
  if (!dto) throw new TypeError('Cannot save an invalid pulse variability measurement.');

  const db = await openDB();
  try {
    assertDataWritable();
    const tx = db.transaction('measurements', 'readwrite');
    tx.objectStore('measurements').put(dto);
    await waitForTransaction(tx);
  } finally {
    db.close();
  }
}

/** Saves new notes on a reading. Returns false if it was deleted or its notes changed since they were read. */
async function updateMeasurementNotes(
  { id, notes: previousNotes }: HrvMeasurement,
  notes: string | undefined
): Promise<boolean> {
  const db = await openDB();
  try {
    assertDataWritable();
    const tx = db.transaction('measurements', 'readwrite');
    const store = tx.objectStore('measurements');
    const request: IDBRequest<HrvMeasurement | undefined> = store.get(id);
    let isUpdated = false;
    request.onsuccess = () => {
      const stored = request.result;
      if (!stored || stored.notes !== previousNotes) return;
      store.put({ ...stored, notes });
      isUpdated = true;
    };
    await waitForTransaction(tx);
    return isUpdated;
  } finally {
    db.close();
  }
}

function parseStoredRecord<T>(
  value: unknown,
  validate: (value: unknown) => T | null,
  warnings: ReturnType<typeof createStoredRecordWarningLogger>,
  index: number
): T | null {
  try {
    const record = validate(value);
    if (record === null) warnings.warn(index);
    return record;
  } catch (error) {
    warnings.warn(index, error);
    return null;
  }
}

async function readRecordsFromStore<T>(
  store: IDBObjectStore,
  validate: (value: unknown) => T | null,
  label: string,
  limit?: number
): Promise<T[]> {
  const results: T[] = [];
  const warnings = createStoredRecordWarningLogger(label);
  let recordIndex = 0;
  const request = store.index('completedAt').openCursor(null, 'prev');
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return;
    const record = parseStoredRecord(cursor.value, validate, warnings, recordIndex++);
    if (record !== null) results.push(record);
    if (!limit || results.length < limit) cursor.continue();
  };

  await waitForTransaction(store.transaction);
  warnings.summarize();
  return results;
}

function readMeasurements(tx: IDBTransaction, limit?: number) {
  return readRecordsFromStore(
    tx.objectStore('measurements'),
    validateMeasurement,
    MEASUREMENT_LABEL,
    limit
  );
}

async function getMeasurements(options?: { limit?: number }): Promise<HrvMeasurement[]> {
  const db = await openDB();
  try {
    return await readMeasurements(db.transaction('measurements', 'readonly'), options?.limit);
  } finally {
    db.close();
  }
}

async function getMeasurementById(id: string): Promise<HrvMeasurement | null> {
  const db = await openDB();
  try {
    const tx = db.transaction('measurements', 'readonly');
    const request = tx.objectStore('measurements').get(id);
    await waitForTransaction(tx);
    if (request.result === undefined) return null;
    const warnings = createStoredRecordWarningLogger(MEASUREMENT_LABEL);
    const measurement = parseStoredRecord(request.result, validateMeasurement, warnings, 0);
    warnings.summarize();
    return measurement;
  } finally {
    db.close();
  }
}

async function deleteMeasurement(id: string): Promise<void> {
  const db = await openDB();
  try {
    assertDataWritable();
    const tx = db.transaction('measurements', 'readwrite');
    tx.objectStore('measurements').delete(id);
    await waitForTransaction(tx);
  } finally {
    db.close();
  }
}

async function hasAnyMeasurements(): Promise<boolean> {
  return (await getMeasurements({ limit: 1 })).length > 0;
}

async function saveAssessment(result: AssessmentResult): Promise<void> {
  const dto = validateAssessment(result);
  if (!dto) throw new TypeError('Cannot save an invalid resonance assessment.');

  const db = await openDB();
  try {
    assertDataWritable();
    const tx = db.transaction('assessments', 'readwrite');
    tx.objectStore('assessments').put(dto);
    await waitForTransaction(tx);
  } finally {
    db.close();
  }
}

function readAssessments(tx: IDBTransaction, limit?: number) {
  return readRecordsFromStore(
    tx.objectStore('assessments'),
    validateAssessment,
    'IndexedDB resonance assessments',
    limit
  );
}

async function getAssessments(options?: { limit?: number }): Promise<AssessmentResult[]> {
  const db = await openDB();
  try {
    return await readAssessments(db.transaction('assessments', 'readonly'), options?.limit);
  } finally {
    db.close();
  }
}

async function getLatestAssessment(): Promise<AssessmentResult | null> {
  const results = await getAssessments({ limit: 1 });
  return results[0] ?? null;
}

async function performLegacyAssessmentMigration(): Promise<void> {
  if (typeof localStorage === 'undefined') return;

  let stored: string | null;
  try {
    if (localStorage.getItem(ASSESSMENTS_MIGRATION_KEY) === 'complete') return;
    stored = localStorage.getItem(LEGACY_ASSESSMENTS_KEY);
  } catch (error) {
    throw new Error('Could not read legacy assessments for migration.', { cause: error });
  }
  if (!stored) return;

  try {
    const assessments = validateStoredArray({
      key: LEGACY_ASSESSMENTS_KEY,
      value: stored,
      schema: AssessmentResultSchema,
      normalize: normalizeAssessment,
    });
    const db = await openDB();
    try {
      const tx = db.transaction('assessments', 'readwrite');
      const completion = waitForTransaction(tx);
      try {
        for (const assessment of assessments) {
          tx.objectStore('assessments').put(assessment);
        }
      } catch (error) {
        await abortTransaction(tx, completion);
        throw error;
      }
      await completion;
    } finally {
      db.close();
    }
    localStorage.removeItem(LEGACY_ASSESSMENTS_KEY);
    localStorage.setItem(ASSESSMENTS_MIGRATION_KEY, 'complete');
  } catch (error) {
    throw new Error('Could not finish legacy assessment migration.', { cause: error });
  }
}

let legacyMigration: Promise<void> | undefined;

async function migrateLegacyAssessments({ throwOnError = false } = {}): Promise<void> {
  // Lab initialization and backup operations must await the same migration.
  // Otherwise a delayed importer could put legacy records back after a restore.
  const migration = (legacyMigration ??= performLegacyAssessmentMigration());
  try {
    await migration;
  } catch (error) {
    if (throwOnError) throw error;
    console.warn('Failed to migrate assessments from localStorage:', error);
  } finally {
    if (legacyMigration === migration) legacyMigration = undefined;
  }
}

async function exportHrvState(): Promise<HrvStorageSnapshot> {
  await migrateLegacyAssessments({ throwOnError: true });
  const db = await openDB();
  try {
    // Read both stores in one readonly transaction for a consistent snapshot and a single DB open.
    const tx = db.transaction(['measurements', 'assessments'], 'readonly');
    const [measurements, assessments] = await Promise.all([
      readMeasurements(tx),
      readAssessments(tx),
    ]);
    return { measurements, assessments };
  } finally {
    db.close();
  }
}

async function replaceHrvState(snapshot: HrvStorageSnapshot): Promise<void> {
  // Validate every record up front so an invalid entry rejects the whole
  // replacement before any store is touched.
  const measurements = snapshot.measurements.map((measurement) => {
    const dto = validateMeasurement(measurement);
    if (!dto) throw new TypeError('Cannot restore an invalid pulse variability measurement.');
    return dto;
  });
  const assessments = snapshot.assessments.map((assessment) => {
    const dto = validateAssessment(assessment);
    if (!dto) throw new TypeError('Cannot restore an invalid resonance assessment.');
    return dto;
  });

  assertUniqueRecordIds(measurements, 'Measurements');
  assertUniqueRecordIds(assessments, 'Assessments');
  // Finish migration before replacing data, or a later Lab initialization could
  // merge the stale localStorage source into the restored database.
  await migrateLegacyAssessments({ throwOnError: true });
  await writeHrvState(measurements, assessments);
}

async function writeHrvState(
  measurements: HrvMeasurement[],
  assessments: AssessmentResult[]
): Promise<void> {
  const db = await openDB();
  try {
    // One transaction spanning both stores makes the replacement atomic: an
    // abort rolls both stores back rather than leaving one partially replaced.
    const tx = db.transaction(['measurements', 'assessments'], 'readwrite');
    const completion = waitForTransaction(tx);
    try {
      const measurementsStore = tx.objectStore('measurements');
      const assessmentsStore = tx.objectStore('assessments');
      measurementsStore.clear();
      assessmentsStore.clear();
      for (const measurement of measurements) measurementsStore.put(measurement);
      for (const assessment of assessments) assessmentsStore.put(assessment);
    } catch (error) {
      // A synchronous DataCloneError/put failure does not automatically abort
      // queued clears and writes. Explicitly abort before reporting failure.
      await abortTransaction(tx, completion);
      throw error;
    }
    await completion;
  } finally {
    db.close();
  }
}

async function clearHrvData(): Promise<void> {
  // Finish any import already in flight and remove its source before clearing
  // the database so old assessments cannot reappear the next time Lab opens.
  await legacyMigration?.catch(() => {});
  localStorage.removeItem(LEGACY_ASSESSMENTS_KEY);
  localStorage.removeItem(ASSESSMENTS_MIGRATION_KEY);
  await writeHrvState([], []);
}

const initialize: () => Promise<void> = migrateLegacyAssessments;

export function useHrvStorage() {
  return {
    saveMeasurement,
    updateMeasurementNotes,
    getMeasurements,
    getMeasurementById,
    deleteMeasurement,
    hasAnyMeasurements,
    saveAssessment,
    getAssessments,
    getLatestAssessment,
    exportHrvState,
    replaceHrvState,
    clearHrvData,
    parseMeasurement: validateMeasurement,
    initialize,
    migrateLegacyAssessments,
  };
}
