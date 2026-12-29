import { enableAutoUnmount, mount } from '@vue/test-utils';
import { defineComponent, nextTick } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearBackupReminder,
  recordBackupExport,
  useBackupReminder,
} from '@/composables/useBackupReminder';
import { BACKUP_REMINDER_KEY } from '@/constants/storageKeys';

enableAutoUnmount(afterEach);
const week = 7 * 86_400_000;
const Reminder = defineComponent({
  setup: () => useBackupReminder(),
  template: '<p v-if="backupDue">Due</p>',
});

describe('backup reminder deadlines', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearBackupReminder();
  });

  afterEach(() => {
    vi.useRealTimers();
    clearBackupReminder();
  });

  it('reschedules after an export and becomes due while the page stays visible', async () => {
    const wrapper = mount(Reminder);
    wrapper.vm.setReminder(true);
    await nextTick();
    await vi.advanceTimersByTimeAsync(week - 1);
    expect(wrapper.text()).toBe('');
    recordBackupExport();
    await nextTick();
    await vi.advanceTimersByTimeAsync(week - 1);
    expect(wrapper.text()).toBe('');
    await vi.advanceTimersByTimeAsync(1);
    expect(wrapper.text()).toBe('Due');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tracks other windows, rechecks on resume, and clears pending work on disable or unmount', async () => {
    const wrapper = mount(Reminder);
    const update = async (delay: number) => {
      localStorage.setItem(BACKUP_REMINDER_KEY, JSON.stringify({ due: Date.now() + delay }));
      window.dispatchEvent(new StorageEvent('storage', { key: BACKUP_REMINDER_KEY }));
      await nextTick();
    };
    await update(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(wrapper.text()).toBe('Due');
    await update(5000);
    expect(wrapper.text()).toBe('');
    vi.setSystemTime(Date.now() + 5000);
    document.dispatchEvent(new Event('visibilitychange'));
    await nextTick();
    expect(wrapper.text()).toBe('Due');
    await update(5000);
    wrapper.vm.setReminder(false);
    await nextTick();
    expect(vi.getTimerCount()).toBe(0);
    await update(5000);
    expect(vi.getTimerCount()).toBe(1);
    wrapper.unmount();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(vi.getTimerCount()).toBe(0);
  });
});
