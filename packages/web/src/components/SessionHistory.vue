<template>
  <div class="journal">
    <Teleport to="body">
      <Transition name="modal">
        <div
          v-if="confirmingClear"
          ref="clearDialogRef"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="clear-journal-title"
          aria-describedby="clear-journal-detail"
          class="flow-overlay z-[100]"
          @click.self="confirmingClear = false"
        >
          <div class="flow-confirm flow-paper">
            <FlowIcon name="trash" class="confirm-icon text-danger" />
            <h3 id="clear-journal-title">Clear your journal?</h3>
            <p id="clear-journal-detail" class="text-muted">
              This removes
              {{
                sessions.length === 1
                  ? 'your only session and its notes'
                  : `all ${sessions.length} sessions and their notes`
              }}
              from this device. It can’t be undone.
            </p>
            <p v-if="clearError" role="alert" class="mt-3 text-danger">{{ clearError }}</p>
            <div class="flow-actions">
              <button type="button" class="btn-secondary" @click="confirmingClear = false">Cancel</button>
              <button type="button" class="btn-danger" @click="clearJournal">Clear journal</button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>
    <SessionDetails
      :session="openSession"
      @close="openSession = null"
      @deleted="continueAfterDelete"
      @repeat="emit('repeat', $event)"
    />

    <div class="page-heading">
      <h2 ref="titleRef" class="page-title" tabindex="-1">Journal</h2>
      <button v-if="sessions.length" type="button" class="btn-secondary" @click="emit('analytics')">
        <FlowIcon name="chart-spline" /> Analytics
      </button>
    </div>

    <section v-if="!sessions.length" class="empty-state">
      <FlowIcon name="book-open" />
      <h3>Your journal starts with one practice</h3>
      <p>Every session is saved here, with how it felt and any notes you add.</p>
      <button type="button" class="btn-primary" @click="emit('practice')">Start a practice</button>
    </section>
    <template v-else>
      <p class="text-secondary">
        {{ weekCount }} {{ weekCount === 1 ? 'session' : 'sessions' }} in the last seven days
      </p>
      <ol class="journal-week" aria-label="Days practiced">
        <li v-for="day in week" :key="day.date" :class="{ practiced: day.count }">
          <span>{{ day.label }}</span
          ><b>{{ day.number }}</b>
          <span class="sr-only">{{ day.count }} completed</span>
        </li>
      </ol>

      <h3 class="flow-kicker">Sessions</h3>
      <div v-if="isFiltering || sessions.length > UNFILTERED_SESSIONS" class="journal-tools">
        <input
          v-model="query"
          aria-label="Search journal"
          class="form-input"
          type="search"
          enterkeyhint="search"
          placeholder="Search"
        />
        <select v-model="routine" class="form-select" aria-label="Filter by routine">
          <option value="">All routines</option>
          <option v-for="name in routineNames" :key="name" :value="name">{{ name }}</option>
        </select>
      </div>
      <p class="sr-only" role="status">{{ isFiltering ? `${filtered.length} found` : '' }}</p>

      <div v-if="!filtered.length" class="py-6 text-center">
        <p class="text-secondary">No matching sessions</p>
        <button type="button" class="btn-ghost mt-2" @click="clearFilters">Show all sessions</button>
      </div>
      <ul v-else ref="listRef" class="journal-list">
        <li v-for="(session, index) in visibleSessions" :key="session.id">
          <button type="button" class="choice-row" data-testid="session-card" @click="open(session, index)">
            <i class="journal-art" :class="{ dusk: isEvening(session.startedAt) }" aria-hidden="true"></i>
            <span>
              <b class="wrap-anywhere">{{ session.configSnapshot.name }}</b>
              <span>{{ sessionLine(session) }}</span>
              <span v-if="session.checkIn || session.notes" class="journal-reflection">
                <span v-if="session.checkIn?.before || session.checkIn?.after" class="journal-feelings">
                  <template v-if="session.checkIn.before">
                    <FlowIcon :name="feelings[session.checkIn.before].icon" />
                    <span class="sr-only">Felt {{ feelings[session.checkIn.before].label.toLowerCase() }} before.</span>
                  </template>
                  <FlowIcon
                    v-if="session.checkIn.before && session.checkIn.after"
                    name="arrow-right"
                    class="feeling-change"
                  />
                  <template v-if="session.checkIn.after">
                    <FlowIcon :name="feelings[session.checkIn.after].icon" />
                    <!-- VoiceOver would run this into your words without the space at its end. -->
                    <span class="sr-only"
                      >Felt {{ feelings[session.checkIn.after].label.toLowerCase() }} after.&nbsp;</span
                    >
                  </template>
                </span>
                <span class="line-clamp-2 wrap-anywhere">{{ ownWords(session) }}</span>
              </span>
            </span>
            <FlowIcon name="chevron-right" />
          </button>
        </li>
      </ul>

      <div class="journal-end">
        <template v-if="hiddenCount > 0">
          <p class="text-sm text-muted">Showing {{ visibleSessions.length }} of {{ filtered.length }}</p>
          <button type="button" data-testid="show-more-sessions" class="btn-secondary" @click="showMoreSessions">
            Show {{ Math.min(SESSIONS_PER_PAGE, hiddenCount) }} more
          </button>
        </template>
        <button v-if="!isFiltering" type="button" class="btn-ghost discard-action" @click="askToClear">
          Clear journal
        </button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, nextTick, ref, shallowRef, watch } from 'vue';
