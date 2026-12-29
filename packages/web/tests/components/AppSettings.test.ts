import 'fake-indexeddb/auto';
import { BACKUP_REMINDER_KEY } from '@/constants/storageKeys';
import { clearBackupReminder } from '@/composables/useBackupReminder';
import { clearUpdateSettings } from '@/composables/useReleaseUpdates';
import { Capacitor } from '@capacitor/core';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { waitForUpdate } from '../timing';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import AppSettings from '../../src/components/AppSettings.vue';
import { usePreferences } from '../../src/composables';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';
import { useHrvStorage } from '@/composables/useHrvStorage';
import * as storageKeys from '@/constants/storageKeys';
import { DEFAULT_BREATHING_CONFIG } from '@breath-in-flow/shared';
import { BackupRestoreError, BackupTooLargeError } from '../../src/services/backupService';

enableAutoUnmount(afterEach);

// Backup + support are mocked so the component test drives UI flows (preview,
// confirm, cancel, rollback, reset) without touching real storage or plugins.
const backupServiceMock = vi.hoisted(() => ({
  createBackup: vi.fn(),
  parseBackupFile: vi.fn(),
  parseBackupText: vi.fn(),
  restoreBackup: vi.fn(),
}));
const supportMocks = vi.hoisted(() => ({
  sendSupportMessage: vi.fn(),
  shareBackupFile: vi.fn(),
  createSupportMessage: vi.fn(),
  clearCachedBackups: vi.fn(),
}));
const localNotificationsMock = vi.hoisted(() => ({
  schedule: vi.fn(),
  cancel: vi.fn(),
  removeDeliveredNotificationsById: vi.fn(),
  getAll: vi.fn(),
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
}));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: localNotificationsMock,
}));

vi.mock('@/services/appBackupService', () => ({
  createDefaultBackupService: vi.fn(() => backupServiceMock),
}));
vi.mock('@/services/supportService', () => ({
  sendSupportMessage: supportMocks.sendSupportMessage,
  shareBackupFile: supportMocks.shareBackupFile,
  createSupportMessage: supportMocks.createSupportMessage,
  clearCachedBackups: supportMocks.clearCachedBackups,
}));

function parsedBackupFixture() {
  return {
    exportedAt: '2026-07-01T10:00:00.000Z',
    data: {
      preferences: { version: 1, goal: 'RELAX' },
      configs: [{ id: 'c1' }],
      sessions: [{ id: 's1' }, { id: 's2' }],
      soundTheme: 'wood',
      lastConfig: null,
      measurements: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }],
      assessments: [],
    },
  };
}

function attachFile(wrapper: VueWrapper, contents = '{}') {
  const input = wrapper.get('[data-testid="import-backup-input"]');
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  Object.defineProperty(input.element, 'files', { value: [file], configurable: true });
  return input;
}

async function withPulseStores(
  mode: IDBTransactionMode,
  run: (transaction: IDBTransaction) => void
) {
  await useHrvStorage().getMeasurements();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('breath-in-flow-hrv');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction(['measurements', 'assessments'], mode);
      transaction.oncomplete = () => {
        db.close();
        resolve();
      };
      transaction.onabort = () => {
        db.close();
        reject(transaction.error);
      };
      run(transaction);
    };
  });
}

