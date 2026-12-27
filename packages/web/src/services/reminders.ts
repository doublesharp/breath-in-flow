import { Capacitor } from '@capacitor/core';

export const reminderIds = [1101, 1102] as const;
export type ReminderId = (typeof reminderIds)[number];
const valid = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export type ReminderChange =
  | { type: 'saved'; id: ReminderId; time: string }
  | { type: 'canceled'; ids: readonly ReminderId[] };

const listeners = new Set<(change: ReminderChange) => void>();
let queue: Promise<void> = Promise.resolve();
const cancelRequests: Record<ReminderId, number> = { 1101: 0, 1102: 0 };

// A pending schedule must finish before an erase cancels it. Keep the queue
// usable after a plugin failure while passing the error back to the caller.
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function notify(change: ReminderChange) {
  for (const listener of listeners) listener(change);
}

export function subscribeReminders(listener: (change: ReminderChange) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Resolve the module, not the plugin proxy. Returning the proxy from an async
// function makes the runtime invoke a nonexistent native "then" method.
const loadNotifications = () => import('@capacitor/local-notifications');

export function readReminders() {
  return enqueue(async () => {
    const times: Partial<Record<ReminderId, string>> = {};
    const { LocalNotifications } = await loadNotifications();
    const { notifications: pending } = await LocalNotifications.getAll({ state: 'SCHEDULED' });
    for (const id of reminderIds) {
      const item = pending.find((n) => n.id === id);
      const time = item?.extra?.time;
      if (typeof time === 'string' && valid.test(time)) times[id] = time;
    }
    return times;
  });
}

// Use a stable system identifier per slot so editing never creates another alarm.
export async function saveReminder(id: ReminderId, time: string) {
  if (!valid.test(time)) throw new RangeError('Choose a time.');
  const startCancel = cancelRequests[id];
  return enqueue(async () => {
    if (cancelRequests[id] !== startCancel) return false;
    const { LocalNotifications } = await loadNotifications();
    let { display } = await LocalNotifications.checkPermissions();
    if (cancelRequests[id] !== startCancel) return false;
    if (display === 'prompt' || display === 'prompt-with-rationale') {
      ({ display } = await LocalNotifications.requestPermissions());
    }
    if (display !== 'granted' || cancelRequests[id] !== startCancel) return false;
    const [hour, minute] = time.split(':').map(Number);
    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title: 'Breath in Flow',
          body: 'Take a moment for your breathing practice.',
          // Capacitor requests Android's exact alarm access by default.
          isExactNotification: false,
          extra: { time },
          schedule: { on: { hour, minute }, repeats: true },
        },
      ],
    });
    notify({ type: 'saved', id, time });
    return true;
  });
}

export async function cancelReminders(ids: readonly ReminderId[] = reminderIds) {
  if (!Capacitor.isNativePlatform()) return;
  for (const id of ids) cancelRequests[id] += 1;
  return enqueue(async () => {
    const { LocalNotifications } = await loadNotifications();
    await LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) });
    notify({ type: 'canceled', ids });
    // A delivered copy may still be visible after cancellation. Only clear
    // this app's reminder slots, including during a complete data erase.
    await LocalNotifications.removeDeliveredNotificationsById({ ids: [...ids] });
  });
}

// Floating local time keeps the daily event at the chosen wall-clock time across DST.
export function practiceCalendar(time: string, now = new Date()) {
  if (!valid.test(time)) throw new RangeError('Choose a time.');
  const [hour, minute] = time.split(':').map(Number);
  const date = new Date(now);
  date.setHours(hour, minute, 0, 0);
  if (date <= now) date.setDate(date.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('');
  const clock = time.replace(':', '');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Breath in Flow//Practice//EN',
    'BEGIN:VEVENT',
    'UID:practice-' + clock + '@breathinflow.doublesharp.com',
    'DTSTAMP:' + now.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z',
    'DTSTART:' + day + 'T' + clock + '00',
    'DURATION:PT3M',
    'RRULE:FREQ=DAILY',
    'SUMMARY:Breath in Flow',
    'BEGIN:VALARM',
    'TRIGGER:PT0S',
    'ACTION:DISPLAY',
    'DESCRIPTION:Time for a breathing practice',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}