import type { BreathingConfig, Session } from '@breath-in-flow/shared';
import FlowIcon from './FlowIcon.vue';
import SessionDetails from './SessionDetails.vue';
import { useStorage } from '../composables';
import { useModalIsolation } from '../composables/useModalIsolation';
import { feelings } from '../utils/feelings';
import { isEvening, sessionLine } from '../utils/practiceSummary';

const emit = defineEmits<{ repeat: [config: BreathingConfig]; analytics: []; practice: [] }>();
const storage = useStorage();

const sessions = computed(() => storage.getAllSessions());
const localDay = ref(new Date());
let midnight: ReturnType<typeof setTimeout>;
function refreshDay() {
  const now = new Date();
  localDay.value = now;
  clearTimeout(midnight);
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  midnight = setTimeout(refreshDay, next.getTime() - now.getTime());
}
onMounted(() => {
  refreshDay();
  document.addEventListener('visibilitychange', refreshDay);
  window.addEventListener('focus', refreshDay);
});
onUnmounted(() => {
  clearTimeout(midnight);
  document.removeEventListener('visibilitychange', refreshDay);
  window.removeEventListener('focus', refreshDay);
});
const week = computed(() => {
  const today = localDay.value;
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + index);
    return {
      date: day.toDateString(),
      label: day.toLocaleDateString(undefined, { weekday: 'short' }),
      number: day.getDate(),
      count: 0,
    };
  });
  const byDay = new Map(days.map((day) => [day.date, day]));
  for (const session of sessions.value) {
    if (session.status !== 'COMPLETED') continue;
    const day = byDay.get(new Date(session.startedAt).toDateString());
    if (day) day.count++;
  }
  return days;
});
const weekCount = computed(() => week.value.reduce((n, day) => n + day.count, 0));

// A handful of sessions needs no search, and a long history is slow to open in full.
const UNFILTERED_SESSIONS = 5;
const SESSIONS_PER_PAGE = 50;
const visibleCount = ref(SESSIONS_PER_PAGE);
const query = ref('');
const routine = ref('');
const isFiltering = computed(() => !!query.value.trim() || !!routine.value);
const routineNames = computed(() => [...new Set(sessions.value.map((s) => s.configSnapshot.name))].sort());
const filtered = computed(() => {
  const text = query.value.trim().toLocaleLowerCase();
  if (!isFiltering.value) return sessions.value;
  return sessions.value.filter(
    (session) =>
      (!routine.value || routine.value === session.configSnapshot.name) &&
      `${session.configSnapshot.name}\n${ownWords(session)}`.toLocaleLowerCase().includes(text)
  );
});
watch(routineNames, (names) => {
  if (!names.includes(routine.value)) routine.value = '';
});
watch([query, routine], () => {
  visibleCount.value = SESSIONS_PER_PAGE;
});
const visibleSessions = computed(() => filtered.value.slice(0, visibleCount.value));
const hiddenCount = computed(() => filtered.value.length - visibleSessions.value.length);

function ownWords({ checkIn, notes }: Session): string {
  return [checkIn?.comment, notes].filter(Boolean).join('\n');
}

function clearFilters() {
  query.value = '';
  routine.value = '';
}

const titleRef = ref<HTMLElement | null>(null);
const listRef = ref<HTMLElement | null>(null);

async function showMoreSessions() {
  const firstNew = visibleSessions.value.length;
  visibleCount.value += SESSIONS_PER_PAGE;
  await focusSession(firstNew);
}

// The control that changed the list moves or disappears with it, which would drop focus.
async function focusSession(index: number) {
  await nextTick();
  const row = listRef.value?.children[index]?.querySelector('button');
  (row ?? titleRef.value)?.focus({ preventScroll: true });
}

// Held as it was when opened, so deleting it in another window can't close it over unsaved notes.
const openSession = shallowRef<Session | null>(null);
let openIndex = 0;
function open(session: Session, index: number) {
  openIndex = index;
  openSession.value = session;
}

async function continueAfterDelete() {
  openSession.value = null;
  await focusSession(Math.min(openIndex, visibleSessions.value.length - 1));
}

const confirmingClear = ref(false);
const clearError = ref('');
const clearDialogRef = ref<HTMLElement | null>(null);
useModalIsolation(clearDialogRef, confirmingClear, { onEscape: () => (confirmingClear.value = false) });

function askToClear() {
  clearError.value = '';
  confirmingClear.value = true;
}

async function clearJournal() {
  try {
    storage.deleteAllSessions();
  } catch {
    clearError.value = 'Your journal could not be cleared. Please try again.';
    return;
  }
  confirmingClear.value = false;
  await focusSession(0);
}
</script>

<style scoped>
.modal-enter-active,
.modal-leave-active {
  transition: opacity 0.3s ease;
}

.modal-enter-active .flow-confirm,
.modal-leave-active .flow-confirm {
  transition:
    transform 0.3s ease,
    opacity 0.3s ease;
}

.modal-enter-from,
.modal-leave-to {
  opacity: 0;
}

.modal-enter-from .flow-confirm,
.modal-leave-to .flow-confirm {
  transform: scale(0.95) translateY(10px);
  opacity: 0;
}
</style>
