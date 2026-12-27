<template>
  <Teleport to="body">
    <div
      v-if="session"
      ref="dialogRef"
      data-testid="session-details"
      role="dialog"
      aria-modal="true"
      aria-labelledby="session-details-title"
      class="flow-overlay z-[100]"
      @click.self="close"
    >
      <div class="flow-paper session-details animate-scale-in">
        <div class="session-details-body">
          <div class="feeling-art" :class="{ dusk: isEvening(session.startedAt) }" aria-hidden="true"></div>
          <h2 id="session-details-title" ref="titleRef" class="flow-heading wrap-anywhere" tabindex="-1">
            {{ session.configSnapshot.name }}
          </h2>
          <p class="mt-1 text-muted">{{ sessionMoment(session) }}</p>

          <SessionTotals v-if="session.sets.length" :sets="session.sets" :config="session.configSnapshot" />
          <dl class="metric-rows">
            <div v-for="{ label, value, icon } in details" :key="label">
              <dt>{{ label }}</dt>
              <dd><FlowIcon v-if="icon" :name="icon" /> {{ value }}</dd>
            </div>
          </dl>
          <!-- Check-ins could hold a comment of their own until version 0.2.1. -->
          <template v-if="session.checkIn?.comment">
            <p class="form-label">Check-in note</p>
            <blockquote>“{{ session.checkIn.comment }}”</blockquote>
          </template>

          <label for="journal-note" class="form-label">Notes</label>
          <textarea
            id="journal-note"
            v-model="draft"
            :readonly="saving"
            class="form-input resize-none"
            rows="3"
            :maxlength="MAX_SESSION_NOTES_LENGTH"
            placeholder="Anything to remember?"
          ></textarea>
          <button
            type="button"
            class="btn-ghost discard-action under-notes"
            :class="{ invisible: confirmingDelete }"
            :disabled="saving"
            @click="askToDelete"
          >
            Delete session
          </button>
        </div>

        <div class="task-actions">
          <template v-if="confirmingDelete">
            <p id="delete-session-question">Delete this session and its notes? This can’t be undone.</p>
            <p v-if="deleteError" role="alert" class="!text-danger">{{ deleteError }}</p>
            <button ref="keepRef" type="button" class="btn-secondary" @click="keepSession">Keep</button>
            <button type="button" class="btn-danger" aria-describedby="delete-session-question" @click="deleteSession">
              Delete
            </button>
          </template>
          <template v-else-if="noteError">
            <p role="alert" class="!text-danger">{{ noteError }}</p>
            <button type="button" class="btn-secondary" @click="emit('close')">Close without saving</button>
            <button type="button" class="btn-primary" @click="close">Try again</button>
          </template>
          <template v-else>
            <button type="button" class="btn-secondary" @click="repeat">Practice again</button>
            <button type="button" class="btn-primary" @click="close">Done</button>
          </template>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { MAX_SESSION_NOTES_LENGTH, formatDuration, type BreathingConfig, type Session } from '@breath-in-flow/shared';
import FlowIcon from './FlowIcon.vue';
import SessionTotals from './SessionTotals.vue';
import { useStorage } from '../composables';
import { useModalIsolation } from '../composables/useModalIsolation';
import { feelings } from '../utils/feelings';
import { formatSessionPattern, isEvening, sessionMoment } from '../utils/practiceSummary';

const props = defineProps<{ session: Session | null }>();
const emit = defineEmits<{ close: []; deleted: []; repeat: [config: BreathingConfig] }>();
const storage = useStorage();

const details = computed(() => {
  if (!props.session) return [];
  const { configSnapshot, sets, checkIn } = props.session;
  const rows: Array<{ label: string; value: string; icon?: string }> = [
    { label: 'Rhythm', value: formatSessionPattern(configSnapshot) },
  ];
  for (const [type, name] of [
    ['INHALE', 'Inhale hold'],
    ['EXHALE', 'Exhale hold'],
  ]) {
    const holds = sets.flatMap((set) => set.extendedHolds.filter((hold) => hold.type === type));
    if (!holds.length) continue;
    rows.push({
      label: holds.length === 1 ? name : `${name}s`,
      value: holds.map((hold) => formatDuration(hold.actualDuration)).join(' · '),
    });
  }
  for (const moment of ['before', 'after'] as const) {
    const feeling = checkIn?.[moment] && feelings[checkIn[moment]];
    if (feeling) rows.push({ label: `Felt ${moment}`, value: feeling.label, icon: feeling.icon });
  }
  return rows;
});

const dialogRef = ref<HTMLElement | null>(null);
const titleRef = ref<HTMLElement | null>(null);
const keepRef = ref<HTMLButtonElement | null>(null);
useModalIsolation(
  dialogRef,
  computed(() => props.session !== null),
  { initialFocus: () => titleRef.value, onEscape: () => (confirmingDelete.value ? keepSession() : close()) }
);

const saving = ref(false);
const draft = ref('');
const noteError = ref('');
const confirmingDelete = ref(false);
const deleteError = ref('');
let openedNotes = '';
watch(
  () => props.session?.id,
  () => {
    openedNotes = props.session?.notes ?? '';
    draft.value = openedNotes;
    noteError.value = '';
    confirmingDelete.value = false;
  },
  { immediate: true }
);

// Leaving saves the notes. A failed write keeps the text on screen.
async function leave(done: () => void) {
  if (saving.value) return;
  const id = props.session?.id;
  const notes = draft.value.trim();
  if (!id || notes === openedNotes.trim()) return done();
  saving.value = true;
  try {
    await storage.withJournalWrite(() => {
      const stored = storage.getSession(id);
      if (!stored) {
        noteError.value = 'This session was deleted in another window. Copy your text before you close it.';
      } else if ((stored.notes ?? '') !== openedNotes) {
        noteError.value = 'These notes changed in another window. Copy your text, then open the session again.';
      } else {
        storage.updateSession(id, { notes: notes || undefined });
        done();
      }
    });
  } catch {
    noteError.value = 'Your notes could not be saved. Free some device storage, then try again.';
  } finally {
    saving.value = false;
  }
}

function close() {
  void leave(() => emit('close'));
}

function repeat() {
  const config = props.session?.configSnapshot;
  if (config) void leave(() => emit('repeat', config));
}

async function askToDelete() {
  deleteError.value = '';
  confirmingDelete.value = true;
  await nextTick();
  keepRef.value?.focus();
}

async function keepSession() {
  confirmingDelete.value = false;
  await nextTick();
  titleRef.value?.focus({ preventScroll: true });
}

async function deleteSession() {
  const id = props.session?.id;
  if (!id || saving.value) return;
  saving.value = true;
  try {
    await storage.withJournalWrite(() => {
      storage.deleteSession(id);
      emit('deleted');
    });
  } catch {
    deleteError.value = 'This session could not be deleted. Please try again.';
  } finally {
    saving.value = false;
  }
}
</script>
