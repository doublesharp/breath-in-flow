import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest';
import type { UserPreferences } from '@breath-in-flow/shared';
import { usePreferences, reloadPreferencesForTesting } from '../../src/composables/usePreferences';
import { PREFERENCES_STORAGE_KEY } from '../../src/constants/storageKeys';

beforeEach(() => {
  localStorage.clear();
  reloadPreferencesForTesting();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('usePreferences', () => {
  it('starts in the onboarding state with no stored goal', () => {
    const state = usePreferences();
    expect(state.needsOnboarding.value).toBe(true);
    expect(state.selectedGoal.value).toBeNull();
    expect(state.preferences.value).toBeNull();
  });

  it('persists a goal as a versioned preference and updates reactive state', () => {
    const state = usePreferences();
    state.setGoal('TRAIN_DIAPHRAGM');

    expect(state.selectedGoal.value).toBe('TRAIN_DIAPHRAGM');
    expect(state.needsOnboarding.value).toBe(false);
    expect(state.preferences.value).toEqual({ version: 1, goal: 'TRAIN_DIAPHRAGM' });
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      version: 1,
      goal: 'TRAIN_DIAPHRAGM',
    });
  });

  it('hydrates a valid stored preference on reload', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ version: 1, goal: 'RELAX' }));
    reloadPreferencesForTesting();

    const state = usePreferences();
    expect(state.needsOnboarding.value).toBe(false);
    expect(state.selectedGoal.value).toBe('RELAX');
  });

  it('treats corrupt stored JSON as needing onboarding', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, 'not-valid-json{');
    reloadPreferencesForTesting();

    expect(usePreferences().needsOnboarding.value).toBe(true);
  });

  it('treats a schema-invalid stored preference as needing onboarding', () => {
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 2, goal: 'RELAX', extra: true })
    );
    reloadPreferencesForTesting();

    expect(usePreferences().needsOnboarding.value).toBe(true);
  });

  it('treats a storage read failure as needing onboarding', () => {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ version: 1, goal: 'RELAX' }));
    const getItem = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new Error('read blocked');
    });
    reloadPreferencesForTesting();
    expect(getItem).toHaveBeenCalled();
    getItem.mockRestore();

    expect(usePreferences().needsOnboarding.value).toBe(true);
  });

  it('refuses to replace pins or guide choices when the previous goal cannot be read', () => {
    const prefs = usePreferences();
    prefs.setGoal('RELAX');
    prefs.togglePin('box-breathing');
    prefs.updatePractice({ horizon: true });
    const saved = localStorage.getItem(PREFERENCES_STORAGE_KEY);
    const read = localStorage.getItem.bind(localStorage);
    const spy = vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (key === PREFERENCES_STORAGE_KEY) throw new Error('denied');
      return read(key);
    });
    expect(prefs.updatePractice({ horizon: false })).toBe(false);
    expect(prefs.saveError.value).toBeNull();
    expect(prefs.setGoal('TRAIN_DIAPHRAGM')).toBe(false);
    expect(prefs.saveError.value).toMatch(/try again/i);
    spy.mockRestore();
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBe(saved);
    expect(prefs.setGoal('TRAIN_DIAPHRAGM')).toBe(true);
    expect(prefs.exportPreferences()).toMatchObject({
      pinnedRoutineIds: ['box-breathing'],
      horizon: true,
    });
  });

  it('picks up a change from another tab, so the next save here keeps it', () => {
    const state = usePreferences();
    state.setGoal('RELAX');
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, goal: 'RELAX', pinnedRoutineIds: ['box-breathing'] })
    );
    window.dispatchEvent(new StorageEvent('storage', { key: 'another-app-key' }));
    expect(state.pinnedIds.value.size).toBe(0);

    window.dispatchEvent(new StorageEvent('storage', { key: PREFERENCES_STORAGE_KEY }));
    expect([...state.pinnedIds.value]).toEqual(['box-breathing']);
    state.togglePin('coherent');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!).pinnedRoutineIds).toEqual([
      'box-breathing',
      'coherent',
    ]);
  });

  it('leaves the previous in-memory value untouched when persistence fails', () => {
    const state = usePreferences();
    state.setGoal('RELAX');

    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota exceeded', 'QuotaExceededError');
    });
    onTestFinished(() => setItem.mockRestore());
    expect(state.setGoal('TRAIN_DIAPHRAGM')).toBe(false);
    expect(state.saveError.value).toMatch(/try again/i);
    setItem.mockRestore();

    expect(state.selectedGoal.value).toBe('RELAX');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      version: 1,
      goal: 'RELAX',
    });

    expect(state.setGoal('TRAIN_DIAPHRAGM')).toBe(true);
    expect(state.saveError.value).toBeNull();
    expect(state.selectedGoal.value).toBe('TRAIN_DIAPHRAGM');
  });

  it('reports a failed removal and preserves the saved goal until a retry succeeds', () => {
    const state = usePreferences();
    state.setGoal('RELAX');
    const remove = vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    onTestFinished(() => remove.mockRestore());

    expect(state.clearGoal()).toBe(false);
    expect(state.saveError.value).toMatch(/try again/i);
    expect(state.selectedGoal.value).toBe('RELAX');
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toContain('RELAX');

    remove.mockRestore();
    expect(state.clearGoal()).toBe(true);
    expect(state.saveError.value).toBeNull();
    expect(state.needsOnboarding.value).toBe(true);
  });

  it('throws on failed backup replacement without changing saved preferences', () => {
    const state = usePreferences();
    state.setGoal('RELAX');
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    onTestFinished(() => setItem.mockRestore());

    expect(() => state.replacePreferences({ version: 1, goal: 'TRAIN_DIAPHRAGM' })).toThrow();
    expect(state.selectedGoal.value).toBe('RELAX');
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toContain('RELAX');
  });

  it('clears the goal back to the onboarding state', () => {
    const state = usePreferences();
    state.setGoal('RELAX');
    state.clearGoal();

    expect(state.needsOnboarding.value).toBe(true);
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBeNull();
  });

  it('exports a detached copy of the current preferences', () => {
    const state = usePreferences();
    expect(state.exportPreferences()).toBeNull();

    state.setGoal('RELAX');
    const exported = state.exportPreferences();
    expect(exported).toEqual({ version: 1, goal: 'RELAX' });

    exported!.goal = 'TRAIN_DIAPHRAGM';
    expect(state.selectedGoal.value).toBe('RELAX');
  });

  it('replaces preferences from a detached copy of the input', () => {
    const state = usePreferences();
    const input = { version: 1, goal: 'BUILD_CONSISTENCY' } as const;
    state.replacePreferences(input);

    expect(state.selectedGoal.value).toBe('BUILD_CONSISTENCY');
    expect(JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY)!)).toEqual({
      version: 1,
      goal: 'BUILD_CONSISTENCY',
    });

    const mutable: UserPreferences = { version: 1, goal: 'RELAX' };
    state.replacePreferences(mutable);
    mutable.goal = 'TRAIN_DIAPHRAGM';
    expect(state.selectedGoal.value).toBe('RELAX');
  });

  it('replaces preferences with null to clear stored state', () => {
    const state = usePreferences();
    state.setGoal('RELAX');
    state.replacePreferences(null);

    expect(state.needsOnboarding.value).toBe(true);
    expect(localStorage.getItem(PREFERENCES_STORAGE_KEY)).toBeNull();
  });
});

