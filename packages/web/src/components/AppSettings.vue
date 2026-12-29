<template>
  <div class="dialog-scroll p-4 sm:p-6">
    <div data-testid="app-settings" class="app-settings">
      <section aria-labelledby="backup-title">
        <h3 id="backup-title" class="section-title">Backup</h3>
        <p class="settings-note">
          Your Journal, routines, and pulse readings are only on this device. Keep a copy somewhere safe, or restore one
          here.
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="export-backup"
            class="btn-primary"
            :disabled="backupBusy || confirmOpen || eraseOpen"
            @click="startExport"
          >
            Export backup
          </button>
          <label class="btn-secondary file-button min-h-11 cursor-pointer">
            Restore backup
            <input
              data-testid="import-backup-input"
              type="file"
              accept="application/json,.json"
              class="sr-only"
              :disabled="backupBusy || confirmOpen || eraseOpen"
              @change="handleFileChange"
            />
          </label>
        </div>
        <p
          v-if="exportStatus"
          data-testid="export-status"
          :role="exportStatus.ok ? 'status' : 'alert'"
          class="mt-2 text-sm"
          :class="exportStatus.ok ? 'text-sage' : 'text-danger'"
        >
          {{ exportStatus.text }}
        </p>
        <p
          v-if="restoreStatus"
          data-testid="restore-status"
          :role="restoreStatus.ok ? 'status' : 'alert'"
          class="mt-2 text-sm"
          :class="restoreStatus.ok ? 'text-sage' : 'text-danger'"
        >
          {{ restoreStatus.text }}
        </p>
        <p v-if="lastExport" class="mt-3 text-sm text-muted">Last export on this device · {{ lastExport }}</p>
        <SwitchRow
          class="mt-1"
          hint="Shows in Practice after a week without an export."
          :model-value="reminderEnabled"
          @update:model-value="setReminder"
        >
          Weekly backup reminder
        </SwitchRow>
        <p v-if="reminderError" class="text-sm text-danger" role="alert">
          Could not save the backup reminder on this device.
        </p>
      </section>

      <section aria-labelledby="goal-title">
        <h3 id="goal-title" class="section-title">Your goal</h3>
        <p class="settings-note">Practice recommends a routine to match.</p>
        <select
          data-testid="goal-select"
          class="form-select"
          aria-labelledby="goal-title"
          :value="selectedGoal ?? ''"
          @change="chooseGoal"
        >
          <option v-if="!selectedGoal" value="" disabled>Choose a goal</option>
          <option v-for="{ goal, label } in goals" :key="goal" :value="goal">{{ label }}</option>
        </select>
        <p v-if="goalError" data-testid="goal-error" role="alert" class="mt-2 text-sm text-danger">{{ goalError }}</p>
      </section>

      <ReminderSettings :disabled="erasing" />

      <section v-if="selfDistributed" aria-labelledby="updates-title">
        <h3 id="updates-title" class="section-title">App updates</h3>
        <SwitchRow
          hint="Breath in Flow checks GitHub once a day. Your journal and pulse data stay on this device."
          :model-value="enabled"
          @update:model-value="setEnabled"
        >
          Check for updates automatically
        </SwitchRow>
        <div class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" class="btn-secondary" :disabled="checking" @click="check()">
            {{ checking ? 'Checking…' : 'Check now' }}
          </button>
          <a class="settings-link" :href="downloadsUrl" target="_blank" rel="noopener noreferrer">GitHub downloads</a>
        </div>
        <p
          v-if="!checking && (updateError || latest)"
          role="status"
          class="mt-2 text-sm"
          :class="updateError ? 'text-danger' : 'text-sage'"
        >
          {{ updateError || (available ? 'Version ' + latest + ' is available.' : 'You’re up to date.') }}
        </p>
      </section>

      <section aria-labelledby="privacy-title">
        <h3 id="privacy-title" class="section-title">Privacy and wellness</h3>
        <p class="settings-note">
          Breath in Flow has no accounts, cloud sync, tracking, or ads. Your data stays on this device.
        </p>
        <p class="settings-note !mb-0">
          Breath in Flow is for general wellness and relaxation. It is not a medical device and is not intended to
          diagnose, treat, cure, or prevent any condition. Never practice extended breath holds in water, while driving,
          or if you feel dizzy or lightheaded.
        </p>
        <a
          class="settings-link"
          :href="privacyPolicyUrl"
          target="_blank"
          rel="noopener noreferrer"
          @click="openPrivacyPolicy"
        >
          Read the privacy policy
        </a>
      </section>

      <section aria-labelledby="feedback-title">
        <h3 id="feedback-title" class="section-title">Feedback</h3>
        <p class="settings-note">Messages include only your app and device details, never your practice data.</p>
        <button
          type="button"
          data-testid="send-feedback"
          class="btn-secondary"
          :disabled="sendingFeedback"
          @click="handleFeedback"
        >
          Send feedback
        </button>
        <p v-if="feedbackStatus" data-testid="feedback-status" role="status" class="mt-2 text-sm text-secondary">
          {{ feedbackStatus }}
        </p>
        <button v-if="emailDraft" type="button" class="settings-link mt-2" @click="copyFeedback">
          Copy feedback details
        </button>
      </section>

      <section aria-labelledby="erase-title">
        <h3 id="erase-title" class="section-title">Erase your data</h3>
        <p class="settings-note">
          Removes every session, routine, pulse reading, and setting from this device for good.
        </p>
        <button
          type="button"
          data-testid="erase-all-data"
          class="btn-danger"
          :disabled="backupBusy || confirmOpen"
          @click="openErase"
        >
          Erase all local data
        </button>
        <p
          v-if="eraseStatus"
          data-testid="erase-status"
          :role="eraseStatus.ok ? 'status' : 'alert'"
          class="mt-2 text-sm"
          :class="eraseStatus.ok ? 'text-sage' : 'text-danger'"
        >
          {{ eraseStatus.text }}
        </p>
      </section>
    </div>
    <p class="mt-6 text-center text-sm text-muted">{{ AppConfig.appName }} · {{ AppConfig.version }}</p>
  </div>

  <div
    v-if="eraseOpen"
    ref="eraseDialogRef"
    data-testid="erase-confirm-dialog"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="erase-confirm-title"
    aria-describedby="erase-confirm-description"
    tabindex="-1"
    class="flow-overlay z-[110]"
  >
    <div class="flow-confirm flow-paper">
      <FlowIcon name="trash" class="confirm-icon text-danger" />
      <h2 id="erase-confirm-title">Erase all local data?</h2>
      <p id="erase-confirm-description" class="mt-2 text-muted">
        This permanently removes all sessions, routines, pulse readings, assessments, and saved preferences on this
        device. You can keep a copy by exporting a backup before you erase.
      </p>
      <div class="flow-actions">
        <button
          ref="cancelEraseRef"
          type="button"
          data-testid="cancel-erase"
          class="btn-secondary"
          :disabled="erasing"
          @click="cancelErase"
        >
          Cancel
        </button>
        <button type="button" data-testid="confirm-erase" class="btn-danger" :disabled="erasing" @click="confirmErase">
          {{ erasing ? 'Erasing…' : 'Erase data' }}
        </button>
      </div>
    </div>
  </div>

  <div
    v-if="pendingRestore"
    ref="confirmDialogRef"
    data-testid="restore-confirm-dialog"
    role="dialog"
    aria-modal="true"
    aria-labelledby="restore-confirm-title"
    tabindex="-1"
    class="flow-overlay z-[110]"
  >
    <div class="flow-confirm flow-paper">
      <FlowIcon name="rotate-ccw" class="confirm-icon text-sage" />
      <h2 id="restore-confirm-title" ref="confirmTitleRef" tabindex="-1">Restore this backup?</h2>
      <p class="mt-2 text-muted">This replaces all data currently on this device. This cannot be undone.</p>

      <div data-testid="backup-preview" class="mt-4 rounded-xl bg-surface-inset p-3 text-sm text-secondary">
        <p>Exported {{ formattedExportedAt }}</p>
        <ul class="mt-2 space-y-1">
          <li v-for="line in backupContents" :key="line">{{ line }}</li>
        </ul>
      </div>

      <div class="flow-actions">
        <button
          type="button"
          data-testid="cancel-restore"
          class="btn-secondary"
          :disabled="restoring"
          @click="cancelRestore"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="confirm-restore"
          class="btn-primary"
          :disabled="restoring"
          @click="confirmRestore"
        >
          {{ restoring ? 'Restoring…' : 'Restore' }}
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import ReminderSettings from './ReminderSettings.vue';
import SwitchRow from './SwitchRow.vue';
import { useBackupExport } from '@/composables/useBackupExport';
import { useBackupReminder, clearBackupReminder } from '@/composables/useBackupReminder';
import { withDataReplacement } from '@/services/dataReplacement';
import { cancelReminders } from '@/services/reminders';
import FlowIcon from './FlowIcon.vue';
import { computed, ref, shallowRef } from 'vue';
import { Capacitor } from '@capacitor/core';
import { AppConfig, type UserGoal } from '@breath-in-flow/shared';
import { clearUpdateSettings, downloadsUrl, selfDistributed, useReleaseUpdates } from '@/composables/useReleaseUpdates';
import { usePreferences } from '@/composables/usePreferences';
import { useHrvStorage } from '@/composables/useHrvStorage';
import { useStorage } from '@/composables/useStorage';
import { useModalIsolation } from '@/composables/useModalIsolation';
import { restoreLightSystemBars } from '@/composables/useSurfaceTone';
import { createDefaultBackupService } from '@/services/appBackupService';
import { BackupRestoreError, type ParsedBackup } from '@/services/backupService';
import { clearCachedBackups, sendSupportMessage } from '@/services/supportService';
import { goals } from '@/constants/goals';

