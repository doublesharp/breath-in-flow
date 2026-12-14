import { computed, ref, onMounted, onUnmounted } from 'vue';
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
function save(last: number, due: number) {
  try {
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

export function useBackupReminder() {
  const now = ref(Date.now());
  const refresh = () => {
    now.value = Date.now();
  };
  onMounted(() => document.addEventListener('visibilitychange', refresh));
  onUnmounted(() => document.removeEventListener('visibilitychange', refresh));
  const enabled = computed(() => reminder.value.due > 0);
  return {
    reminderEnabled: enabled,
    reminderError: error,
    lastExport: computed(() =>
      reminder.value.last ? new Date(reminder.value.last).toLocaleDateString() : ''
    ),
    backupDue: computed(() => enabled.value && now.value >= reminder.value.due),
    setReminder(enabled: boolean) {
      return save(reminder.value.last, enabled ? Date.now() + week : 0);
    },
    recordExport() {
      const time = Date.now();
      save(time, enabled.value ? time + week : 0);
    },
  };
}
