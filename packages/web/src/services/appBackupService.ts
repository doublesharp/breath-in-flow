import type { BreathingConfig } from '@breath-in-flow/shared';
import { BreathingConfigSchema } from '@breath-in-flow/shared';
import { usePreferences } from '@/composables/usePreferences';
import { useHrvStorage } from '@/composables/useHrvStorage';
import { withBackupRead, withDataReplacement } from './dataReplacement';
import { recoverInterruptedSessions, useStorage } from '@/composables/useStorage';
import { LAST_CONFIG_STORAGE_KEY } from '@/constants/storageKeys';
import { restoreDateFields } from '@/utils/storedRecordValidation';
import { createBackupService, type BackupRepositories, type BackupService } from './backupService';

function readLastConfig(): BreathingConfig | null {
  const raw = localStorage.getItem(LAST_CONFIG_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = BreathingConfigSchema.safeParse(restoreDateFields(JSON.parse(raw)));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function replaceLastConfig(value: BreathingConfig | null): void {
  if (value === null) {
    localStorage.removeItem(LAST_CONFIG_STORAGE_KEY);
    return;
  }
  localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(value));
}

export function createDefaultBackupService(): BackupService {
  const repositories: BackupRepositories = {
    practice: {
      exportState: () => useStorage().exportPracticeState(),
      replaceState: (value) => useStorage().replacePracticeState(value),
    },
    hrv: {
      exportState: () => useHrvStorage().exportHrvState(),
      replaceState: (value) => useHrvStorage().replaceHrvState(value),
      parseMeasurement: (value) => useHrvStorage().parseMeasurement(value),
    },
    preferences: {
      exportState: () => usePreferences().exportPreferences(),
      replaceState: (value) => usePreferences().replacePreferences(value),
    },
    lastConfig: {
      read: readLastConfig,
      replace: replaceLastConfig,
    },
  };

  const service = createBackupService(repositories);
  return {
    ...service,
    createBackup: () => withBackupRead(service.createBackup),
    async restoreBackup(parsed) {
      try {
        await withDataReplacement(() => service.restoreBackup(parsed));
        recoverInterruptedSessions();
      } finally {
        // The open screen still holds the replaced settings and readings. Reload it
        // so its next save cannot write them back over the restored ones.
        useStorage().practiceResetVersion.value += 1;
      }
    },
  };
}
