import { ref, computed } from 'vue';
import type { UserGoal, UserPreferences } from '@breath-in-flow/shared';
import { UserPreferencesSchema } from '@breath-in-flow/shared';
import { assertDataWritable } from '@/services/dataReplacement';
import { PREFERENCES_STORAGE_KEY } from '@/constants/storageKeys';

// Module-scoped singleton so every caller shares one reactive source of truth,
// matching the pattern in useStorage.
const preferences = ref<UserPreferences | null>(null);
const saveError = ref<string | null>(null);

const selectedGoal = computed<UserGoal | null>(() => preferences.value?.goal ?? null);
const needsOnboarding = computed(() => preferences.value === null);
const pinnedIds = computed(() => new Set(preferences.value?.pinnedRoutineIds));

function clonePreferences(prefs: UserPreferences): UserPreferences {
  return JSON.parse(JSON.stringify(prefs)) as UserPreferences;
}

function loadPreferences() {
  try {
    return readPreferencesFromStorage();
  } catch (error) {
    console.error('Failed to read preferences from storage:', error);
    return null;
  }
}

function readPreferencesFromStorage(): UserPreferences | null {
  const raw = localStorage.getItem(PREFERENCES_STORAGE_KEY);
  if (!raw) return null;

  try {
    const result = UserPreferencesSchema.safeParse(JSON.parse(raw));
    return result.success ? result.data : null;
  } catch (error) {
    console.error('Failed to parse stored preferences:', error);
    return null;
  }
}

// Validates on every write and only mutates reactive state after the value is
// safely persisted, so a quota failure leaves the previous value intact.
function writePreferences(next: UserPreferences | null): void {
  const validated = next === null ? null : UserPreferencesSchema.parse(next);
  try {
    if (validated === null) {
      localStorage.removeItem(PREFERENCES_STORAGE_KEY);
    } else {
      localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(validated));
    }
  } catch (error) {
    throw new Error(
      'Your preferences could not be saved. Check your storage settings or free up space, then try again.',
      { cause: error }
    );
  }
  preferences.value = validated;
  saveError.value = null;
}

function savePreferences(
  change: (current: UserPreferences | null) => UserPreferences | null | undefined,
  reportError = true
): boolean {
  try {
    assertDataWritable();
    const next = change(readPreferencesFromStorage());
    if (next === undefined) return false;
    writePreferences(next);
    return true;
  } catch {
    if (reportError) saveError.value = 'Your preferences could not be saved. Please try again.';
    return false;
  }
}

preferences.value = loadPreferences();

// Every tab writes the whole record, so a stale copy here would erase what another tab
// saved. Browsers send this event only to the other tabs; a null key means a full clear.
window.addEventListener('storage', ({ key }) => {
  if (key === null || key === PREFERENCES_STORAGE_KEY) {
    preferences.value = loadPreferences();
  }
});

// Re-reads storage into the singleton; used by tests to simulate an app reload.
export function reloadPreferencesForTesting(): void {
  preferences.value = loadPreferences();
  saveError.value = null;
}

export function usePreferences() {
  function setGoal(goal: UserGoal): boolean {
    return savePreferences((current) => ({ ...current, version: 1, goal }));
  }

  function updatePractice(patch: Partial<Omit<UserPreferences, 'goal' | 'version'>>): boolean {
    return savePreferences((current) => (current ? { ...current, ...patch } : undefined), false);
  }

  function togglePin(id: string): boolean {
    return savePreferences((current) => {
      if (!current) return;
      const next = new Set(current.pinnedRoutineIds);
      if (!next.delete(id)) next.add(id);
      return { ...current, pinnedRoutineIds: [...next] };
    });
  }

  function clearGoal(): boolean {
    return savePreferences(() => null);
  }

  // Re-reads localStorage so backup snapshots and restore verification inspect
  // what is actually persisted instead of stale in-memory state.
  function exportPreferences(): UserPreferences | null {
    const current = readPreferencesFromStorage();
    preferences.value = current;
    return current === null ? null : clonePreferences(current);
  }

  return {
    preferences,
    selectedGoal,
    needsOnboarding,
    saveError,
    setGoal,
    pinnedIds,
    togglePin,
    updatePractice,
    clearGoal,
    exportPreferences,
    replacePreferences: writePreferences,
  };
}
