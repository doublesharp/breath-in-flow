<template>
  <div class="space-y-6">
    <!-- Delete Confirmation Modal -->
    <Teleport to="body">
      <Transition name="modal">
        <div
          v-if="showDeleteModal"
          ref="deleteDialogRef"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-session-title"
          class="flow-overlay z-[100]"
          @click.self="cancelDelete"
        >
          <div class="flow-confirm flow-paper">
            <div>
              <FlowIcon name="trash" class="confirm-icon text-danger" />
              <h3 id="delete-session-title" class="text-lg font-semibold text-primary mt-3">Delete Session</h3>
              <div v-if="sessionToDelete" class="mt-3 p-3 rounded-lg bg-surface-inset border border-line-subtle">
                <p class="text-secondary text-sm font-medium">
                  {{ formatSessionForDelete(sessionToDelete) }}
                </p>
              </div>
              <p class="text-muted text-sm mt-3">
                This removes the session and its notes from your journal. This cannot be undone.
              </p>
              <p v-if="deleteError" role="alert" class="mt-3 text-sm text-danger">{{ deleteError }}</p>
            </div>
            <div class="flow-actions">
              <button @click="cancelDelete" class="btn-secondary flex-1">Cancel</button>
              <button @click="confirmDelete" class="btn-danger flex-1">Delete</button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <!-- Clear All Confirmation Modal -->
    <Teleport to="body">
      <Transition name="modal">
        <div
          v-if="showDeleteAllModal"
          ref="deleteAllDialogRef"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="clear-sessions-title"
          class="flow-overlay z-[100]"
          @click.self="cancelDeleteAll"
        >
          <div class="flow-confirm flow-paper">
            <div>
              <FlowIcon name="trash" class="confirm-icon text-danger" />
              <h3 id="clear-sessions-title" class="text-lg font-semibold text-primary mt-3">Clear All Sessions</h3>
              <p class="text-muted text-sm mt-1">
                Are you sure you want to clear
                {{ sessions.length === 1 ? 'your only session' : `all ${sessions.length} sessions` }}? This action
                cannot be undone.
              </p>
              <p v-if="deleteError" role="alert" class="mt-3 text-sm text-danger">{{ deleteError }}</p>
            </div>
            <div class="flow-actions">
              <button @click="cancelDeleteAll" class="btn-secondary flex-1">Cancel</button>
              <button @click="confirmDeleteAll" class="btn-danger flex-1">Clear All</button>
            </div>
          </div>
        </div>
      </Transition>
    </Teleport>

    <div class="journal animate-fade-in">
      <p class="flow-kicker">Last seven days</p>
      <div class="journal-title">
        <h2 aria-label="Session History">Journal</h2>
        <button class="btn-secondary" aria-label="View analytics and insights" @click="emit('analytics')">
          <FlowIcon name="chart-spline" /> Analytics
        </button>
      </div>
      <p class="text-secondary">{{ weekCount }} {{ weekCount === 1 ? 'session' : 'sessions' }} completed</p>
      <ol class="journal-week" aria-label="Days practiced">
        <li v-for="day in week" :key="day.date" :class="{ practiced: day.count }">
          <span>{{ day.label }}</span
          ><b>{{ day.number }}</b>
          <span class="sr-only">{{ day.count }} completed</span>
        </li>
      </ol>
      <div class="flex flex-wrap items-center justify-between gap-3 mb-3">
        <p class="flow-kicker">Session History</p>
        <button
          v-if="sessions.length > 0 && !query && !routine"
          @click="deleteAllSessions"
          class="ml-auto min-h-11 shrink-0 whitespace-nowrap rounded-xl border border-terracotta/25 bg-terracotta/10 px-4 py-2 text-sm font-medium text-danger transition-all hover:border-terracotta/40 hover:bg-terracotta/16 hover:text-primary"
        >
          Clear All
        </button>
      </div>

      <div v-if="sessions.length" class="journal-tools">
        <input
          v-model="query"
          aria-label="Search journal"
          class="form-input"
          type="search"
          placeholder="Search routines and notes"
        />
        <select v-model="routine" class="form-select" aria-label="Filter by routine">
          <option value="">All routines</option>
          <option v-for="name in routineNames" :key="name" :value="name">{{ name }}</option>
        </select>
      </div>
      <details class="journal-totals">
        <summary>All-time totals</summary>
        <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
          <div class="stat-card">
            <div class="text-2xl font-semibold tabular-nums text-primary sm:text-3xl">{{ stats.totalSessions }}</div>
            <div class="text-sm text-muted mt-1">Completed Sessions</div>
          </div>
          <div class="stat-card">
            <div class="text-2xl font-semibold tabular-nums text-primary sm:text-3xl">{{ stats.totalSets }}</div>
            <div class="text-sm text-muted mt-1">Total Sets</div>
          </div>
          <div class="stat-card">
            <div class="text-2xl font-semibold tabular-nums text-primary sm:text-3xl">
              {{ formatDuration(stats.avgHoldTime) }}
            </div>
            <div class="text-sm text-muted mt-1">Avg Hold Time</div>
          </div>
          <div class="stat-card">
            <div class="text-2xl font-semibold tabular-nums text-sage sm:text-3xl">
              {{ formatDuration(stats.maxHoldTime) }}
            </div>
            <div class="text-sm text-muted mt-1">Best Hold Time</div>
          </div>
        </div>
      </details>
      <!-- Session List -->
      <div
        v-if="sessions.length === 0"
        class="text-center py-12 px-4 bg-surface-inset border border-line-subtle rounded-xl"
      >
        <div class="w-16 h-16 mx-auto mb-4 rounded-full bg-surface-raised text-sage flex items-center justify-center">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"
            />
          </svg>
        </div>
        <p class="text-muted">No sessions recorded yet.</p>
        <p class="text-muted text-sm mt-1">Start your first breathing practice!</p>
      </div>

      <div v-else-if="!filtered.length" class="text-center py-4">
        <p role="status">No matching sessions.</p>
        <button
          class="btn-ghost mt-2"
          @click="
            query = '';
            routine = '';
          "
        >
          Clear filters
        </button>
      </div>
      <div v-else ref="sessionListRef" class="space-y-4">
        <div
          v-for="session in visibleSessions"
          :key="session.id"
          data-testid="session-card"
          tabindex="-1"
          class="journal-entry"
        >
          <div class="journal-row">
            <div
              class="journal-art"
              :class="{ dusk: new Date(session.startedAt).getHours() >= 17 }"
              aria-hidden="true"
            ></div>
            <div>
              <div class="font-semibold text-primary wrap-anywhere">
                {{ session.configSnapshot.name }}
              </div>
              <div class="text-sm text-muted mt-1">
                {{ formatSessionDate(session.startedAt) }}
              </div>
              <SessionStatusBadge :status="session.status" />
            </div>
            <div class="flex items-center gap-3">
              <button
                class="journal-repeat"
                :aria-label="'Repeat ' + session.configSnapshot.name"
                title="Repeat rhythm"
                @click="emit('repeat', session.configSnapshot)"
              >
                <FlowIcon name="repeat-2" />
              </button>
              <button
                @click="deleteSession(session.id!)"
                class="w-11 h-11 shrink-0 rounded-full text-muted hover:bg-terracotta/16 hover:text-danger transition-colors flex items-center justify-center"
                title="Delete session"
                aria-label="Delete session"
              >
                <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                  <path
                    fill-rule="evenodd"
                    d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z"
                    clip-rule="evenodd"
                  />
                </svg>
              </button>
            </div>
          </div>

          <div class="journal-pattern">
            <span>{{ formatSessionPattern(session.configSnapshot) }}</span>
            <span
              >{{ session.configSnapshot.repetitions }}
              {{ session.configSnapshot.repetitions === 1 ? 'rep' : 'reps' }}</span
            >
            <span>{{ session.completedSets }} {{ session.completedSets === 1 ? 'set' : 'sets' }}</span>
          </div>

          <div v-if="getSessionHolds(session).length > 0" class="mt-4">
            <div class="text-xs text-muted uppercase tracking-wider mb-2">Extended Holds</div>
            <div class="flex flex-wrap gap-2">
              <span
                v-for="(hold, index) in getSessionHolds(session)"
                :key="index"
                data-testid="session-hold"
                class="px-3 py-1.5 bg-clay/12 text-sand rounded-lg text-sm border border-clay/25"
              >
                {{ hold.type === 'INHALE' ? 'Inhale' : 'Exhale' }} {{ formatDuration(hold.actualDuration) }}
              </span>
            </div>
          </div>

          <!-- Check-In -->
          <div v-if="session.checkIn" data-testid="session-checkin" class="mt-4 p-3 bg-surface-inset rounded-lg">
            <div class="text-xs text-muted uppercase tracking-wider mb-2">Check-In</div>
            <div class="flex flex-wrap gap-2">
              <span
                v-if="session.checkIn.before"
                class="px-3 py-1.5 bg-surface-raised text-secondary rounded-lg text-sm border border-line-subtle"
              >
                Before: {{ feelingLabel(session.checkIn.before) }}
              </span>
              <span
                v-if="session.checkIn.after"
                class="px-3 py-1.5 bg-surface-raised text-secondary rounded-lg text-sm border border-line-subtle"
              >
                After: {{ feelingLabel(session.checkIn.after) }}
              </span>
            </div>
            <p v-if="session.checkIn.comment" class="text-secondary text-sm italic wrap-anywhere mt-2">
              "{{ session.checkIn.comment }}"
            </p>
          </div>

          <!-- Notes -->
          <div v-if="session.notes" class="mt-4 p-3 bg-surface-inset rounded-lg">
            <div class="text-xs text-muted uppercase tracking-wider mb-1">Notes</div>
            <p class="text-secondary text-sm italic wrap-anywhere">"{{ session.notes }}"</p>
          </div>
          <button v-if="session.id" class="btn-ghost mt-1" @click="editNote(session)">
            {{ session.notes ? 'Edit notes' : 'Add notes' }}
          </button>
        </div>
      </div>
      <Teleport to="body">
        <div
          v-if="editing"
          ref="noteDialog"
          class="flow-overlay z-[100]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="journal-note-title"
        >
          <form class="flow-confirm flow-paper" @submit.prevent="saveNote">
            <h2 id="journal-note-title">Session notes</h2>
            <p class="text-muted mt-2">
              {{ editing.configSnapshot.name }} · {{ formatSessionDate(editing.startedAt) }}
            </p>
            <label for="journal-note" class="sr-only">Notes</label>
            <textarea
              id="journal-note"
              v-model="draft"
              class="form-input mt-4"
              rows="5"
              :maxlength="MAX_SESSION_NOTES_LENGTH"
            ></textarea>
            <p v-if="noteError" role="alert" class="text-danger">{{ noteError }}</p>
            <div class="flow-actions">
              <button type="button" class="btn-secondary" @click="cancelEdit">Cancel</button>
              <button class="btn-primary" type="submit">Save notes</button>
            </div>
          </form>
        </div>
      </Teleport>

      <div v-if="hiddenCount > 0" class="mt-5 flex flex-col items-center gap-2">
        <p class="text-sm text-muted">Showing {{ visibleSessions.length }} of {{ filtered.length }}</p>
        <button data-testid="show-more-sessions" class="btn-secondary" @click="showMoreSessions">
          Show {{ Math.min(SESSIONS_PER_PAGE, hiddenCount) }} more
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useModalIsolation } from '../composables/useModalIsolation';
import { formatSessionDate, formatSessionPattern } from '../utils/practiceSummary';
import FlowIcon from './FlowIcon.vue';
import SessionStatusBadge from './SessionStatusBadge.vue';
import { useStorage } from '../composables';
import {
  MAX_SESSION_NOTES_LENGTH,
  formatDuration,
  type FeelingScore,
  type Session,
  type BreathingConfig,
  type ExtendedHoldRecord,
} from '@breath-in-flow/shared';