const { selectedGoal, setGoal, replacePreferences } = usePreferences();
const { enabled, setEnabled, checking, check, error: updateError, available, latest } = useReleaseUpdates();
const privacyPolicyUrl = `${import.meta.env.BASE_URL}privacy.html`;

async function openPrivacyPolicy(event: MouseEvent) {
  // The bundled WebViews cannot open their local asset URLs in an external tab.
  if (!Capacitor.isNativePlatform() && window.location.protocol !== 'file:') return;
  event.preventDefault();
  if (Capacitor.isNativePlatform()) await restoreLightSystemBars();
  window.location.assign(privacyPolicyUrl);
}

const { reminderEnabled, reminderError, setReminder, lastExport } = useBackupReminder();
const { exporting, exportStatus, exportBackup } = useBackupExport();
const backupService = createDefaultBackupService();

const goalError = ref('');

function chooseGoal(event: Event) {
  const select = event.target as HTMLSelectElement;
  const isSaved = setGoal(select.value as UserGoal);
  goalError.value = isSaved ? '' : 'Your goal could not be saved. Please try again.';
  // The browser already shows the new choice. Go back to the goal that was kept, so choosing again retries.
  if (!isSaved) select.value = selectedGoal.value ?? '';
}

// Shallow, because a backup can hold thousands of readings.
const pendingRestore = shallowRef<ParsedBackup | null>(null);
const readingBackup = ref(false);
const restoring = ref(false);
const restoreStatus = ref<{ ok: boolean; text: string } | null>(null);

