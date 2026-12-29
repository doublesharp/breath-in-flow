import { computed, ref, onMounted, onUnmounted, watch } from 'vue';
import { assertDataWritable } from '@/services/dataReplacement';
import { BACKUP_REMINDER_KEY } from '@/constants/storageKeys';

const week = 7 * 24 * 60 * 60 * 1000;

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(BACKUP_REMINDER_KEY) || '{}');
    return {
      last: Number.isSafeInteger(saved.last) ? Number(saved.last) : 0,
      due: Number.isSafeInteger(saved.due) ? Number(saved.due) : 0,
    };
  } catch {
    return { last: 0, due: 0 };
  }
}
const reminder = ref(load());
const error = ref(false);

if (typeof window !== 'undefined') {
  window.addEventListener('storage', ({ key }) => {
    if (key === null || key === BACKUP_REMINDER_KEY) {
      reminder.value = load();
    }
  });
}

function save(last: number, due: number) {
  try {
    assertDataWritable();
    localStorage.setItem(BACKUP_REMINDER_KEY, JSON.stringify({ last, due }));
    reminder.value = { last, due };
    error.value = false;
    return true;
  } catch {
    error.value = true;
    return false;
  }
}

export function clearBackupReminder() {
  localStorage.removeItem(BACKUP_REMINDER_KEY);
  reminder.value = { last: 0, due: 0 };
  error.value = false;
}

export function recordBackupExport() {
  const current = load();
  reminder.value = current;
  const time = Date.now();
  save(time, current.due > 0 ? time + week : 0);
}

export function useBackupReminder() {
  const now = ref(Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refresh = () => {
    clearTimeout(timer);
    now.value = Date.now();
    const remaining = reminder.value.due - now.value;
    if (remaining > 0) timer = setTimeout(refresh, Math.min(remaining, week));
  };
  watch(() => reminder.value.due, refresh, { immediate: true });
  onMounted(() => document.addEventListener('visibilitychange', refresh));
  onUnmounted(() => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', refresh);
  });
  const enabled = computed(() => reminder.value.due > 0);
  return {
    reminderEnabled: enabled,
    reminderError: error,
    lastExport: computed(() =>
      reminder.value.last ? new Date(reminder.value.last).toLocaleDateString() : ''
    ),
    backupDue: computed(() => enabled.value && now.value >= reminder.value.due),
    setReminder(enabled: boolean) {
      const current = load();
      reminder.value = current;
      return save(current.last, enabled ? Date.now() + week : 0);
    },
  };
}