const FEELING_LABELS: Record<FeelingScore, string> = {
  1: 'Very uncomfortable',
  2: 'Uncomfortable',
  3: 'Neutral',
  4: 'Comfortable',
  5: 'Very comfortable',
};

function feelingLabel(score: FeelingScore): string {
  return FEELING_LABELS[score];
}

const emit = defineEmits<{ repeat: [config: BreathingConfig]; analytics: [] }>();
const storage = useStorage();

const sessions = computed(() => storage.getAllSessions());
const week = computed(() => {
  const today = new Date();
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
const stats = computed(() => storage.stats.value);

// Every card adds dozens of elements, so a long history is slow to open in full.
const SESSIONS_PER_PAGE = 50;
const visibleCount = ref(SESSIONS_PER_PAGE);
const sessionListRef = ref<HTMLElement | null>(null);
const query = ref('');
const routine = ref('');
const routineNames = computed(() => [...new Set(sessions.value.map((s) => s.configSnapshot.name))].sort());
const filtered = computed(() => {
  const text = query.value.trim().toLocaleLowerCase();
  if (!text && !routine.value) return sessions.value;
  return sessions.value.filter(
    (s) =>
      (!routine.value || routine.value === s.configSnapshot.name) &&
      (!text || [s.configSnapshot.name, s.notes, s.checkIn?.comment].some((v) => v?.toLocaleLowerCase().includes(text)))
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

const editing = ref<Session | null>(null);
const noteDialog = ref<HTMLElement | null>(null);
const draft = ref('');
const noteError = ref('');
function editNote(session: Session) {
  editing.value = session;
  draft.value = session.notes ?? '';
  noteError.value = '';
}
function cancelEdit() {
  editing.value = null;
  draft.value = '';
}
useModalIsolation(
  noteDialog,
  computed(() => !!editing.value),
  { onEscape: cancelEdit }
);
function saveNote() {
  const original = editing.value;
  const current = sessions.value.find((s) => s.id === original?.id);
  if (!original?.id || !current || current.notes !== original.notes) {
    noteError.value = 'This session changed. Copy your notes and reopen the session.';
    return;
  }
  try {
    if (!storage.updateSession(original.id, { notes: draft.value.trim() || undefined })) {
      noteError.value = 'Session no longer available.';
      return;
    }
    cancelEdit();
  } catch {
    noteError.value = 'Your notes could not be saved. Please try again.';
  }
}

async function showMoreSessions() {
  const firstNew = visibleSessions.value.length;
  visibleCount.value += SESSIONS_PER_PAGE;
  await focusSession(firstNew);
}

// Both buttons that change the list move or disappear with it, which would drop focus.
async function focusSession(index: number) {
  await nextTick();
  (sessionListRef.value?.children[index] as HTMLElement | undefined)?.focus({ preventScroll: true });
}

// Delete confirmation modal state
const showDeleteModal = ref(false);
const sessionToDelete = ref<string | null>(null);
const showDeleteAllModal = ref(false);
const deleteError = ref('');
const deleteDialogRef = ref<HTMLElement | null>(null);
const deleteAllDialogRef = ref<HTMLElement | null>(null);

useModalIsolation(deleteDialogRef, showDeleteModal, { onEscape: cancelDelete });
useModalIsolation(deleteAllDialogRef, showDeleteAllModal, { onEscape: cancelDeleteAll });

function getSessionHolds(session: Session): ExtendedHoldRecord[] {
  return session.sets.flatMap((set) => set.extendedHolds);
}

function deleteSession(id: string) {
  deleteError.value = '';
  sessionToDelete.value = id;
  showDeleteModal.value = true;
}

function cancelDelete() {
  showDeleteModal.value = false;
  sessionToDelete.value = null;
}

async function confirmDelete() {
  const index = visibleSessions.value.findIndex((session) => session.id === sessionToDelete.value);
  try {
    if (sessionToDelete.value) storage.deleteSession(sessionToDelete.value);
  } catch {
    deleteError.value = 'This session could not be deleted. Please try again.';
    return;
  }
  cancelDelete();
  await focusSession(Math.min(index, visibleSessions.value.length - 1));
}

function deleteAllSessions() {
  deleteError.value = '';
  showDeleteAllModal.value = true;
}

function cancelDeleteAll() {
  showDeleteAllModal.value = false;
}

function confirmDeleteAll() {
  try {
    storage.deleteAllSessions();
  } catch {
    deleteError.value = 'Your sessions could not be cleared. Please try again.';
    return;
  }
  cancelDeleteAll();
}

function formatSessionForDelete(sessionId: string): string {
  const session = sessions.value.find((s) => s.id === sessionId);
  if (!session || !session.configSnapshot) return 'Unknown session';

  return `${formatSessionDate(session.startedAt)} • ${formatSessionPattern(session.configSnapshot)}`;
}
</script>

<style scoped>
@reference "../style.css";
/* Modal transitions */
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
