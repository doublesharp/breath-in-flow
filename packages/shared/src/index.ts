// Configuration
export { AppConfig } from './config.js';

// Schemas and types
export {
  MAX_PRESET_NAME_LENGTH,
  MAX_SESSION_NOTES_LENGTH,
  MAX_CHECK_IN_COMMENT_LENGTH,
  MAX_TRIAL_NOTES_LENGTH,
  SoundThemeSchema,
  BreathingPhaseSchema,
  ExtendedHoldTypeSchema,
  ExtendedHoldModeSchema,
  BreathingConfigSchema,
  CreateBreathingConfigSchema,
  ExtendedHoldRecordSchema,
  SessionSetSchema,
  SessionStatusSchema,
  UserGoalSchema,
  UserPreferencesSchema,
  FeelingScoreSchema,
  SessionCheckInSchema,
  SessionSchema,
  CreateSessionSchema,
  TimerStateSchema,
  DEFAULT_BREATHING_CONFIG,
  INITIAL_TIMER_STATE,
  PHASE_INFO,
  getPhaseInfo,
  ASSESSMENT_TRIALS,
  AssessmentSymptomSchema,
  HrAmplitudeSchema,
  WaveformSmoothnessSchema,
  AssessmentTrialSchema,
  AssessmentConfigSchema,
  AssessmentResultSchema,
} from './schemas.js';

export type {
  SoundTheme,
  BreathingPhase,
  ExtendedHoldType,
  ExtendedHoldMode,
  BreathingConfig,
  CreateBreathingConfig,
  ExtendedHoldRecord,
  SessionSet,
  SessionStatus,
  UserGoal,
  UserPreferences,
  FeelingScore,
  SessionCheckIn,
  Session,
  CreateSession,
  TimerState,
  PhaseInfo,
  AssessmentSymptom,
  HrAmplitude,
  WaveformSmoothness,
  AssessmentTrial,
  AssessmentConfig,
  AssessmentResult,
} from './schemas.js';

// Timer
export {
  BreathingTimer,
  formatTime,
  formatDuration,
  calculateTotalCycleTime,
  calculateHoldLeadInTime,
  calculateSetTime,
  calculateSessionTime,
} from './timer.js';

export type { BreathingTimerCallbacks } from './timer.js';

// Family testing data contracts
export {
  BACKUP_FORMAT_VERSION,
  MAX_BACKUP_BYTES,
  BackupEnvelopeShapeSchema,
} from './familyTesting.js';

export type { BackupEnvelopeShape } from './familyTesting.js';

// DSP utilities
export * from './dsp/index.js';

// HRV Analysis Engine
export * from './hrv/index.js';
