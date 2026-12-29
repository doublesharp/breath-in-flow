import { deleteHrvDatabase, makeAssessment } from '../utils/hrvStorage';
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import App from '../../src/App.vue';
import { createDefaultBackupService } from '../../src/services/appBackupService';
import type { BackupService } from '../../src/services/backupService';
import { ttsService } from '../../src/services/ttsService';
import { useStorage, resetStorageForTesting } from '../../src/composables/useStorage';
import { usePreferences } from '../../src/composables/usePreferences';
import { useHrvStorage } from '../../src/composables/useHrvStorage';
import {
  CONFIGS_STORAGE_KEY,
  SESSIONS_STORAGE_KEY,
  SOUND_THEME_STORAGE_KEY,
  PREFERENCES_STORAGE_KEY,
  LAST_CONFIG_STORAGE_KEY,
  RESTART_SIGNAL_KEY,
} from '../../src/constants/storageKeys';
import { DEFAULT_BREATHING_CONFIG, type AssessmentResult } from '@breath-in-flow/shared';

function storeLegacyAssessment(): AssessmentResult {
  const assessment = makeAssessment({ completedAt: new Date('2026-01-01T00:00:00.000Z') });
  localStorage.setItem('breath-in-flow-assessments', JSON.stringify([assessment]));
  return assessment;
}

/** The text of the file an export makes, and the data in it. */
const exportText = async (service: BackupService) => (await service.createBackup()).join('');
const exportData = async (service: BackupService) => JSON.parse(await exportText(service)).data;

