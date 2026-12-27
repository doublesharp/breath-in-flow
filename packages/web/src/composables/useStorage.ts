import { ref, computed, isProxy, toRaw, type Ref } from 'vue';
import { v4 as uuidv4 } from 'uuid';
import type {
  BreathingConfig,
  CreateBreathingConfig,
  Session,
  SessionCheckIn,
  SessionSet,
  ExtendedHoldRecord,
  SoundTheme,
} from '@breath-in-flow/shared';
import {
  BreathingConfigSchema,
  DEFAULT_BREATHING_CONFIG,
  SessionCheckInSchema,
  SessionSchema,
  SoundThemeSchema,
} from '@breath-in-flow/shared';
import {
  assertUniqueRecordIds,
  validateStoredArray,
  type SafeParseSchema,
} from '@/utils/storedRecordValidation';
import {
  CONFIGS_STORAGE_KEY,
  LAB_ASSESSMENT_CARD_DISMISSED_STORAGE_KEY,
  LAB_CTA_DISMISSED_STORAGE_KEY,
  LAST_CONFIG_STORAGE_KEY,
  RESTART_SIGNAL_KEY,
  SESSIONS_STORAGE_KEY,
  SKIP_CHECK_INS_STORAGE_KEY,
  SOUND_THEME_STORAGE_KEY,
} from '@/constants/storageKeys';

// A detached, non-reactive copy of practice state for backup/restore work.
export interface PracticeStorageSnapshot {
  configs: BreathingConfig[];
  sessions: Session[];
  soundTheme: SoundTheme;
}

export class PracticeStorageError extends Error {
  constructor(operation: string, options?: ErrorOptions) {
    super(`${operation} could not be saved. Your previous data is still intact.`, options);
    this.name = 'PracticeStorageError';
  }
}

// The last serialized value avoids revalidating the whole list on unchanged reads.
const loaded = new Map<string, string | undefined>();
const configs = ref<BreathingConfig[]>([]);
const sessions = ref<Session[]>([]);
const soundTheme = ref<SoundTheme>('wood');
const practiceResetVersion = ref(0);

const STORAGE_DATE_FIELDS = ['startedAt', 'completedAt', 'createdAt', 'updatedAt'] as const;

function loadValueFromStorage(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch (e) {
    console.error(`Failed to load ${key} from storage:`, e);
    return undefined;
  }
}

function loadStringFromStorage(key: string): string | undefined {
  return loadValueFromStorage(key);
}

function restoreDateFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(restoreDateFields);
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, nestedValue]) => [
      key,
      STORAGE_DATE_FIELDS.includes(key as (typeof STORAGE_DATE_FIELDS)[number]) && nestedValue
        ? new Date(nestedValue as string)
        : restoreDateFields(nestedValue),
    ])
  );
}

function loadConfigs(value: string | undefined) {
  configs.value = validateStoredArray({
    key: CONFIGS_STORAGE_KEY,
    value,
    schema: BreathingConfigSchema,
    normalize: restoreDateFields,
    getId: (config) => config.id,
  });
  loaded.set(CONFIGS_STORAGE_KEY, value);
}

function loadSessions(value: string | undefined) {
  sessions.value = validateStoredArray({
    key: SESSIONS_STORAGE_KEY,
    value,
    schema: SessionSchema,
    normalize: restoreDateFields,
    getId: (session) => session.id,
  });
  loaded.set(SESSIONS_STORAGE_KEY, value);
}

// Storage events arrive after the current task. Always check for intervening
// writes before deriving a replacement list, even if no event has fired yet.
function refresh(key: string) {
  const value = localStorage.getItem(key) ?? undefined;
  if (loaded.get(key) === value) return;
  if (key === CONFIGS_STORAGE_KEY) loadConfigs(value);
  else loadSessions(value);
}

function loadFromStorage() {
  loadConfigs(loadValueFromStorage(CONFIGS_STORAGE_KEY));
  loadSessions(loadValueFromStorage(SESSIONS_STORAGE_KEY));
  const storedTheme = loadStringFromStorage(SOUND_THEME_STORAGE_KEY);
  if (storedTheme) {
    const parsedTheme = SoundThemeSchema.safeParse(storedTheme);
    soundTheme.value = parsedTheme.success ? parsedTheme.data : 'wood';
  }
}