const confirmDialogRef = ref<HTMLElement | null>(null);
const confirmTitleRef = ref<HTMLElement | null>(null);
const confirmOpen = computed(() => pendingRestore.value !== null);
useModalIsolation(confirmDialogRef, confirmOpen, {
  initialFocus: () => confirmTitleRef.value,
  canEscape: () => !restoring.value,
  onEscape: () => cancelRestore(),
});

const backupContents = computed(() => {
  const data = pendingRestore.value?.data;
  const counts = [
    ['session', data?.sessions.length ?? 0],
    ['pulse reading', data?.measurements.length ?? 0],
    ['routine', data?.configs.length ?? 0],
    ['assessment', data?.assessments.length ?? 0],
  ] as const;
  return counts.map(([name, count]) => `${count} ${name}${count === 1 ? '' : 's'}`);
});

const formattedExportedAt = computed(() => {
  const raw = pendingRestore.value?.exportedAt;
  if (!raw) return 'unknown date';
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleString();
});

function restoreErrorMessage(error: unknown): string {
  if (error instanceof BackupRestoreError) {
    if (error.stage === 'rollback') {
      return 'Restore failed and your data may now be inconsistent. Please restore again or reinstall.';
    }
    if (error.stage === 'validate') return error.message;
    return 'Restore failed, but your original data was kept.';
  }
  return 'This file could not be restored.';
}

// Each message is about the last thing you did, so starting something new clears the other one.
function startExport() {
  if (backupBusy.value || confirmOpen.value || eraseOpen.value) return;
  restoreStatus.value = null;
  void exportBackup();
}