describe('AppSettings.vue', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    clearBackupReminder();
    clearUpdateSettings();
    resetStorageForTesting();
    usePreferences().clearGoal();
    localNotificationsMock.getAll.mockResolvedValue({ notifications: [] });
    localNotificationsMock.checkPermissions.mockResolvedValue({ display: 'granted' });
    localNotificationsMock.requestPermissions.mockResolvedValue({ display: 'granted' });
    localNotificationsMock.schedule.mockResolvedValue(undefined);
    localNotificationsMock.cancel.mockResolvedValue(undefined);
    supportMocks.sendSupportMessage.mockResolvedValue({ method: 'share' });
    supportMocks.shareBackupFile.mockResolvedValue({ method: 'download' });
    supportMocks.clearCachedBackups.mockResolvedValue(undefined);
    backupServiceMock.createBackup.mockResolvedValue(['{"formatVersion":1', '}']);
    backupServiceMock.restoreBackup.mockResolvedValue(undefined);
    backupServiceMock.parseBackupFile.mockResolvedValue(parsedBackupFixture());
  });

  it('offers GitHub downloads only in copies distributed outside the app stores', async () => {
    expect(mount(AppSettings).find('#updates-title').exists()).toBe(true);

    vi.stubEnv('VITE_DISTRIBUTION', 'store');
    vi.resetModules();
    try {
      const { default: StoreSettings } = await import('../../src/components/AppSettings.vue');
      const wrapper = mount(StoreSettings);
      expect(wrapper.find('#updates-title').exists()).toBe(false);
      expect(wrapper.html()).not.toContain('github.com');
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('links to the privacy policy and explains on-device storage and breath-hold safety', () => {
    const wrapper = mount(AppSettings);
    expect(wrapper.get('a[href="/privacy.html"]').attributes()).toMatchObject({
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    expect(wrapper.text()).toContain('stay on this device');
    expect(wrapper.text()).toContain('while driving');
  });

  it('uses the cancel button as initial focus and dismisses with Escape without erasing', async () => {
    usePreferences().setGoal('RELAX');
    const wrapper = mount(AppSettings, { attachTo: document.body });
    const trigger = wrapper.get('[data-testid="erase-all-data"]');
    (trigger.element as HTMLElement).focus();
    await trigger.trigger('click');
    await flushPromises();
    const dialog = wrapper.get('[data-testid="erase-confirm-dialog"]');
    const cancel = dialog.get('[data-testid="cancel-erase"]');
    expect(dialog.attributes('role')).toBe('alertdialog');
    expect(document.activeElement).toBe(cancel.element);
    await cancel.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
    expect(usePreferences().selectedGoal.value).toBe('RELAX');
  });

  it('erases saved data, legacy pulse data, and preferences, and permits a fresh backup', async () => {
    const storage = useStorage();
    const config = storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Evening' });
    storage.createSession(config);
    storage.setSoundTheme('water');
    usePreferences().setGoal('RELAX');
    localStorage.setItem(storageKeys.LAST_CONFIG_STORAGE_KEY, JSON.stringify(config));
    // Every declared setting must go, including ones added after this test.
    for (const key of Object.values(storageKeys)) {
      if (key === storageKeys.RESTART_SIGNAL_KEY) continue;
      if (localStorage.getItem(key) === null) localStorage.setItem(key, 'true');
    }
    localStorage.setItem('breath-in-flow-assessments', '[{"id":"old"}]');
    localStorage.setItem('breath-in-flow-assessments-migration-v1', 'complete');
    localStorage.setItem('unrelated', 'keep');
    localStorage.setItem('garmin_connection', '{}');
    await withPulseStores('readwrite', (tx) => {
      tx.objectStore('measurements').put({ id: 'saved-measurement' });
      tx.objectStore('assessments').put({ id: 'saved-assessment' });
    });

    const wrapper = mount(AppSettings);
    const save = vi.spyOn(localStorage, 'setItem');
    await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
    await wrapper.get('[data-testid="confirm-erase"]').trigger('click');
    await waitForUpdate(() =>
      expect(wrapper.get('[data-testid="erase-status"]').text()).toBe('All local data was erased.')
    );
    expect(save, 'other windows start over').toHaveBeenLastCalledWith(
      storageKeys.RESTART_SIGNAL_KEY,
      expect.any(String)
    );
    save.mockRestore();

    expect(storage.getAllConfigs()).toEqual([]);
    expect(storage.getAllSessions()).toEqual([]);
    expect(supportMocks.clearCachedBackups).toHaveBeenCalledOnce();
    expect(storage.soundTheme.value).toBe('wood');
    expect(usePreferences().selectedGoal.value).toBeNull();
    expect(Object.keys(localStorage).sort()).toEqual([storageKeys.RESTART_SIGNAL_KEY, 'unrelated']);
    expect(localStorage.getItem('breath-in-flow-assessments')).toBeNull();
    expect(localStorage.getItem('breath-in-flow-assessments-migration-v1')).toBeNull();
    const counts: number[] = [];
    await withPulseStores('readonly', (tx) => {
      for (const store of ['measurements', 'assessments']) {
        const request = tx.objectStore(store).count();
        request.onsuccess = () => counts.push(request.result);
      }
    });
    expect(counts).toEqual([0, 0]);
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="export-status"]').text()).toBe('Backup downloaded.');
  });

  it('can erase a full journal even when there is no space for the restart token', async () => {
    const storage = useStorage();
    storage.createSession(DEFAULT_BREATHING_CONFIG);
    const wrapper = mount(AppSettings);
    const write = localStorage.setItem.bind(localStorage);
    const save = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (
        key === storageKeys.RESTART_SIGNAL_KEY &&
        localStorage.getItem(storageKeys.SESSIONS_STORAGE_KEY)
      ) {
        throw new DOMException('Full', 'QuotaExceededError');
      }
      write(key, value);
    });
    try {
      await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
      await wrapper.get('[data-testid="confirm-erase"]').trigger('click');
      await waitForUpdate(() =>
        expect(wrapper.get('[data-testid="erase-status"]').text()).toBe(
          'All local data was erased.'
        )
      );
      expect(localStorage.getItem(storageKeys.SESSIONS_STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem(storageKeys.RESTART_SIGNAL_KEY)).toBeTruthy();
    } finally {
      save.mockRestore();
    }
  });

  it('announces an erase failure and lets the user retry', async () => {
    usePreferences().setGoal('RELAX');
    await withPulseStores('readwrite', (tx) => {
      tx.objectStore('measurements').put({ id: 'saved-measurement' });
    });
    const open = vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
      throw new Error('Storage unavailable');
    });
    const wrapper = mount(AppSettings);
    try {
      await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
      await wrapper.get('[data-testid="confirm-erase"]').trigger('click');
      await waitForUpdate(() =>
        expect(wrapper.get('[data-testid="erase-status"]').attributes('role')).toBe('alert')
      );
      expect(wrapper.get('[data-testid="erase-status"]').text()).toContain('try again');
      expect(usePreferences().selectedGoal.value).toBeNull();
      await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
      await wrapper.get('[data-testid="confirm-erase"]').trigger('click');
      await waitForUpdate(() =>
        expect(wrapper.get('[data-testid="erase-status"]').attributes('role')).toBe('status')
      );
      const counts: number[] = [];
      await withPulseStores('readonly', (tx) => {
        const request = tx.objectStore('measurements').count();
        request.onsuccess = () => counts.push(request.result);
      });
      expect(counts).toEqual([0]);
    } finally {
      open.mockRestore();
    }
  });

  it('still erases independent local data when notification cancellation fails, then clears reminders on retry', async () => {
    const native = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    try {
      localNotificationsMock.getAll.mockResolvedValue({
        notifications: [{ id: 1101, extra: { time: '08:00' } }],
      });
      localNotificationsMock.cancel
        .mockRejectedValueOnce(new Error('Notification service unavailable'))
        .mockResolvedValueOnce(undefined);

      const storage = useStorage();
      const config = storage.createConfig({ ...DEFAULT_BREATHING_CONFIG, name: 'Morning' });
      storage.createSession(config);
      usePreferences().setGoal('RELAX');
      localStorage.setItem(BACKUP_REMINDER_KEY, JSON.stringify({ last: 1, due: 2 }));
      localStorage.setItem(storageKeys.UPDATE_SETTINGS_KEY, JSON.stringify({ enabled: true }));
      await withPulseStores('readwrite', (tx) => {
        tx.objectStore('measurements').put({ id: 'saved-measurement' });
      });

      const wrapper = mount(AppSettings);
      await waitForUpdate(() =>
        expect(wrapper.find('[aria-label="Remove reminder at 08:00"]').exists()).toBe(true)
      );

      await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
      await wrapper.get('[data-testid="confirm-erase"]').trigger('click');
      await waitForUpdate(() =>
        expect(wrapper.get('[data-testid="erase-status"]').attributes('role')).toBe('alert')
      );
      expect(wrapper.get('[data-testid="erase-status"]').text()).toContain('try again');
      expect(storage.getAllConfigs()).toEqual([]);
      expect(storage.getAllSessions()).toEqual([]);
      expect(usePreferences().selectedGoal.value).toBeNull();
      expect(localStorage.getItem(BACKUP_REMINDER_KEY)).toBeNull();
      expect(localStorage.getItem(storageKeys.UPDATE_SETTINGS_KEY)).toBeNull();
      const counts: number[] = [];
      await withPulseStores('readonly', (tx) => {
        const request = tx.objectStore('measurements').count();
        request.onsuccess = () => counts.push(request.result);
      });
      expect(counts).toEqual([0]);
      expect(wrapper.find('[aria-label="Remove reminder at 08:00"]').exists()).toBe(true);

      await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
      await wrapper.get('[data-testid="confirm-erase"]').trigger('click');
      await waitForUpdate(() =>
        expect(wrapper.get('[data-testid="erase-status"]').text()).toBe(
          'All local data was erased.'
        )
      );
      expect(wrapper.find('[aria-label="Remove reminder at 08:00"]').exists()).toBe(false);

      const setButtons = wrapper
        .findAll('button')
        .filter((button) => button.text().trim() === 'Set reminder');
      expect(setButtons.map((button) => button.attributes('aria-label'))).toEqual([
        'Set reminder 1',
        'Set reminder 2',
      ]);
      expect((setButtons[0].element as HTMLButtonElement).disabled).toBe(false);

      await setButtons[0].trigger('click');
      await waitForUpdate(() => expect(wrapper.text()).toContain('Daily reminder set for 08:00.'));
      expect(localNotificationsMock.schedule).toHaveBeenCalledWith({
        notifications: [
          expect.objectContaining({
            id: 1101,
            extra: { time: '08:00' },
          }),
        ],
      });
    } finally {
      native.mockRestore();
    }
  });

  it('does not let an in-flight reminder read restore canceled reminders after erase', async () => {
    const native = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    try {
      let resolvePending!: (value: {
        notifications: Array<{ id: number; extra: { time: string } }>;
      }) => void;
      localNotificationsMock.getAll.mockReturnValue(
        new Promise((resolve) => {
          resolvePending = resolve;
        })
      );

      const storage = useStorage();
      storage.createSession({ ...DEFAULT_BREATHING_CONFIG, name: 'Morning' });
      const wrapper = mount(AppSettings);
      await waitForUpdate(() => expect(localNotificationsMock.getAll).toHaveBeenCalledTimes(1));

      await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
      await wrapper.get('[data-testid="confirm-erase"]').trigger('click');

      // A slow response from the OS must not hold up journal erasure.
      expect(storage.getAllSessions()).toEqual([]);
      resolvePending({ notifications: [{ id: 1101, extra: { time: '09:30' } }] });
      await waitForUpdate(() =>
        expect(wrapper.get('[data-testid="erase-status"]').text()).toBe(
          'All local data was erased.'
        )
      );
      await flushPromises();

      expect(wrapper.find('[aria-label="Remove reminder at 09:30"]').exists()).toBe(false);
      const timeInput = wrapper.findAll<HTMLInputElement>('input[type="time"]')[0];
      await timeInput.setValue('09:30');
      const setButton = wrapper
        .findAll('button')
        .find((button) => button.text().trim() === 'Set reminder')!;
      expect((setButton.element as HTMLButtonElement).disabled).toBe(false);
      await setButton.trigger('click');
      await waitForUpdate(() => expect(wrapper.text()).toContain('Daily reminder set for 09:30.'));
    } finally {
      native.mockRestore();
    }
  });

  it('keeps the backup and update switches at their saved values when saving fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ tag_name: 'v0.1.0' }) });
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = mount(AppSettings);
    const [backups, updates] = wrapper.findAll('[role="switch"]');

    try {
      const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new Error('Storage full');
      });
      try {
        await backups.trigger('click');
        expect(backups.attributes('aria-checked')).toBe('false');
        expect(wrapper.text()).toContain('Could not save the backup reminder on this device.');

        await updates.trigger('click');
        expect(updates.attributes('aria-checked')).toBe('false');
        expect(wrapper.text()).toContain('Could not save your update preference on this device.');
      } finally {
        write.mockRestore();
      }

      await backups.trigger('click');
      expect(backups.attributes('aria-checked')).toBe('true');
      await updates.trigger('click');
      await waitForUpdate(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      await flushPromises();
      expect(updates.attributes('aria-checked')).toBe('true');

      const writeFail = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
        throw new Error('Storage full');
      });
      const removeFail = vi.spyOn(localStorage, 'removeItem').mockImplementation(() => {
        throw new Error('Storage locked');
      });
      try {
        await backups.trigger('click');
        expect(backups.attributes('aria-checked')).toBe('true');

        await updates.trigger('click');
        expect(updates.attributes('aria-checked')).toBe('true');
      } finally {
        writeFail.mockRestore();
        removeFail.mockRestore();
      }

      await backups.trigger('click');
      expect(backups.attributes('aria-checked')).toBe('false');
      await updates.trigger('click');
      expect(updates.attributes('aria-checked')).toBe('false');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the saved goal and changes it to each of the four', async () => {
    const prefs = usePreferences();
    prefs.setGoal('BUILD_CONSISTENCY');
    const wrapper = mount(AppSettings);
    const goal = wrapper.get<HTMLSelectElement>('[data-testid="goal-select"]');
    expect(goal.element.selectedOptions[0].textContent).toBe('Build a consistent habit');

    for (const value of [
      'RELAX',
      'TRAIN_DIAPHRAGM',
      'BUILD_CONSISTENCY',
      'EXPLORE_PULSE_VARIABILITY',
    ] as const) {
      await goal.setValue(value);
      expect(prefs.selectedGoal.value).toBe(value);
    }
  });

  it('keeps the saved goal selected and explains when a change cannot be saved', async () => {
    usePreferences().setGoal('RELAX');
    const wrapper = mount(AppSettings);
    const goal = wrapper.get<HTMLSelectElement>('[data-testid="goal-select"]');
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('Storage full');
    });
    try {
      await goal.setValue('TRAIN_DIAPHRAGM');
      expect(wrapper.get('[data-testid="goal-error"]').text()).toContain('could not be saved');
      expect(goal.element.value).toBe('RELAX');
    } finally {
      write.mockRestore();
    }

    await goal.setValue('TRAIN_DIAPHRAGM');
    expect(wrapper.find('[data-testid="goal-error"]').exists()).toBe(false);
    expect(goal.element.value).toBe('TRAIN_DIAPHRAGM');
  });

  it('names a backup after the local day and announces the outcome', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 12, 23, 30) });
    try {
      const wrapper = mount(AppSettings);
      await wrapper.get('[data-testid="export-backup"]').trigger('click');
      await flushPromises();
      expect(supportMocks.shareBackupFile).toHaveBeenCalledWith(
        expect.any(Array),
        'breath-in-flow-backup-2026-12-12.json'
      );
      expect(wrapper.get('[data-testid="export-status"]').attributes('role')).toBe('status');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not touch native or backup APIs on mount', () => {
    mount(AppSettings);
    expect(supportMocks.sendSupportMessage).not.toHaveBeenCalled();
    expect(supportMocks.shareBackupFile).not.toHaveBeenCalled();
    expect(supportMocks.createSupportMessage).not.toHaveBeenCalled();
    expect(backupServiceMock.createBackup).not.toHaveBeenCalled();
    expect(backupServiceMock.parseBackupFile).not.toHaveBeenCalled();
    expect(backupServiceMock.restoreBackup).not.toHaveBeenCalled();
  });

  it('exports a backup by creating it and sharing the JSON', async () => {
    const wrapper = mount(AppSettings);
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();

    expect(backupServiceMock.createBackup).toHaveBeenCalledTimes(1);
    expect(supportMocks.shareBackupFile).toHaveBeenCalledTimes(1);
    expect(supportMocks.shareBackupFile.mock.calls[0][0]).toEqual(['{"formatVersion":1', '}']);
    expect(wrapper.get('[data-testid="export-status"]').text().length).toBeGreaterThan(0);
  });

  it('surfaces an export failure message', async () => {
    backupServiceMock.createBackup.mockRejectedValue(new Error('disk full'));
    const wrapper = mount(AppSettings);
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="export-status"]').text().toLowerCase()).toContain('export');
    expect(supportMocks.shareBackupFile).not.toHaveBeenCalled();

    backupServiceMock.createBackup.mockRejectedValue(new BackupTooLargeError());
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-testid="export-status"]').text()).toContain(
      'Delete some older pulse results'
    );
  });

  it('keeps backup prompts local and moves the due date only on successful export', async () => {
    const wrapper = mount(AppSettings);
    await wrapper.get('[role="switch"]').trigger('click');
    const state = () => JSON.parse(localStorage.getItem(BACKUP_REMINDER_KEY) || '{}');
    const firstDue = state().due;
    expect(firstDue).toBeGreaterThan(Date.now());
    supportMocks.shareBackupFile.mockResolvedValueOnce({ method: 'cancel' });
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    expect(state()).toEqual({ last: 0, due: firstDue });
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    expect(state().last).toBeGreaterThan(0);
    expect(state().due - state().last).toBe(7 * 86400000);
    expect(wrapper.text()).toContain('Last export on this device');
    wrapper.unmount();
  });

  it('shows no export status when the user cancels the share sheet', async () => {
    supportMocks.shareBackupFile.mockResolvedValue({ method: 'cancel' });
    const wrapper = mount(AppSettings);
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();

    expect(backupServiceMock.createBackup).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="export-status"]').exists()).toBe(false);
  });

  it('keeps one export going when Settings closes and opens again', async () => {
    let finish = (_result: { method: string }) => {};
    supportMocks.shareBackupFile.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    const first = mount(AppSettings);
    await first.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    first.unmount();

    const second = mount(AppSettings);
    const button = second.get('[data-testid="export-backup"]');
    expect(button.attributes('disabled')).toBeDefined();
    finish({ method: 'download' });
    await flushPromises();
    expect(button.attributes('disabled')).toBeUndefined();
    expect(second.get('[data-testid="export-status"]').text()).toBe('Backup downloaded.');
    expect(supportMocks.shareBackupFile).toHaveBeenCalledOnce();
    second.unmount();

    expect(mount(AppSettings).find('[data-testid="export-status"]').exists()).toBe(false);
  });

  it('previews an imported backup without restoring it', async () => {
    const wrapper = mount(AppSettings);
    const input = attachFile(wrapper);
    await input.trigger('change');
    await flushPromises();

    const preview = wrapper.get('[data-testid="backup-preview"]').text();
    expect(preview).toContain('2 sessions');
    expect(preview).toContain('3 pulse readings');
    expect(backupServiceMock.restoreBackup).not.toHaveBeenCalled();
  });

  it('restores only after the confirmation is accepted', async () => {
    const wrapper = mount(AppSettings);
    const input = attachFile(wrapper);
    await input.trigger('change');
    await flushPromises();

    expect(wrapper.get('[data-testid="backup-preview"]').text()).toContain('2 sessions');
    expect(backupServiceMock.restoreBackup).not.toHaveBeenCalled();

    await wrapper.get('[data-testid="confirm-restore"]').trigger('click');
    await flushPromises();

    expect(backupServiceMock.restoreBackup).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="restore-status"]').text().length).toBeGreaterThan(0);

    // Only the latest message stays.
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="restore-status"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="export-status"]').exists()).toBe(true);
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.find('[data-testid="export-status"]').exists()).toBe(false);
  });

  it('exposes an accessible confirmation dialog', async () => {
    const wrapper = mount(AppSettings, { attachTo: document.body });
    const input = attachFile(wrapper);
    await input.trigger('change');
    await flushPromises();

    const dialog = document.body.querySelector('[data-testid="restore-confirm-dialog"]');
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBeTruthy();
  });

  it('keeps the confirmation open and shows progress until the restore finishes', async () => {
    let finishRestore = () => {};
    backupServiceMock.restoreBackup.mockReturnValue(
      new Promise<void>((resolve) => {
        finishRestore = resolve;
      })
    );
    const wrapper = mount(AppSettings, { attachTo: document.body });
    await attachFile(wrapper).trigger('change');
    await flushPromises();
    const confirm = wrapper.get('[data-testid="confirm-restore"]');
    await confirm.trigger('click');
    expect(confirm.text()).toBe('Restoring…');

    const dialog = '[data-testid="restore-confirm-dialog"]';
    await wrapper.get(dialog).trigger('keydown', { key: 'Escape' });
    expect(wrapper.find(dialog).exists()).toBe(true);

    finishRestore();
    await flushPromises();
    expect(wrapper.find(dialog).exists()).toBe(false);
    expect(wrapper.get('[data-testid="restore-status"]').text()).toContain('has been restored');
  });

  it('cancels without performing any write', async () => {
    const wrapper = mount(AppSettings);
    const input = attachFile(wrapper);
    await input.trigger('change');
    await flushPromises();

    await wrapper.get('[data-testid="cancel-restore"]').trigger('click');
    await flushPromises();

    expect(backupServiceMock.restoreBackup).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="backup-preview"]').exists()).toBe(false);
  });

  it('surfaces a rollback error message', async () => {
    backupServiceMock.restoreBackup.mockRejectedValue(
      new BackupRestoreError('rollback', 'Rollback failed; data may be inconsistent.')
    );
    const wrapper = mount(AppSettings);
    const input = attachFile(wrapper);
    await input.trigger('change');
    await flushPromises();
    await wrapper.get('[data-testid="confirm-restore"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="restore-status"]').text().toLowerCase()).toContain(
      'inconsistent'
    );
  });

  it('resets the file input so the same file can be retried', async () => {
    const wrapper = mount(AppSettings);
    const input = attachFile(wrapper);
    await input.trigger('change');
    await flushPromises();

    expect((input.element as HTMLInputElement).value).toBe('');
  });

  it('explains why a file cannot be restored', async () => {
    backupServiceMock.parseBackupFile.mockRejectedValue(
      new BackupRestoreError('validate', 'This file isn’t a Breath in Flow backup.')
    );
    const wrapper = mount(AppSettings);
    const input = attachFile(wrapper);
    await input.trigger('change');
    await flushPromises();

    const status = wrapper.get('[data-testid="restore-status"]');
    expect(status.text()).toBe('This file isn’t a Breath in Flow backup.');
    expect(status.attributes('role')).toBe('alert');
    expect(wrapper.find('[data-testid="backup-preview"]').exists()).toBe(false);
  });

  it('sends feedback and reports which channel succeeded', async () => {
    supportMocks.sendSupportMessage.mockResolvedValue({ method: 'clipboard' });
    const wrapper = mount(AppSettings);
    await wrapper.get('[data-testid="send-feedback"]').trigger('click');
    await flushPromises();

    expect(supportMocks.sendSupportMessage).toHaveBeenCalledTimes(1);
    expect(wrapper.get('[data-testid="feedback-status"]').text().toLowerCase()).toContain(
      'clipboard'
    );
  });

  it('offers the exact draft to copy after an uncertain email handoff', async () => {
    supportMocks.sendSupportMessage.mockResolvedValue({
      method: 'email',
      message: 'Device details',
    });
    const copy = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockRejectedValueOnce(new Error('no clipboard'))
      .mockResolvedValue(undefined);
    onTestFinished(() => copy.mockRestore());
    const wrapper = mount(AppSettings);
    await wrapper.get('[data-testid="send-feedback"]').trigger('click');
    await flushPromises();
    const button = () =>
      wrapper.findAll('button').find((b) => b.text() === 'Copy feedback details');
    expect(wrapper.text()).toContain('hello@breathinflow.app');
    await button()!.trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('clipboard permissions');
    await button()!.trigger('click');
    await flushPromises();
    expect(copy).toHaveBeenLastCalledWith('Device details');
    expect(button()).toBeUndefined();
  });

  it('shows no feedback status when the user cancels the share sheet', async () => {
    supportMocks.sendSupportMessage.mockResolvedValue({ method: 'cancel' });
    const wrapper = mount(AppSettings);
    await wrapper.get('[data-testid="send-feedback"]').trigger('click');
    await flushPromises();

    expect(supportMocks.sendSupportMessage).toHaveBeenCalledTimes(1);
    expect(wrapper.find('[data-testid="feedback-status"]').exists()).toBe(false);
  });

  it('blocks restore while a previous export is waiting for the share sheet', async () => {
    let finish!: () => void;
    supportMocks.shareBackupFile.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ method: 'share' });
        })
    );
    const wrapper = mount(AppSettings);
    const input = attachFile(wrapper);
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    expect((input.element as HTMLInputElement).disabled).toBe(true);
    await input.trigger('change');
    expect(backupServiceMock.parseBackupFile).not.toHaveBeenCalled();
    finish();
    await flushPromises();
    expect((input.element as HTMLInputElement).disabled).toBe(false);
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.find('[data-testid="export-status"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="backup-preview"]').exists()).toBe(true);
  });

  it('waits until async erase steps finish before bumping practiceResetVersion', async () => {
    let finishAsyncErase!: () => void;
    supportMocks.clearCachedBackups.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finishAsyncErase = resolve;
      })
    );
    const storage = useStorage();
    const versionBefore = storage.practiceResetVersion.value;
    const practice = storage.createSession(DEFAULT_BREATHING_CONFIG);
    const wrapper = mount(AppSettings);

    await wrapper.get('[data-testid="erase-all-data"]').trigger('click');
    await wrapper.get('[data-testid="confirm-erase"]').trigger('click');
    await flushPromises();
    // Active tabs must not remount while async erase steps (such as IndexedDB clear) are pending.
    expect(storage.practiceResetVersion.value).toBe(versionBefore);

    expect(() => storage.restoreSession(practice)).toThrow();
    expect(storage.sessions.value).toEqual([]);
    finishAsyncErase();
    await waitForUpdate(() =>
      expect(wrapper.get('[data-testid="erase-status"]').text()).toBe('All local data was erased.')
    );
    expect(storage.practiceResetVersion.value).toBe(versionBefore + 1);
  });

  it('keeps backup reminder settings synchronized across windows before writing', async () => {
    const wrapper = mount(AppSettings);
    // Simulate another tab enabling the weekly reminder while this window was open.
    const otherDue = Date.now() + 7 * 86_400_000;
    localStorage.setItem(BACKUP_REMINDER_KEY, JSON.stringify({ last: 0, due: otherDue }));

    // Exporting in this window must preserve the other tab's enabled reminder instead of turning it off.
    await wrapper.get('[data-testid="export-backup"]').trigger('click');
    await flushPromises();
    const saved = JSON.parse(localStorage.getItem(BACKUP_REMINDER_KEY)!);
    expect(saved.last).toBeGreaterThan(0);
    expect(saved.due).toBeGreaterThan(saved.last);

    // Storage event from another window clearing the reminder updates the switch immediately.
    localStorage.removeItem(BACKUP_REMINDER_KEY);
    window.dispatchEvent(new StorageEvent('storage', { key: BACKUP_REMINDER_KEY }));
    await wrapper.vm.$nextTick();
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false');
  });

  it('surfaces an error when every feedback channel fails', async () => {
    // share unavailable -> mailto open throws -> clipboard write rejects all
    // surface as a rejected sendSupportMessage; the UI must report the failure.
    supportMocks.sendSupportMessage.mockRejectedValue(new Error('no channel available'));
    const wrapper = mount(AppSettings);
    await wrapper.get('[data-testid="send-feedback"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-testid="feedback-status"]').text().toLowerCase()).toContain(
      'could not'
    );
  });
});
