import { ref } from 'vue';
import { useBackupReminder } from '@/composables/useBackupReminder';
import { createDefaultBackupService } from '@/services/appBackupService';
import { BackupTooLargeError } from '@/services/backupService';
import { shareBackupFile } from '@/services/supportService';
import { formatLocalDate } from '@/utils/localDate';

// Shared by every Settings dialog, because closing one does not stop an export under way.
// A second export at the same time would write to the same file.
const exporting = ref(false);
const exportStatus = ref<{ ok: boolean; text: string } | null>(null);

export function useBackupExport() {
  const { recordExport } = useBackupReminder();
  if (!exporting.value) exportStatus.value = null;

  async function exportBackup() {
    if (exporting.value) return;
    exporting.value = true;
    exportStatus.value = null;
    try {
      const backup = await createDefaultBackupService().createBackup();
      const filename = `breath-in-flow-backup-${formatLocalDate(new Date())}.json`;
      const { method } = await shareBackupFile(backup, filename);
      // The user dismissing the share sheet is a quiet no-op — no status to show.
      if (method === 'cancel') return;
      recordExport();
      exportStatus.value = {
        ok: true,
        text: method === 'download' ? 'Backup downloaded.' : 'Backup ready to share.',
      };
    } catch (error) {
      exportStatus.value = {
        ok: false,
        text:
          error instanceof BackupTooLargeError
            ? error.message
            : 'Could not export your backup. Please try again.',
      };
    } finally {
      exporting.value = false;
    }
  }

  return { exporting, exportStatus, exportBackup };
}