// Writes the current practice state to localStorage. Throws on failure so
// callers that need to react to a failed write (e.g. restore) can roll back.
function persistPracticeState() {
  const routines = JSON.stringify(configs.value);
  const journal = JSON.stringify(sessions.value);
  localStorage.setItem(CONFIGS_STORAGE_KEY, routines);
  localStorage.setItem(SESSIONS_STORAGE_KEY, journal);
  localStorage.setItem(SOUND_THEME_STORAGE_KEY, soundTheme.value);
  loaded.set(CONFIGS_STORAGE_KEY, routines);
  loaded.set(SESSIONS_STORAGE_KEY, journal);
}

// Writes the next records before showing them, so a failed write leaves both the
// saved data and the app state as they were.
function commitRecords<T>(state: Ref<T[]>, storageKey: string, operation: string, next: T[]) {
  try {
    const value = JSON.stringify(next);
    localStorage.setItem(storageKey, value);
    loaded.set(storageKey, value);
  } catch (error) {
    throw new PracticeStorageError(operation, { cause: error });
  }
  state.value = next;
}

function commitConfigs(next: BreathingConfig[]) {
  commitRecords(configs, CONFIGS_STORAGE_KEY, 'Your routine', next);
}

function commitSessions(next: Session[], operation = 'Your session') {
  commitRecords(sessions, SESSIONS_STORAGE_KEY, operation, next);
}

// Loading skips records that fail their schema, so saving one would lose it on the
// next launch. Refuse it while the person can still correct it. The parsed record is
// a plain copy that shares nothing with the caller.
function parseStorable<T>(schema: SafeParseSchema<T>, record: unknown, operation: string): T {
  const parsed = schema.safeParse(record);
  if (!parsed.success) throw new PracticeStorageError(operation, { cause: parsed.error });
  return parsed.data;
}

function replaceAt<T>(records: T[], index: number, record: T): T[] {
  return records.map((existing, position) => (position === index ? record : existing));
}

// Initialize storage
loadFromStorage();

// The browser releases a Web Lock when its document goes away, including on
// a crash. Unlike a heartbeat, this remains valid in a throttled background tab.
const owners = new Map<string, () => void>();
const ownerKey = (id: string) => `breath-in-flow:practice:${id}`;
function claimSession(id: string) {
  if (!navigator.locks || owners.has(id)) return;
  const lifetime = new Promise<void>((resolve) => owners.set(id, resolve));
  void navigator.locks.request(ownerKey(id), () => lifetime).catch(() => owners.delete(id));
}

function releaseSession(id: string) {
  owners.get(id)?.();
  owners.delete(id);
}

function recoverSession(id: string) {
  try {
    refresh(SESSIONS_STORAGE_KEY);
    const records = toRaw(sessions.value);
    const index = records.findIndex((s) => s.id === id && s.status === 'IN_PROGRESS');
    if (index < 0) return;
    commitSessions(
      replaceAt(records, index, { ...records[index], status: 'CANCELLED', completedAt: new Date() })
    );
  } catch (error) {
    console.error('Failed to reconcile an interrupted breathing session:', error);
  }
}

for (const { id, status } of sessions.value) {
  if (status !== 'IN_PROGRESS' || !id) continue;
  if (navigator.locks) {
    void navigator.locks
      .request(ownerKey(id), { ifAvailable: true }, (lock) => {
        if (lock) recoverSession(id);
      })
      .catch((error) => console.warn('Could not check for a running practice:', error));
  } else recoverSession(id);
}

// Every tab keeps its own copy of these records and writes whole lists. Reload when
// another tab saves, or the next write here would erase what it added. Browsers send
// this event only to the other tabs; a null key means storage was cleared.
window.addEventListener('storage', ({ key, newValue }) => {
  if (key === RESTART_SIGNAL_KEY && newValue) {
    window.location.reload();
    return;
  }
  const isPracticeData =
    key === null ||
    key === CONFIGS_STORAGE_KEY ||
    key === SESSIONS_STORAGE_KEY ||
    key === SOUND_THEME_STORAGE_KEY;
  if (isPracticeData) loadFromStorage();
});

