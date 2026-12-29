import {
  BreathingConfig,
  BreathingConfigSchema,
  BreathingPhase,
  TimerState,
  INITIAL_TIMER_STATE,
} from './schemas.js';

export interface BreathingTimerCallbacks {
  onPhaseChange?: (phase: BreathingPhase, state: TimerState) => void;
  onTick?: (state: TimerState) => void;
  onRepetitionComplete?: (repetition: number, state: TimerState) => void;
  onSetComplete?: (set: number, state: TimerState) => void;
  onSessionComplete?: (state: TimerState) => void;
  onExtendedHoldStart?: (type: 'INHALE' | 'EXHALE', state: TimerState) => void;
  onExtendedHoldEnd?: (duration: number, type: 'INHALE' | 'EXHALE', state: TimerState) => void;
}

export class BreathingTimer {
  private config: BreathingConfig;
  private state: TimerState;
  private callbacks: BreathingTimerCallbacks;
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private pausedPhase: BreathingPhase | null = null;
  private phaseStartTime = 0;
  private pausedElapsedMs = 0;
  private pendingTransition?: (startedAt: number) => void;

  constructor(config: BreathingConfig, callbacks: BreathingTimerCallbacks = {}) {
    this.config = BreathingConfigSchema.parse(config);
    this.state = { ...INITIAL_TIMER_STATE };
    this.callbacks = callbacks;
  }

  getState(): TimerState {
    return { ...this.state };
  }

  updateConfig(config: BreathingConfig): void {
    this.config = BreathingConfigSchema.parse(config);
  }

  start(): void {
    if (this.state.isRunning) return;

    this.state = {
      ...INITIAL_TIMER_STATE,
      currentRepetition: 1,
      currentSet: 1,
      isRunning: true,
      isPaused: false,
    };

    this.setPhase('INHALE', this.config.inhaleTime);
    this.startInterval();
  }

  pause(): void {
    if (!this.state.isRunning || this.state.isPaused) return;

    const now = performance.now();
    if (this.hasActivePhase()) this.updateTime(now);
    this.pausedElapsedMs = Math.max(0, now - this.phaseStartTime);
    this.pausedPhase = this.state.phase;
    this.state.isPaused = true;
    this.state.phase = 'PAUSED';
    this.stopInterval();
    this.callbacks.onPhaseChange?.('PAUSED', this.state);
  }

  resume(): void {
    if (!this.state.isPaused || !this.pausedPhase) return;

    this.state.isPaused = false;
    this.state.phase = this.pausedPhase;
    this.pausedPhase = null;
    this.phaseStartTime = performance.now() - this.pausedElapsedMs;
    if (this.pendingTransition) {
      const advance = this.pendingTransition;
      this.pendingTransition = undefined;
      advance(performance.now());
      this.startInterval();
      return;
    }
    if (this.hasActivePhase()) this.startInterval();
    this.callbacks.onPhaseChange?.(this.state.phase, this.state);
  }

  stop(): void {
    this.stopInterval();
    this.state = { ...INITIAL_TIMER_STATE };
    this.pausedPhase = null;
    this.pendingTransition = undefined;
    this.phaseStartTime = 0;
    this.pausedElapsedMs = 0;
    this.callbacks.onPhaseChange?.('IDLE', this.state);
  }

  // For tolerance mode - user indicates they can't hold anymore
  endExtendedHold(): void {
    if (this.pendingTransition || !this.isExtendedHoldPhase()) return;
    const now = performance.now();
    this.updateTime(now);
    this.finishExtendedHold(now);
  }

  // Skip to next phase (useful for testing or user control)
  skipPhase(): void {
    if (this.pendingTransition || !this.state.isRunning || this.state.isPaused) return;
    if (this.isExtendedHoldPhase()) {
      this.endExtendedHold();
      return;
    }
    this.state.currentTime = 0;
    this.transitionToNextPhase();
  }

  // Advance to next set manually or skip a configured rest period
  nextSet(): void {
    if (this.state.phase !== 'SET_COMPLETE' && this.state.phase !== 'SET_REST') return;
    this.startNextSet();
  }

  private startInterval(): void {
    if (this.intervalId !== null || !this.hasActivePhase()) return;
    this.intervalId = setInterval(() => this.tick(), 100); // 100ms for smooth countdown
  }