async function handleFileChange(event: Event) {
  if (backupBusy.value || confirmOpen.value || eraseOpen.value) return;
  exportStatus.value = null;
  restoreStatus.value = null;
  pendingRestore.value = null;
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0] ?? null;
  // Clear the input immediately so selecting the same file again still fires 'change'.
  input.value = '';
  if (!file) return;

  readingBackup.value = true;
  try {
    pendingRestore.value = await backupService.parseBackupFile(file);
  } catch (error) {
    restoreStatus.value = { ok: false, text: restoreErrorMessage(error) };
  } finally {
    readingBackup.value = false;
  }
}

async function confirmRestore() {
  const parsed = pendingRestore.value;
  if (!parsed || backupBusy.value) return;
  restoring.value = true;
  restoreStatus.value = null;
  try {
    await backupService.restoreBackup(parsed);
    pendingRestore.value = null;
    restoreStatus.value = { ok: true, text: 'Your backup has been restored.' };
  } catch (error) {
    pendingRestore.value = null;
    restoreStatus.value = { ok: false, text: restoreErrorMessage(error) };
  } finally {
    restoring.value = false;
  }
}

function cancelRestore() {
  pendingRestore.value = null;
}

const eraseOpen = ref(false);
const erasing = ref(false);
const backupBusy = computed(() => exporting.value || readingBackup.value || restoring.value || erasing.value);
const eraseStatus = ref<{ ok: boolean; text: string } | null>(null);
const eraseDialogRef = ref<HTMLElement | null>(null);
const cancelEraseRef = ref<HTMLButtonElement | null>(null);
useModalIsolation(eraseDialogRef, eraseOpen, {
  initialFocus: () => cancelEraseRef.value,
  canEscape: () => !erasing.value,
  onEscape: cancelErase,
});

function openErase() {
  eraseStatus.value = null;
  eraseOpen.value = true;
}

function cancelErase() {
  eraseOpen.value = false;
}

async function confirmErase() {
  if (backupBusy.value) return;
  erasing.value = true;
  const storage = useStorage();
  const clearPractice = () => storage.clearPracticeData({ bumpResetVersion: false });
  const steps: Array<() => unknown> = [
    () => cancelReminders(),
    () => clearBackupReminder(),
    () => clearCachedBackups(),
    () => useHrvStorage().clearHrvData(),
    clearPractice,
    () => clearUpdateSettings(),
    () => replacePreferences(null),
  ];
  try {
    // A slow or failed notification request must not delay clearing the journal.
    const results = await withDataReplacement(
      () => Promise.allSettled(steps.map(async (step) => step())),
      clearPractice
    );
    eraseStatus.value = results.some((result) => result.status === 'rejected')
      ? { ok: false, text: 'Some local data could not be erased. Please try again.' }
      : { ok: true, text: 'All local data was erased.' };
  } catch {
    eraseStatus.value = { ok: false, text: 'Some local data could not be erased. Please try again.' };
  } finally {
    // Remount active tabs only after IndexedDB and localStorage erasures have settled.
    storage.practiceResetVersion.value += 1;
    erasing.value = false;
    eraseOpen.value = false;
  }
}

const sendingFeedback = ref(false);
const feedbackStatus = ref<string | null>(null);

const emailDraft = ref('');

async function copyFeedback() {
  try {
    await navigator.clipboard.writeText(emailDraft.value);
    feedbackStatus.value = FEEDBACK_LABELS.clipboard;
    emailDraft.value = '';
  } catch {
    feedbackStatus.value = 'Could not copy the details. Check your clipboard permissions and try again.';
  }
}

const FEEDBACK_LABELS: Record<string, string> = {
  share: 'Opened the share sheet.',
  email: 'If your email app didn’t open, copy the details below and email hello@breathinflow.app.',
  clipboard: 'Copied the details to your clipboard. Paste them into a message.',
};

async function handleFeedback() {
  sendingFeedback.value = true;
  feedbackStatus.value = null;
  emailDraft.value = '';
  try {
    const { method, message } = await sendSupportMessage();
    if (method === 'email') emailDraft.value = message;
    if (method === 'cancel') return;
    feedbackStatus.value = FEEDBACK_LABELS[method] ?? 'Feedback ready to send.';
  } catch {
    feedbackStatus.value = 'Could not open a way to send feedback. Please try again.';
  } finally {
    sendingFeedback.value = false;
  }
}
</script>