// Erasing or restoring replaces everything at once. Another window may still hold an unfinished
// practice, assessment, or note from before, so it starts over instead of writing that back.
export function restartOtherWindows(): void {
  try {
    localStorage.setItem(RESTART_SIGNAL_KEY, uuidv4());
    localStorage.removeItem(RESTART_SIGNAL_KEY);
  } catch (error) {
    console.warn('Unable to restart the other windows:', error);
  }
}

// For testing: reset the storage state
export function resetStorageForTesting() {
  configs.value = [];
  sessions.value = [];
  loaded.clear();
  for (const id of owners.keys()) releaseSession(id);
  soundTheme.value = 'wood';
}

function unwrapReactiveValue(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (value === null || typeof value !== 'object') return value;

  const source = isProxy(value) ? toRaw(value) : value;
  if (source instanceof Date) return new Date(source.getTime());

  const existing = seen.get(source);
  if (existing) return existing;

  if (Array.isArray(source)) {
    const result: unknown[] = [];
    seen.set(source, result);
    source.forEach((item) => result.push(unwrapReactiveValue(item, seen)));
    return result;
  }

  const result: Record<string | symbol, unknown> = {};
  seen.set(source, result);
  for (const key of Reflect.ownKeys(source)) {
    result[key] = unwrapReactiveValue(Reflect.get(source, key), seen);
  }
  return result;
}

// Produces a detached, non-reactive deep copy. Vue's toRaw is shallow, so
// recursively unwrap nested proxies before asking structuredClone to preserve
// Date instances and other supported platform values.
function detachForExport<T>(value: T): T {
  const source = unwrapReactiveValue(value);

  try {
    if (typeof structuredClone === 'function') {
      return structuredClone(source) as T;
    }
  } catch (error) {
    console.warn('structuredClone failed, falling back to JSON copy', error);
  }

  return JSON.parse(JSON.stringify(source)) as T;
}

