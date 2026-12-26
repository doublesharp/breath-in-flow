import type {
  AssessmentResult,
  BreathingConfig,
  Session,
  SoundTheme,
  UserPreferences,
} from '@breath-in-flow/shared';
import {
  AppConfig,
  AssessmentResultSchema,
  BACKUP_FORMAT_VERSION,
  BackupEnvelopeShapeSchema,
  BreathingConfigSchema,
  MAX_BACKUP_BYTES,
  SessionSchema,
} from '@breath-in-flow/shared';
import type { HrvMeasurement, HrvStorageSnapshot } from '@/composables/useHrvStorage';
import type { PracticeStorageSnapshot } from '@/composables/useStorage';
import { assertUniqueRecordIds, type SafeParseSchema } from '@/utils/storedRecordValidation';

// ---------------------------------------------------------------------------
// Dependency-injection surface
// ---------------------------------------------------------------------------

// Every persistence backend the backup coordinator touches is injected so the
// UI can wire the real composables while tests can drive each failure mode
// (export throws, write throws, read-back drift, rollback throws) deterministically.
export interface BackupRepositories {
  practice: {
    exportState(): PracticeStorageSnapshot;
    // May write some localStorage keys before throwing; undo must be registered
    // before this call. All other replacements below must be atomic on failure.
    replaceState(value: PracticeStorageSnapshot): void;
  };
  hrv: {
    exportState(): Promise<HrvStorageSnapshot>;
    // Rejection means neither store changed, including synchronous enqueue errors.
    replaceState(value: HrvStorageSnapshot): Promise<void>;
    // The HRV store owns measurement validation; the coordinator never touches
    // raw IndexedDB records, it validates through this repository-provided parser.
    parseMeasurement(value: unknown): HrvMeasurement | null;
  };
  preferences: {
    exportState(): UserPreferences | null;
    replaceState(value: UserPreferences | null): void;
  };
  lastConfig: {
    read(): BreathingConfig | null;
    replace(value: BreathingConfig | null): void;
  };
}

// ---------------------------------------------------------------------------
// Public value types
// ---------------------------------------------------------------------------

// The fully validated, Date-restored payload ready to be written by restoreBackup.
export interface ParsedBackup {
  exportedAt: string;
  data: BackupData;
}

interface BackupData {
  preferences: UserPreferences | null;
  configs: BreathingConfig[];
  sessions: Session[];
  soundTheme: SoundTheme;
  lastConfig: BreathingConfig | null;
  measurements: HrvMeasurement[];
  assessments: AssessmentResult[];
}

// The restore pipeline is a strict linear progression; the stage names let the
// UI report exactly where a restore stopped and whether the original state
// survived. 'rollback' is terminal: it always signals possible inconsistency.
export type BackupRestoreStage = 'validate' | 'snapshot' | 'write' | 'verify' | 'rollback';

export class BackupRestoreError extends Error {
  readonly stage: BackupRestoreStage;
  readonly reason?: unknown;

  constructor(stage: BackupRestoreStage, message: string, reason?: unknown) {
    super(message);
    this.name = 'BackupRestoreError';
    this.stage = stage;
    this.reason = reason;
  }
}

/** Thrown in place of a file that could not be restored later. */
export class BackupTooLargeError extends Error {
  constructor() {
    super(
      'This backup is over 100 MB, more than the app can restore. Delete some older pulse results, then export again.'
    );
    this.name = 'BackupTooLargeError';
  }
}

// ---------------------------------------------------------------------------
// Data helpers (pure)
// ---------------------------------------------------------------------------

// Date fields that live inside practice/config/session/assessment records and
// must be re-hydrated to Date instances before nested schema validation.
const DATE_FIELDS = ['startedAt', 'completedAt', 'createdAt', 'updatedAt'] as const;

// Serialized backups carry dates as ISO strings; restore them in place so the
// nested schemas (which require z.date()) accept the record.
function restoreDates(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(restoreDates);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, nested]) => [
      key,
      DATE_FIELDS.includes(key as (typeof DATE_FIELDS)[number]) && typeof nested === 'string'
        ? new Date(nested)
        : restoreDates(nested),
    ])
  );
}

// Compares data in place, because a phone may not have room for copies of years of pulse readings.
// Array order counts, so a reordering bug surfaces as a mismatch. Fields match in any order, and an
// undefined field equals a missing one, as it does in a JSON file.
function isSameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && a.getTime() === b.getTime();
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => isSameData(item, b[index]))
    );
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return (
    Object.keys(left).every((key) => isSameData(left[key], right[key])) &&
    Object.keys(right).every((key) => key in left || right[key] === undefined)
  );
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