describe('appBackupService integration (real repositories)', () => {
  beforeEach(async () => {
    localStorage.clear();
    resetStorageForTesting();
    usePreferences().clearGoal();
    await deleteHrvDatabase();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await deleteHrvDatabase();
  });

  it('exports legacy assessments before the Lab has initialized', async () => {
    const legacy = storeLegacyAssessment();
    const { assessments } = await exportData(createDefaultBackupService());

    expect(assessments).toEqual([expect.objectContaining({ id: legacy.id })]);
    expect(localStorage.getItem('breath-in-flow-assessments')).toBeNull();
  });

  it('does not resurrect legacy assessments after restoring before visiting the Lab', async () => {
    const service = createDefaultBackupService();
    const emptyBackup = service.parseBackupText(await exportText(service));
    storeLegacyAssessment();

    await service.restoreBackup(emptyBackup);
    await useHrvStorage().initialize();

    expect(await useHrvStorage().getAssessments()).toEqual([]);
  });

  it('rejects export and restore snapshot if legacy migration cannot finish', async () => {
    const service = createDefaultBackupService();
    const emptyBackup = service.parseBackupText(await exportText(service));
    const storage = useStorage();
    storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Keep preset' });
    usePreferences().setGoal('RELAX');
    const previous = storage.exportPracticeState();
    const legacy = storeLegacyAssessment();
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new Error('IndexedDB write blocked');
    });
    onTestFinished(() => put.mockRestore());

    await expect(service.createBackup()).rejects.toThrow(/migrat/i);
    await expect(service.restoreBackup(emptyBackup)).rejects.toMatchObject({ stage: 'snapshot' });
    expect(storage.exportPracticeState()).toEqual(previous);
    expect(usePreferences().selectedGoal.value).toBe('RELAX');
    expect(JSON.parse(localStorage.getItem('breath-in-flow-assessments')!)[0].id).toBe(legacy.id);

    put.mockRestore();
    expect((await exportData(service)).assessments).toHaveLength(1);
  });

  it('round-trips a backup through the real stores and verifies cleanly', async () => {
    const storage = useStorage();
    const prefs = usePreferences();

    // Seed real state across every store the coordinator touches.
    prefs.setGoal('BUILD_CONSISTENCY');
    storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Morning Set' });
    storage.setSoundTheme('water');
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_BREATHING_CONFIG, name: 'Last Used' })
    );

    const service = createDefaultBackupService();
    const parsed = service.parseBackupText(await exportText(service));

    expect(parsed.data.configs).toHaveLength(1);
    expect(parsed.data.lastConfig?.name).toBe('Last Used');

    // restoreBackup throws (stage 'verify') if the read-back does not match what
    // was written; a clean resolve is the symmetry guarantee we care about.
    const save = vi.spyOn(localStorage, 'setItem');
    await expect(service.restoreBackup(parsed)).resolves.toBeUndefined();
    expect(save, 'other windows start over').toHaveBeenLastCalledWith(
      RESTART_SIGNAL_KEY,
      expect.any(String)
    );

    expect(prefs.selectedGoal.value).toBe('BUILD_CONSISTENCY');
    expect(storage.getSoundTheme()).toBe('water');
    expect(storage.getAllConfigs()).toHaveLength(1);
  });

  it('reloads the open Practice screen with the restored settings', async () => {
    const storage = useStorage();
    const saveLastConfig = (name: string, inhaleTime: number) =>
      localStorage.setItem(
        LAST_CONFIG_STORAGE_KEY,
        JSON.stringify({ ...DEFAULT_BREATHING_CONFIG, name, inhaleTime })
      );
    const readLastConfig = () => JSON.parse(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)!);
    saveLastConfig('From the backup', 7);
    storage.setSoundTheme('water');
    const service = createDefaultBackupService();
    const backup = service.parseBackupText(await exportText(service));

    saveLastConfig('On this device', 3);
    storage.setSoundTheme('wood');
    vi.spyOn(ttsService, 'loadVoices').mockResolvedValue([]);
    const wrapper = mount(App, {
      global: { stubs: { GoalOnboarding: true, HelpSystem: true, BreathingVisualizer: true } },
    });
    onTestFinished(() => wrapper.unmount());
    await flushPromises();
    expect(wrapper.get('#practice-title').text()).toBe('On this device');

    await service.restoreBackup(backup);
    await flushPromises();

    expect(wrapper.get('#practice-title').text()).toBe('From the backup');
    expect(readLastConfig()).toMatchObject({ name: 'From the backup', inhaleTime: 7 });
  });

  it('preserves all real stores when the atomic HRV replacement keeps failing', async () => {
    const service = createDefaultBackupService();
    const emptyBackup = service.parseBackupText(await exportText(service));
    const storage = useStorage();
    const config = storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Original preset' });
    const session = storage.createSession(config);
    storage.completeSession(session.id!);
    storage.setSoundTheme('water');
    usePreferences().setGoal('RELAX');
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(config));
    const legacy = storeLegacyAssessment();
    await useHrvStorage().initialize();
    const original = storage.exportPracticeState();
    const keys = [
      CONFIGS_STORAGE_KEY,
      SESSIONS_STORAGE_KEY,
      SOUND_THEME_STORAGE_KEY,
      PREFERENCES_STORAGE_KEY,
      LAST_CONFIG_STORAGE_KEY,
    ];
    const readDurable = () =>
      keys.map((key) => {
        const value = localStorage.getItem(key);
        return key === SOUND_THEME_STORAGE_KEY || value === null ? value : JSON.parse(value);
      });
    const durable = readDurable();
    const clear = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(() => {
      throw new Error('IndexedDB replacement blocked');
    });
    onTestFinished(() => clear.mockRestore());

    const beforeRestore = localStorage.getItem(RESTART_SIGNAL_KEY);
    await expect(service.restoreBackup(emptyBackup)).rejects.toMatchObject({ stage: 'write' });
    expect(localStorage.getItem(RESTART_SIGNAL_KEY)).toBe(beforeRestore);

    expect(clear).toHaveBeenCalledTimes(1);
    expect(readDurable()).toEqual(durable);
    expect(storage.exportPracticeState()).toEqual(original);
    expect(usePreferences().selectedGoal.value).toBe('RELAX');
    expect(await useHrvStorage().getAssessments()).toEqual([legacy]);
    expect(await useHrvStorage().getMeasurements()).toEqual([]);
  });

  it.each([
    CONFIGS_STORAGE_KEY,
    SESSIONS_STORAGE_KEY,
    SOUND_THEME_STORAGE_KEY,
    LAST_CONFIG_STORAGE_KEY,
    PREFERENCES_STORAGE_KEY,
  ])('aborts export and restore on one denied read of %s', async (blocked) => {
    const service = createDefaultBackupService();
    const empty = service.parseBackupText(await exportText(service));
    const config = useStorage().createConfig({
      ...DEFAULT_BREATHING_CONFIG,
      name: 'Keep this routine',
    });
    useStorage().createSession(config);
    useStorage().setSoundTheme('water');
    usePreferences().setGoal('RELAX');
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(config));
    const read = localStorage.getItem.bind(localStorage);
    const before = read(blocked);
    const replace = vi.spyOn(IDBObjectStore.prototype, 'clear');
    function denyOnce() {
      const get = vi.spyOn(localStorage, 'getItem').mockImplementation((key: string) => {
        if (key !== blocked) return read(key);
        get.mockRestore();
        throw new Error('storage blocked');
      });
    }
    denyOnce();
    await expect(service.createBackup()).rejects.toThrow('storage blocked');
    denyOnce();
    await expect(service.restoreBackup(empty)).rejects.toMatchObject({ stage: 'snapshot' });
    expect(replace).not.toHaveBeenCalled();
    expect(read(blocked)).toBe(before);
    expect((await exportData(service)).configs).toMatchObject([{ id: config.id }]);
  });

  it('prevents a routine save from being silently rolled back during restore', async () => {
    const service = createDefaultBackupService();
    const empty = service.parseBackupText(await exportText(service));
    const storage = useStorage();
    storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Original' });
    const overlappingWrite = vi.fn(() =>
      storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Overlapping' })
    );
    let overlappingExport: Promise<unknown> | undefined;
    vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementationOnce(() => {
      overlappingExport = service.createBackup().catch((error) => error);
      overlappingWrite();
      throw new Error('simulated write failure');
    });
    await expect(service.restoreBackup(empty)).rejects.toMatchObject({ stage: 'write' });
    expect(overlappingWrite.mock.results[0]?.type).toBe('throw');
    expect(await overlappingExport).toBeInstanceOf(Error);
    expect(storage.getAllConfigs().map((c) => c.name)).toEqual(['Original']);
    storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Retry' });
    expect((await exportData(service)).configs.map((c: { name: string }) => c.name)).toEqual([
      'Original',
      'Retry',
    ]);
  });

  it('reconciles an in-progress session restored without its original window', async () => {
    const storage = useStorage();
    const service = createDefaultBackupService();
    const session = storage.createSession({ ...DEFAULT_BREATHING_CONFIG });
    const parsed = service.parseBackupText(await exportText(service));
    storage.deleteAllSessions();
    await service.restoreBackup(parsed);
    await vi.waitFor(() => expect(storage.getSession(session.id!)?.status).toBe('CANCELLED'));
  });

  it('reads no last config when the stored value is not valid JSON', async () => {
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, '{ not json');

    expect((await exportData(createDefaultBackupService())).lastConfig).toBeNull();
  });

  it('reads no last config when the stored value fails schema validation', async () => {
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify({ not: 'a config' }));

    expect((await exportData(createDefaultBackupService())).lastConfig).toBeNull();
  });

  it('removes the stored last config when a restore carries none', async () => {
    // Build a backup while no last config exists, so the parsed payload's
    // lastConfig is null and restoring it exercises the removal branch.
    const service = createDefaultBackupService();
    const parsed = service.parseBackupText(await exportText(service));
    expect(parsed.data.lastConfig).toBeNull();

    // A stale last config is present at restore time and must be cleared.
    localStorage.setItem(
      LAST_CONFIG_STORAGE_KEY,
      JSON.stringify({ ...DEFAULT_BREATHING_CONFIG, name: 'Stale' })
    );

    await expect(service.restoreBackup(parsed)).resolves.toBeUndefined();

    expect(localStorage.getItem(LAST_CONFIG_STORAGE_KEY)).toBeNull();
  });
});