export function useStorage() {
  // Config operations
  function createConfig(input: CreateBreathingConfig): BreathingConfig {
    refresh(CONFIGS_STORAGE_KEY);
    const config = parseStorable(
      BreathingConfigSchema,
      { ...input, id: uuidv4(), createdAt: new Date(), updatedAt: new Date() },
      'Your routine'
    );
    commitConfigs([...toRaw(configs.value), config]);
    return config;
  }

  function getConfig(id: string): BreathingConfig | undefined {
    return configs.value.find((c) => c.id === id);
  }

  function getAllConfigs(): BreathingConfig[] {
    return configs.value;
  }

  function updateConfig(
    id: string,
    updates: Partial<CreateBreathingConfig>,
    expected?: BreathingConfig
  ): BreathingConfig | undefined {
    refresh(CONFIGS_STORAGE_KEY);
    const current = toRaw(configs.value);
    const index = current.findIndex((c) => c.id === id);
    if (index === -1) return undefined;

    if (
      expected &&
      JSON.stringify(current[index]) !== JSON.stringify(BreathingConfigSchema.parse(expected))
    )
      return undefined;
    const updatedAt = new Date(
      Math.max(Date.now(), (current[index].updatedAt?.getTime() ?? 0) + 1)
    );
    const updated = parseStorable(
      BreathingConfigSchema,
      { ...current[index], ...updates, updatedAt },
      'Your routine'
    );
    commitConfigs(replaceAt(current, index, updated));
    return configs.value[index];
  }

  function deleteConfig(id: string): boolean {
    refresh(CONFIGS_STORAGE_KEY);
    const current = toRaw(configs.value);
    const next = current.filter((c) => c.id !== id);
    if (next.length === current.length) return false;

    commitConfigs(next);
    return true;
  }

  // Session operations
  function createSession(config: BreathingConfig, checkIn?: SessionCheckIn): Session {
    refresh(SESSIONS_STORAGE_KEY);
    const session = parseStorable(
      SessionSchema,
      {
        id: uuidv4(),
        configId: config.id,
        configSnapshot: config,
        status: 'IN_PROGRESS',
        targetSets: config.targetSets,
        startedAt: new Date(),
        ...(checkIn ? { checkIn } : {}),
      },
      'Your session'
    );
    claimSession(session.id!);
    try {
      commitSessions([session, ...toRaw(sessions.value)]);
    } catch (error) {
      releaseSession(session.id!);
      throw error;
    }
    return session;
  }

  // Puts back the record of a practice still under way when another window has removed it.
  function restoreSession(session: Session): void {
    refresh(SESSIONS_STORAGE_KEY);
    if (sessions.value.some(({ id }) => id === session.id)) return;
    const restored = parseStorable(SessionSchema, toRaw(session), 'Your session');
    commitSessions([restored, ...toRaw(sessions.value)]);
    if (restored.id && restored.status === 'IN_PROGRESS') claimSession(restored.id);
  }

  function getSession(id: string, refreshFirst = false): Session | undefined {
    if (refreshFirst) refresh(SESSIONS_STORAGE_KEY);
    return sessions.value.find((s) => s.id === id);
  }

  function getAllSessions(): Session[] {
    return sessions.value;
  }

  function getRecentSessions(limit: number = 10): Session[] {
    return sessions.value.slice(0, limit);
  }

  function updateSession(id: string, updates: Partial<Session>): Session | undefined {
    refresh(SESSIONS_STORAGE_KEY);
    const current = toRaw(sessions.value);
    const index = current.findIndex((s) => s.id === id);
    if (index === -1) return undefined;

    const updated = parseStorable(SessionSchema, { ...current[index], ...updates }, 'Your session');
    commitSessions(replaceAt(current, index, updated));
    if (updated.status !== 'IN_PROGRESS') releaseSession(id);
    return sessions.value[index];
  }

  function addSetToSession(sessionId: string, set: SessionSet): Session | undefined {
    const session = getSession(sessionId);
    if (!session) return undefined;

    const sets = [...session.sets, set];
    return updateSession(sessionId, {
      sets,
      completedSets: sets.filter((s) => s.completedAt).length,
    });
  }

  function addExtendedHoldToSet(
    sessionId: string,
    setIndex: number,
    hold: ExtendedHoldRecord
  ): Session | undefined {
    const session = getSession(sessionId);
    const set = session?.sets[setIndex];
    if (!session || !set) return undefined;

    return updateSession(sessionId, {
      sets: replaceAt(session.sets, setIndex, {
        ...set,
        extendedHolds: [...set.extendedHolds, hold],
      }),
    });
  }

  function completeSession(id: string): Session | undefined {
    const session = getSession(id);
    if (!session || session.status === 'COMPLETED') return session;

    return updateSession(id, {
      status: 'COMPLETED',
      completedAt: new Date(),
    });
  }

  function setSessionCheckIn(id: string, updates: Partial<SessionCheckIn>): Session | undefined {
    const session = getSession(id);
    if (!session) return undefined;
    const parsed = SessionCheckInSchema.safeParse({ ...session.checkIn, ...updates });
    if (!parsed.success) return undefined;
    return updateSession(id, { checkIn: parsed.data });
  }

  function cancelSession(id: string): Session | undefined {
    return updateSession(id, {
      status: 'CANCELLED',
      completedAt: new Date(),
    });
  }

  // Serialize read/compare/write across separate browser processes. The
  // synchronous path also rereads for WebViews without the Web Locks API.
  function withJournalWrite(action: () => void) {
    const write = () => {
      refresh(SESSIONS_STORAGE_KEY);
      action();
    };
    return navigator.locks ? navigator.locks.request(SESSIONS_STORAGE_KEY, write) : write();
  }

  function deleteSession(id: string): boolean {
    refresh(SESSIONS_STORAGE_KEY);
    const current = toRaw(sessions.value);
    const next = current.filter((s) => s.id !== id);
    if (next.length === current.length) return false;

    commitSessions(next);
    releaseSession(id);
    return true;
  }

  function deleteAllSessions(): void {
    commitSessions([], 'Your journal');
    for (const id of owners.keys()) releaseSession(id);
  }

  function clearPracticeData(): void {
    localStorage.removeItem(CONFIGS_STORAGE_KEY);
    configs.value = [];
    loaded.delete(CONFIGS_STORAGE_KEY);
    localStorage.removeItem(SESSIONS_STORAGE_KEY);
    loaded.delete(SESSIONS_STORAGE_KEY);
    for (const id of owners.keys()) releaseSession(id);
    sessions.value = [];
    localStorage.removeItem(SOUND_THEME_STORAGE_KEY);
    soundTheme.value = 'wood';
    localStorage.removeItem(SKIP_CHECK_INS_STORAGE_KEY);
    localStorage.removeItem(LAB_CTA_DISMISSED_STORAGE_KEY);
    localStorage.removeItem(LAB_ASSESSMENT_CARD_DISMISSED_STORAGE_KEY);
    localStorage.removeItem(LAST_CONFIG_STORAGE_KEY);
    practiceResetVersion.value += 1;
  }

  // Stats
  const stats = computed(() => {
    const completedSessions = sessions.value.filter((s) => s.status === 'COMPLETED');
    const allHolds = completedSessions.flatMap((s) => s.sets.flatMap((set) => set.extendedHolds));

    return {
      totalSessions: completedSessions.length,
      totalSets: completedSessions.reduce((acc, s) => acc + s.sets.length, 0),
      totalExtendedHolds: allHolds.length,
      avgHoldTime:
        allHolds.length > 0
          ? allHolds.reduce((acc, h) => acc + h.actualDuration, 0) / allHolds.length
          : 0,
      maxHoldTime: allHolds.length > 0 ? Math.max(...allHolds.map((h) => h.actualDuration)) : 0,
    };
  });

  // Sound theme operations
  function getSoundTheme(): SoundTheme {
    return soundTheme.value;
  }

  function setSoundTheme(theme: SoundTheme) {
    const previous = soundTheme.value;
    soundTheme.value = theme;
    try {
      localStorage.setItem(SOUND_THEME_STORAGE_KEY, theme);
    } catch (error) {
      soundTheme.value = previous;
      throw new PracticeStorageError('Sound preference', { cause: error });
    }
  }

  // Backup repository operations
  function exportPracticeState(): PracticeStorageSnapshot {
    return {
      configs: detachForExport(configs.value),
      sessions: detachForExport(sessions.value),
      soundTheme: soundTheme.value,
    };
  }

  function replacePracticeState(snapshot: PracticeStorageSnapshot): void {
    // Validate every record and the theme before mutating any state so a single
    // invalid entry rejects the whole replacement with live state untouched.
    const parsedTheme = SoundThemeSchema.safeParse(snapshot.soundTheme);
    if (!parsedTheme.success) throw new TypeError('Cannot restore an invalid sound theme.');

    const nextConfigs: BreathingConfig[] = [];
    for (const config of snapshot.configs) {
      const parsed = BreathingConfigSchema.safeParse(restoreDateFields(config));
      if (!parsed.success) throw new TypeError('Cannot restore an invalid breathing config.');
      nextConfigs.push(parsed.data);
    }

    const nextSessions: Session[] = [];
    for (const session of snapshot.sessions) {
      const parsed = SessionSchema.safeParse(restoreDateFields(session));
      if (!parsed.success) throw new TypeError('Cannot restore an invalid session.');
      nextSessions.push(parsed.data);
    }

    assertUniqueRecordIds(nextConfigs, 'Breathing configs');
    assertUniqueRecordIds(nextSessions, 'Sessions');

    const previousConfigs = configs.value;
    const previousSessions = sessions.value;
    const previousTheme = soundTheme.value;

    configs.value = nextConfigs;
    sessions.value = nextSessions;
    soundTheme.value = parsedTheme.data;

    try {
      persistPracticeState();
    } catch (error) {
      // A failed write must not be observable: restore the prior refs.
      configs.value = previousConfigs;
      sessions.value = previousSessions;
      soundTheme.value = previousTheme;
      throw error;
    }
  }

  return {
    // State
    configs,
    sessions,
    stats,
    soundTheme,
    practiceResetVersion,
    clearPracticeData,

    // Config operations
    createConfig,
    getConfig,
    getAllConfigs,
    updateConfig,
    deleteConfig,

    // Session operations
    createSession,
    restoreSession,
    getSession,
    getAllSessions,
    getRecentSessions,
    updateSession,
    addSetToSession,
    addExtendedHoldToSet,
    completeSession,
    setSessionCheckIn,
    cancelSession,
    withJournalWrite,
    deleteSession,
    deleteAllSessions,

    // Sound theme operations
    getSoundTheme,
    setSoundTheme,

    // Backup repository operations
    exportPracticeState,
    replacePracticeState,

    // Default
    DEFAULT_BREATHING_CONFIG,
  };
}