  private stopInterval(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  private hasActivePhase(): boolean {
    return this.state.isRunning && !this.state.isPaused && this.state.phase !== 'SET_COMPLETE';
  }

  private isExtendedHoldPhase(): boolean {
    return (
      this.state.phase === 'EXTENDED_INHALE_HOLD' || this.state.phase === 'EXTENDED_EXHALE_HOLD'
    );
  }

  private isToleranceHold(): boolean {
    return (
      this.isExtendedHoldPhase() &&
      (this.state.isFirstExtendedHold
        ? this.config.extendedHoldMode
        : this.config.secondExtendedHoldMode) === 'TOLERANCE'
    );
  }

  private updateTime(now: number): void {
    const elapsed = Math.max(0, (now - this.phaseStartTime) / 1000);
    const tolerance = this.isToleranceHold();
    this.state.currentTime = tolerance ? elapsed : Math.max(0, this.state.totalPhaseTime - elapsed);
    if (this.isExtendedHoldPhase()) {
      this.state.extendedHoldElapsed = tolerance
        ? elapsed
        : Math.min(this.state.totalPhaseTime, elapsed);
    }
  }

  private tick(): void {
    const now = performance.now();
    while (this.hasActivePhase()) {
      this.updateTime(now);
      this.callbacks.onTick?.(this.state);
      if (!this.hasActivePhase() || this.isToleranceHold() || this.state.currentTime > 0) return;
      // Carry deadlines forward instead of accumulating interval delay in every phase.
      this.transitionToNextPhase(this.phaseStartTime + this.state.totalPhaseTime * 1000);
    }
  }

  private transitionToNextPhase(startedAt = performance.now()): void {
    const { phase } = this.state;

    if (this.state.isRecoveryBreath && phase === 'INHALE') {
      this.state.isRecoveryBreath = false;
      this.startExtendedHold(startedAt);
      return;
    }
    if (this.state.isRecoveryExhale && phase === 'EXHALE') {
      this.state.isRecoveryExhale = false;
      this.startExtendedHold(startedAt);
      return;
    }

    switch (phase) {
      case 'INHALE':
        if (this.config.inhaleHoldTime > 0) {
          this.setPhase('INHALE_HOLD', this.config.inhaleHoldTime, startedAt);
        } else {
          this.setPhase('EXHALE', this.config.exhaleTime, startedAt);
        }
        break;

      case 'INHALE_HOLD':
        this.setPhase('EXHALE', this.config.exhaleTime, startedAt);
        break;

      case 'EXHALE':
        if (this.config.exhaleHoldTime > 0) {
          this.setPhase('EXHALE_HOLD', this.config.exhaleHoldTime, startedAt);
        } else {
          this.handleRepetitionEnd(startedAt);
        }
        break;

      case 'EXHALE_HOLD':
        this.handleRepetitionEnd(startedAt);
        break;

      case 'EXTENDED_INHALE_HOLD':
      case 'EXTENDED_EXHALE_HOLD':
        this.finishExtendedHold(startedAt);
        break;

      case 'SET_REST':
        this.startNextSet(startedAt);
        break;
    }
  }

  // Reserve the transition before notifying so a nested skip cannot report the
  // same completion twice. Stop clears it and resume consumes a paused one.
  private notifyCompletion(
    startedAt: number,
    notify: (session: TimerState) => void,
    advance: (startedAt: number) => void
  ): void {
    this.pendingTransition = advance;
    try {
      notify(this.state);
    } catch (error) {
      if (this.pendingTransition === advance) this.pendingTransition = undefined;
      throw error;
    }
    if (this.pendingTransition !== advance || this.state.isPaused) return;
    this.pendingTransition = undefined;
    advance(startedAt);
  }

  private handleRepetitionEnd(startedAt: number): void {
    this.notifyCompletion(
      startedAt,
      (state) => this.callbacks.onRepetitionComplete?.(state.currentRepetition, state),
      (at) => {
        if (this.state.currentRepetition >= this.config.repetitions) {
          if (this.config.extendedHoldEnabled) this.startExtendedHold(at);
          else this.completeSet(at);
          return;
        }

        this.state.currentRepetition++;
        this.setPhase('INHALE', this.config.inhaleTime, at);
      }
    );
  }

  private startExtendedHold(startedAt: number): void {
    const holdType = this.state.isFirstExtendedHold
      ? this.config.extendedHoldType
      : this.config.secondExtendedHoldType;

    const mode = this.state.isFirstExtendedHold
      ? this.config.extendedHoldMode
      : this.config.secondExtendedHoldMode;
    const duration = this.state.isFirstExtendedHold
      ? this.config.extendedHoldDuration
      : this.config.secondExtendedHoldDuration;
    this.state.extendedHoldElapsed = 0;

    if (holdType === 'INHALE' && this.state.phase !== 'INHALE') {
      this.state.isRecoveryBreath = true;
      this.setPhase('INHALE', this.config.inhaleTime, startedAt);
      return;
    }
    const phase = holdType === 'INHALE' ? 'EXTENDED_INHALE_HOLD' : 'EXTENDED_EXHALE_HOLD';
    const session = this.state;
    this.setPhase(phase, mode === 'TIMED' ? duration : 0, startedAt);
    if (this.state === session && session.phase === phase) {
      this.callbacks.onExtendedHoldStart?.(holdType, session);
    }
  }

  private finishExtendedHold(startedAt: number): void {
    const holdType = this.state.phase === 'EXTENDED_INHALE_HOLD' ? 'INHALE' : 'EXHALE';
    this.notifyCompletion(
      startedAt,
      (state) => this.callbacks.onExtendedHoldEnd?.(state.extendedHoldElapsed, holdType, state),
      (at) => this.handlePostExtendedHold(at)
    );
  }

  private handlePostExtendedHold(startedAt: number): void {
    if (this.state.isFirstExtendedHold && this.config.secondExtendedHoldEnabled) {
      this.state.isFirstExtendedHold = false;

      if (this.config.secondExtendedHoldType === 'INHALE') {
        this.state.isRecoveryBreath = true;
        this.setPhase('INHALE', this.config.inhaleTime, startedAt);
      } else if (this.state.phase === 'EXTENDED_INHALE_HOLD') {
        this.state.isRecoveryExhale = true;
        this.setPhase('EXHALE', this.config.exhaleTime, startedAt);
      } else {
        this.startExtendedHold(startedAt);
      }
      return;
    }

    this.completeSet(startedAt);
  }

  private completeSet(startedAt: number): void {
    this.notifyCompletion(
      startedAt,
      (state) => this.callbacks.onSetComplete?.(state.currentSet, state),
      (at) => this.handlePostSet(at)
    );
  }

  private handlePostSet(startedAt: number): void {
    if (this.config.targetSets > 0 && this.state.currentSet >= this.config.targetSets) {
      this.completeSession(startedAt);
      return;
    }

    if (this.config.restBetweenSetsSeconds > 0) {
      this.setPhase('SET_REST', this.config.restBetweenSetsSeconds, startedAt);
    } else {
      this.stopInterval();
      this.setPhase('SET_COMPLETE', 0, startedAt);
    }
  }

  private startNextSet(startedAt = performance.now()): void {
    this.state.currentSet++;
    this.state.currentRepetition = 1;
    this.state.isFirstExtendedHold = true;
    this.state.extendedHoldElapsed = 0;

    this.setPhase('INHALE', this.config.inhaleTime, startedAt);
    this.startInterval();
  }

  private completeSession(startedAt: number): void {
    this.stopInterval();
    const session = this.state;
    session.isRunning = false;
    this.setPhase('SESSION_COMPLETE', 0, startedAt);
    if (this.state === session) this.callbacks.onSessionComplete?.(session);
  }

  private setPhase(phase: BreathingPhase, duration: number, startedAt = performance.now()): void {
    this.state.phase = phase;
    this.state.currentTime = duration;
    this.state.totalPhaseTime = duration;
    this.phaseStartTime = startedAt;
    this.callbacks.onPhaseChange?.(phase, this.state);
  }

  destroy(): void {
    this.stopInterval();
  }
}

/** Shows a countdown, which reaches zero only when the time is up. */
export function formatTime(seconds: number): string {
  const roundedSeconds = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(roundedSeconds / 60);
  const secs = roundedSeconds % 60;

  if (mins > 0) {
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }
  return `${secs}`;
}

/** Shows a recorded length of time, rounded to the nearest second. */
export function formatDuration(seconds: number): string {
  const roundedSeconds = Math.round(seconds);
  if (roundedSeconds < 60) return `${roundedSeconds}s`;
  return `${Math.floor(roundedSeconds / 60)}m ${roundedSeconds % 60}s`;
}

export function calculateTotalCycleTime(config: BreathingConfig): number {
  return config.inhaleTime + config.inhaleHoldTime + config.exhaleTime + config.exhaleHoldTime;
}

/** An inhale leads into every inhale hold, and an exhale separates an inhale hold from an exhale hold. */
export function calculateHoldLeadInTime(
  config: BreathingConfig,
  holdTypes: ReadonlyArray<BreathingConfig['extendedHoldType']>
): number {
  return holdTypes.reduce((sum, type, index) => {
    if (type === 'INHALE') return sum + config.inhaleTime;
    return holdTypes[index - 1] === 'INHALE' ? sum + config.exhaleTime : sum;
  }, 0);
}

export function calculateSetTime(config: BreathingConfig): number {
  const breathingTime = calculateTotalCycleTime(config) * config.repetitions;
  if (!config.extendedHoldEnabled) return breathingTime;

  const holds = [
    {
      type: config.extendedHoldType,
      seconds: config.extendedHoldMode === 'TIMED' ? config.extendedHoldDuration : 0,
    },
  ];
  if (config.secondExtendedHoldEnabled) {
    holds.push({
      type: config.secondExtendedHoldType,
      seconds: config.secondExtendedHoldMode === 'TIMED' ? config.secondExtendedHoldDuration : 0,
    });
  }
  const leadIns = calculateHoldLeadInTime(
    config,
    holds.map(({ type }) => type)
  );
  return holds.reduce((sum, { seconds }) => sum + seconds, breathingTime + leadIns);
}

export function calculateSessionTime(config: BreathingConfig): number {
  const setTime = calculateSetTime(config);
  const setCount = config.targetSets > 0 ? config.targetSets : 1;
  const restCount = Math.max(0, setCount - 1);

  return setTime * setCount + config.restBetweenSetsSeconds * restCount;
}
