// Centralizes the localStorage keys the app already uses so future backup and
// migration work has a single source of truth. Values must match the keys the
// app persists today — changing a value would orphan existing user data.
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
// Set for an instant to reach the other open windows. Nothing stays under it.
export const RESTART_SIGNAL_KEY = 'breath-in-flow-restart';