describe('Practice preferences', () => {
  it('keeps pins and guide choices when changing goals and restoring a backup', () => {
    const prefs = usePreferences();
    prefs.setGoal('RELAX');
    prefs.togglePin('box-breathing');
    prefs.updatePractice({ horizon: true, hideCountdown: true });
    prefs.setGoal('TRAIN_DIAPHRAGM');
    const backup = prefs.exportPreferences();
    prefs.clearGoal();
    expect(prefs.pinnedIds.value.size).toBe(0);
    prefs.replacePreferences(backup);
    reloadPreferencesForTesting();
    expect(prefs.preferences.value).toMatchObject({
      goal: 'TRAIN_DIAPHRAGM',
      horizon: true,
      hideCountdown: true,
      pinnedRoutineIds: ['box-breathing'],
    });
    prefs.togglePin('box-breathing');
    expect(prefs.pinnedIds.value.size).toBe(0);
    prefs.clearGoal();
  });

  it('merges into fresh localStorage state on writes and reads localStorage on export', () => {
    const prefs = usePreferences();
    prefs.setGoal('RELAX');
    prefs.togglePin('box-breathing');

    // Simulate another tab pinning a second routine before the storage event fires here.
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        goal: 'RELAX',
        pinnedRoutineIds: ['box-breathing', 'coherent-breathing'],
      })
    );

    prefs.updatePractice({ soundscape: 'rain' });
    expect(prefs.preferences.value?.pinnedRoutineIds).toEqual([
      'box-breathing',
      'coherent-breathing',
    ]);
    expect(prefs.preferences.value?.soundscape).toBe('rain');

    // Simulate another tab changing goal before backup export/verify reads it.
    localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ version: 1, goal: 'BUILD_CONSISTENCY' })
    );
    expect(prefs.exportPreferences()).toEqual({ version: 1, goal: 'BUILD_CONSISTENCY' });
  });
});
