<template>
  <section aria-labelledby="reminders-title">
    <h3 id="reminders-title" class="section-title">Practice reminders</h3>
    <p class="settings-note">
      {{
        native
          ? 'Choose up to two daily reminders. Your device may delay notifications.'
          : 'Download a daily event and open it in your calendar. Edit or remove reminders there.'
      }}
    </p>
    <div v-for="(id, i) in slots" :key="id" class="mt-3 flex flex-wrap items-end gap-2">
      <label class="w-36 text-sm font-medium text-primary">
        {{ native ? 'Reminder ' + (i + 1) : 'Daily at' }}
        <!-- iOS sizes a time field its own way, past the edge of its label, unless its appearance is reset. -->
        <input type="time" v-model="times[id]" required class="form-input mt-1 appearance-none" :disabled="locked" />
      </label>
      <button
        type="button"
        class="btn-secondary"
        :aria-label="native ? `${saved[id] ? 'Update' : 'Set'} reminder ${i + 1}` : undefined"
        :disabled="locked || !times[id] || saved[id] === times[id]"
        @click="save(id)"
      >
        {{ native ? (saved[id] ? 'Update' : 'Set reminder') : 'Add to calendar' }}
      </button>
      <button
        v-if="saved[id]"
        type="button"
        class="btn-ghost"
        :aria-label="'Remove reminder at ' + saved[id]"
        :disabled="locked"
        @click="remove(id)"
      >
        Remove
      </button>
    </div>
    <p v-if="status" role="status" class="mt-2 text-sm text-secondary">{{ status }}</p>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { Capacitor } from '@capacitor/core';
import {
  reminderIds,
  saveReminder,
  readReminders,
  cancelReminders,
  practiceCalendar,
  subscribeReminders,
  type ReminderId,
} from '@/services/reminders';

const props = defineProps<{ disabled?: boolean }>();

const native = Capacitor.isNativePlatform();
const slots = native ? reminderIds : reminderIds.slice(0, 1);
const defaultTimes: Record<ReminderId, string> = { 1101: '08:00', 1102: '20:00' };
const times = ref<Record<ReminderId, string>>({ ...defaultTimes });
const saved = ref<Partial<Record<ReminderId, string>>>({});
const busy = ref(false);
const locked = computed(() => busy.value || !!props.disabled);
const status = ref('');

const unsubscribe = subscribeReminders((change) => {
  if (change.type === 'saved') {
    saved.value[change.id] = change.time;
    status.value = 'Daily reminder set for ' + change.time + '.';
    return;
  }
  for (const id of change.ids) delete saved.value[id];
  if (reminderIds.every((id) => change.ids.includes(id))) {
    times.value = { ...defaultTimes };
    status.value = '';
  } else {
    status.value = 'Daily reminder removed.';
  }
});

onUnmounted(unsubscribe);

async function run(action: () => Promise<void>) {
  if (locked.value) return;
  busy.value = true;
  status.value = '';
  try {
    await action();
  } catch {
    status.value = 'Could not access reminders. Check your device settings and try again.';
  } finally {
    busy.value = false;
  }
}

onMounted(() => {
  if (native)
    void run(async () => {
      saved.value = await readReminders();
      Object.assign(times.value, saved.value);
    });
});

function save(id: ReminderId) {
  return run(async () => {
    const time = times.value[id];
    if (!native) {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([practiceCalendar(time)], { type: 'text/calendar;charset=utf-8' }));
      link.download = 'breath-in-flow.ics';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      status.value = 'Open the downloaded event in your calendar to finish.';
    } else if (Object.values(saved.value).includes(time)) {
      status.value = 'There’s already a reminder for this time.';
    } else if (!(await saveReminder(id, time)) && !props.disabled) {
      status.value = 'Enable notifications for Breath in Flow in your device settings to receive reminders.';
    }
  });
}
function remove(id: ReminderId) {
  return run(() => cancelReminders([id]));
}
</script>