// ---------------------------------------------------------------------------
// Validation (pure). The person restoring sees these messages.
// ---------------------------------------------------------------------------

const NOT_A_BACKUP = 'This file isn’t a Breath in Flow backup. Your data was not changed.';
const TOO_LARGE_TO_RESTORE =
  'This file is too large to be a Breath in Flow backup. Your data was not changed.';

function damagedRecord(kind: string, reason?: unknown): BackupRestoreError {
  return new BackupRestoreError(
    'validate',
    `This backup has a damaged ${kind}, so nothing was restored. Try an earlier backup.`,
    reason
  );
}

function validateRecord<T>(schema: SafeParseSchema<T>, raw: unknown, kind: string): T {
  const parsed = schema.safeParse(restoreDates(raw));
  if (!parsed.success) throw damagedRecord(kind, parsed.error);
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Coordinator
// ---------------------------------------------------------------------------

export interface BackupService {
  /** The JSON text of the backup file, in parts. Joining years of pulse readings could take more memory than a phone has. */
  createBackup(): Promise<string[]>;
  parseBackupText(text: string, sizeBytes?: number): ParsedBackup;
  parseBackupFile(file: Blob): Promise<ParsedBackup>;
  restoreBackup(parsed: ParsedBackup): Promise<void>;
}

export function createBackupService(repositories: BackupRepositories): BackupService {
  // Reads every store.
  async function currentData(): Promise<BackupData> {
    const practice = repositories.practice.exportState();
    const preferences = repositories.preferences.exportState();
    const lastConfig = repositories.lastConfig.read();
    const hrv = await repositories.hrv.exportState();
    return {
      preferences,
      configs: practice.configs,
      sessions: practice.sessions,
      soundTheme: practice.soundTheme,
      lastConfig,
      measurements: hrv.measurements,
      assessments: hrv.assessments,
    };
  }

  async function createBackup(): Promise<string[]> {
    const { measurements, ...data } = await currentData();
    const envelope = {
      formatVersion: BACKUP_FORMAT_VERSION,
      metadata: {
        appVersion: AppConfig.version,
        exportedAt: new Date().toISOString(),
      },
      data,
    };
    const parts: string[] = [];
    let bytes = 0;
    const add = (part: string) => {
      bytes += byteLength(part);
      if (bytes > MAX_BACKUP_BYTES) throw new BackupTooLargeError();
      parts.push(part);
    };
    // Reopens the two closing braces to add the readings, which are nearly all of a backup, one by one.
    add(`${JSON.stringify(envelope).slice(0, -2)},"measurements":[`);
    for (const [index, measurement] of measurements.entries()) {
      add(`${index ? ',' : ''}${JSON.stringify(measurement)}`);
    }
    add(']}}');
    return parts;
  }

  function parseBackupText(text: string, sizeBytes?: number): ParsedBackup {
    // Enforce the byte ceiling first so an oversize payload is rejected before
    // any further work (parseBackupFile guarantees the same before it reads).
    const bytes = sizeBytes ?? byteLength(text);
    if (bytes > MAX_BACKUP_BYTES) {
      throw new BackupRestoreError('validate', TOO_LARGE_TO_RESTORE);
    }

    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch (error) {
      throw new BackupRestoreError('validate', NOT_A_BACKUP, error);
    }

    // Strict envelope shape first: rejects unknown top-level/data fields and any
    // unsupported formatVersion, and validates preferences + soundTheme inline.
    const envelopeResult = BackupEnvelopeShapeSchema.safeParse(raw);
    if (!envelopeResult.success) {
      throw new BackupRestoreError('validate', NOT_A_BACKUP, envelopeResult.error);
    }
    const { metadata, data } = envelopeResult.data;

    // Then nested validation of the opaque (z.unknown) collections.
    const configs = data.configs.map((config) =>
      validateRecord(BreathingConfigSchema, config, 'routine')
    );
    const sessions = data.sessions.map((session) =>
      validateRecord(SessionSchema, session, 'session')
    );
    const assessments = data.assessments.map((assessment) =>
      validateRecord(AssessmentResultSchema, assessment, 'assessment')
    );
    const measurements = data.measurements.map((measurement) => {
      const parsedMeasurement = repositories.hrv.parseMeasurement(measurement);
      if (!parsedMeasurement) throw damagedRecord('pulse reading');
      return parsedMeasurement;
    });
    const lastConfig =
      data.lastConfig === null
        ? null
        : validateRecord(BreathingConfigSchema, data.lastConfig, 'routine');

    try {
      assertUniqueRecordIds(configs, 'Breathing configs');
      assertUniqueRecordIds(sessions, 'Sessions');
      assertUniqueRecordIds(measurements, 'Measurements');
      assertUniqueRecordIds(assessments, 'Assessments');
    } catch (error) {
      throw damagedRecord('record', error);
    }

    return {
      exportedAt: metadata.exportedAt,
      data: {
        preferences: data.preferences,
        configs,
        sessions,
        soundTheme: data.soundTheme,
        lastConfig,
        measurements,
        assessments,
      },
    };
  }

  async function parseBackupFile(file: Blob): Promise<ParsedBackup> {
    // Reject on declared size BEFORE reading a single byte of the file.
    if (file.size > MAX_BACKUP_BYTES) {
      throw new BackupRestoreError('validate', TOO_LARGE_TO_RESTORE);
    }
    const text = await file.text();
    return parseBackupText(text, file.size);
  }

  async function restoreBackup(parsed: ParsedBackup): Promise<void> {
    const expected = parsed.data;

    // --- SNAPSHOT: capture every store BEFORE any write. No writes have
    // happened yet, so a snapshot failure needs no rollback. ---
    let original: BackupData;
    try {
      original = await currentData();
    } catch (error) {
      throw new BackupRestoreError(
        'snapshot',
        'Failed to capture current state before restore.',
        error
      );
    }

    const replacePractice = ({ configs, sessions, soundTheme }: BackupData) =>
      repositories.practice.replaceState({ configs, sessions, soundTheme });
    const replaceHrv = ({ measurements, assessments }: BackupData) =>
      repositories.hrv.replaceState({ measurements, assessments });

    // Register atomic stores only after they commit. Retrying a failed atomic
    // write can fail again and prevent undoing stores that actually changed.
    const undoWrites: Array<() => void | Promise<void>> = [];
    const rollback = async (): Promise<void> => {
      const errors: unknown[] = [];
      for (const undo of [...undoWrites].reverse()) {
        try {
          await undo();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, 'Failed to restore one or more stores.');
    };

    // Roll back, confirm the original state is truly back, then throw. If the
    // rollback itself throws OR does not restore the original state, that is
    // reported as stage 'rollback' — never as the original stage, and never as
    // success — because the data may now be inconsistent.
    const rollbackAndThrow = async (stage: BackupRestoreStage, reason: unknown): Promise<never> => {
      try {
        await rollback();
        if (!isSameData(await currentData(), original)) {
          throw new BackupRestoreError(
            'rollback',
            'Rollback did not restore the original state.',
            reason
          );
        }
      } catch (rollbackError) {
        if (rollbackError instanceof BackupRestoreError) throw rollbackError;
        throw new BackupRestoreError(
          'rollback',
          'Rollback failed; data may be inconsistent.',
          rollbackError
        );
      }
      throw new BackupRestoreError(
        stage,
        `Restore failed during the ${stage} stage; original state restored.`,
        reason
      );
    };

    // --- WRITE: practice, preferences, last-config, then the atomic HRV replace. ---
    try {
      // Practice spans separate localStorage keys and may need compensation even
      // when the call throws. The remaining repositories guarantee atomic failure.
      undoWrites.push(() => replacePractice(original));
      replacePractice(expected);
      repositories.preferences.replaceState(expected.preferences);
      undoWrites.push(() => repositories.preferences.replaceState(original.preferences));
      repositories.lastConfig.replace(expected.lastConfig);
      undoWrites.push(() => repositories.lastConfig.replace(original.lastConfig));
      await replaceHrv(expected);
      undoWrites.push(() => replaceHrv(original));
    } catch (error) {
      return rollbackAndThrow('write', error);
    }

    // --- VERIFY: read every store back and require it to match what we wrote. ---
    let readBack: BackupData;
    try {
      readBack = await currentData();
    } catch (error) {
      return rollbackAndThrow('verify', error);
    }
    if (!isSameData(readBack, expected)) {
      return rollbackAndThrow(
        'verify',
        new Error('Read-back verification did not match the restored backup.')
      );
    }
  }

  return { createBackup, parseBackupText, parseBackupFile, restoreBackup };
}
