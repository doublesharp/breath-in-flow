// Changing a persisted key without migration orphans existing data.
export const PREFERENCES_STORAGE_KEY = 'breath-in-flow-preferences-v1';
export const CONFIGS_STORAGE_KEY = 'breath-in-flow-configs';
export const SESSIONS_STORAGE_KEY = 'breath-in-flow-sessions';
export const SOUND_THEME_STORAGE_KEY = 'breath-in-flow-sound-theme';
export const LAST_CONFIG_STORAGE_KEY = 'herb_breathing_last_config';
export const SKIP_CHECK_INS_STORAGE_KEY = 'breath-in-flow-skip-check-ins';
export const LAB_CTA_DISMISSED_STORAGE_KEY = 'lab-cta-dismissed';
export const LAB_ASSESSMENT_CARD_DISMISSED_STORAGE_KEY = 'lab-assessment-card-dismissed';
export const UPDATE_SETTINGS_KEY = 'breath-in-flow-updates';
export const UPDATE_CACHE_KEY = 'breath-in-flow-update-cache';
export const BACKUP_REMINDER_KEY = 'breath-in-flow-backup-reminder';
// Opaque generation token. A window with an older token must reload before saving.
export const RESTART_SIGNAL_KEY = 'breath-in-flow-restart';
