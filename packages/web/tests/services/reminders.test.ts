import { describe, it, expect, vi, beforeEach } from 'vitest';
import { waitForUpdate } from '../timing';
import {
  cancelReminders,
  practiceCalendar,
  readReminders,
  saveReminder,
  subscribeReminders,
  type ReminderChange,
} from '@/services/reminders';

const plugin = vi.hoisted(() => ({
  // Native Capacitor proxies turn every method name into a bridge call.
  // Await the module, never the plugin itself, or Android calls "then".
  get then(): never {
    throw new Error('LocalNotifications.then() is not implemented on android');
  },
  schedule: vi.fn(),
  cancel: vi.fn(),
  removeDeliveredNotificationsById: vi.fn(),
  getAll: vi.fn(),
  getPending: vi.fn().mockResolvedValue({ notifications: [] }),
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
}));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: plugin }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));

describe('practice reminders', () => {
  beforeEach(() => vi.resetAllMocks());

  it('only requests permission from a valid explicit save and handles denial', async () => {
    plugin.getAll.mockResolvedValue({
      notifications: [
        { id: 1101, extra: { time: '12:15' } },
        { id: 11, extra: { time: '10:10' } },
      ],
    });
    expect(await readReminders()).toEqual({ 1101: '12:15' });
    expect(plugin.getAll).toHaveBeenCalledWith({ state: 'SCHEDULED' });
    await expect(saveReminder(1101, '25:30')).rejects.toThrow();
    expect(plugin.requestPermissions).not.toHaveBeenCalled();
    plugin.checkPermissions.mockResolvedValue({ display: 'prompt' });
    plugin.requestPermissions.mockResolvedValue({ display: 'denied' });
    expect(await saveReminder(1101, '09:00')).toBe(false);
    expect(plugin.schedule).not.toHaveBeenCalled();
  });

  it('updates a stable daily slot and cancels only practice alarms on erase', async () => {
    plugin.checkPermissions.mockResolvedValue({ display: 'granted' });
    expect(await saveReminder(1102, '00:05')).toBe(true);
    expect(plugin.requestPermissions).not.toHaveBeenCalled();
    expect(plugin.schedule).toHaveBeenCalledWith({
      notifications: [
        expect.objectContaining({
          id: 1102,
          isExactNotification: false,
          extra: { time: '00:05' },
          schedule: { on: { hour: 0, minute: 5 }, repeats: true },
        }),
      ],
    });
    await cancelReminders();
    expect(plugin.removeDeliveredNotificationsById).toHaveBeenCalledWith({ ids: [1101, 1102] });
    expect(plugin.cancel).toHaveBeenCalledWith({ notifications: [{ id: 1101 }, { id: 1102 }] });
  });

  it('builds a floating calendar event with the next local date across year end', () => {
    const now = new Date(2026, 11, 31, 21, 30);
    expect(practiceCalendar('20:00', now)).toContain(
      'DTSTART:20270101T200000\r\nDURATION:PT3M\r\nRRULE:FREQ=DAILY'
    );
    expect(practiceCalendar('23:00', now)).toContain('DTSTART:20261231T230000');
    expect(() => practiceCalendar('23:60')).toThrow();
  });

  it('aborts an in-flight reminder save before scheduling if cancellation is requested', async () => {
    let resolvePermissions!: (value: { display: string }) => void;
    plugin.checkPermissions.mockResolvedValue({ display: 'prompt' });
    plugin.requestPermissions.mockReturnValue(
      new Promise<{ display: string }>((resolve) => {
        resolvePermissions = resolve;
      })
    );
    plugin.cancel.mockResolvedValue(undefined);

    const saving = saveReminder(1101, '08:00');
    await waitForUpdate(() => expect(plugin.requestPermissions).toHaveBeenCalledTimes(1));

    const canceling = cancelReminders();
    resolvePermissions({ display: 'granted' });

    expect(await saving).toBe(false);
    await canceling;
    expect(plugin.schedule).not.toHaveBeenCalled();
    expect(plugin.cancel).toHaveBeenCalledTimes(1);

    plugin.checkPermissions.mockResolvedValue({ display: 'granted' });
    plugin.schedule.mockResolvedValue(undefined);
    expect(await saveReminder(1101, '08:00')).toBe(true);
    expect(plugin.schedule).toHaveBeenCalledTimes(1);
  });

  it('serializes cancellation behind an in-flight schedule and notifies subscribers in order', async () => {
    const events: ReminderChange[] = [];
    const unsubscribe = subscribeReminders((change) => events.push(change));
    try {
      let resolveSchedule!: () => void;
      plugin.checkPermissions.mockResolvedValue({ display: 'granted' });
      plugin.schedule.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveSchedule = resolve;
        })
      );
      plugin.cancel.mockResolvedValue(undefined);

      const saving = saveReminder(1101, '08:00');
      await waitForUpdate(() => expect(plugin.schedule).toHaveBeenCalledTimes(1));

      const canceling = cancelReminders();
      await Promise.resolve();
      expect(plugin.cancel).not.toHaveBeenCalled();

      resolveSchedule();
      expect(await saving).toBe(true);
      await canceling;

      expect(plugin.cancel).toHaveBeenCalledTimes(1);
      expect(events).toEqual([
        { type: 'saved', id: 1101, time: '08:00' },
        { type: 'canceled', ids: [1101, 1102] },
      ]);
    } finally {
      unsubscribe();
    }
  });

  it('does not notify subscribers or poison the queue when cancellation throws', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeReminders(listener);
    try {
      plugin.cancel.mockRejectedValueOnce(new Error('os error')).mockResolvedValueOnce(undefined);

      await expect(cancelReminders()).rejects.toThrow('os error');
      expect(listener).not.toHaveBeenCalled();

      await cancelReminders();
      expect(listener).toHaveBeenCalledWith({ type: 'canceled', ids: [1101, 1102] });
    } finally {
      unsubscribe();
    }
  });
});
