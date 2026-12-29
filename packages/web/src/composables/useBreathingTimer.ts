import { ref, computed, onUnmounted, getCurrentInstance } from 'vue';
import {
  BreathingConfig,
  BreathingPhase,
  TimerState,
  INITIAL_TIMER_STATE,
  getPhaseInfo,
  formatTime,
} from '@breath-in-flow/shared';
import { soundService } from '../services/soundService';

// The guide ticks ten times a second, so a longer gap means that the device slept or the page was
// suspended, and nobody was following. Browsers wake a quiet background tab only about once a minute.
const SUSPENDED_AFTER_MS = 10_000;
const SUSPENDED_IN_BACKGROUND_AFTER_MS = 90_000;

export interface UseBreathingTimerOptions {
  onPhaseChange?: (phase: BreathingPhase, state: TimerState) => void;
  onRepetitionComplete?: (repetition: number, state: TimerState) => void;
  /** Returning false holds the guide between sets until the user explicitly continues. */
  onSetComplete?: (set: number, state: TimerState) => boolean | void;
  onSessionComplete?: (state: TimerState) => void;
  onExtendedHoldStart?: (type: 'INHALE' | 'EXHALE', state: TimerState) => void;
  onExtendedHoldEnd?: (duration: number, type: 'INHALE' | 'EXHALE', state: TimerState) => void;
}

export function useBreathingTimer(config: BreathingConfig, options: UseBreathingTimerOptions = {}) {
  const state = ref<TimerState>({ ...INITIAL_TIMER_STATE });
  const pausedPhase = ref<BreathingPhase | null>(null);
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let phaseStartTime = 0; // Timestamp when current phase started
  let pausedElapsedMs = 0; // Preserve elapsed time, including any unsampled phase overflow
  let pendingTransition: ((at: number) => void) | undefined;
  let nextBeatAt = 0;
  let lastTickAt = 0;
  let wasHidden = false;

  const phase = computed(() => state.value.phase);
  const currentTime = computed(() => state.value.currentTime);
  const totalPhaseTime = computed(() => state.value.totalPhaseTime);
  const currentRepetition = computed(() => state.value.currentRepetition);
  const currentSet = computed(() => state.value.currentSet);
  const isRunning = computed(() => state.value.isRunning);
  const isPaused = computed(() => state.value.isPaused);
  const extendedHoldElapsed = computed(() => state.value.extendedHoldElapsed);
  const isFirstExtendedHold = computed(() => state.value.isFirstExtendedHold);

  const phaseInfo = computed(() => getPhaseInfo(phase.value, config));
  const displayTime = computed(() => formatTime(state.value.currentTime));

  // Visual scale for breathing circle (0.6 to 1.0)
  const breathingScale = computed(() => {
    const { phase: currentPhase, currentTime: time, totalPhaseTime: total } = state.value;

    if (currentPhase === 'INHALE' || currentPhase === 'EXHALE') {
      // Ease both directions so the guide slows down at each end of the breath.
      const progress = 1 - time / total;
      const eased = (1 - Math.cos(progress * Math.PI)) / 2;
      return currentPhase === 'INHALE' ? 0.6 + eased * 0.4 : 1 - eased * 0.4;
    } else if (['INHALE_HOLD', 'EXTENDED_INHALE_HOLD', 'SESSION_COMPLETE'].includes(currentPhase)) {
      return 1.0;
    } else if (currentPhase === 'EXHALE_HOLD' || currentPhase === 'EXTENDED_EXHALE_HOLD') {
      return 0.6;
    }
    return 0.8;
  });

  const handleVisibilityChange = () => {
    if (document.hidden) wasHidden = true;
  };

  function startInterval() {
    if (!hasActivePhase()) return;
    lastTickAt = performance.now();
    wasHidden = document.hidden;
    if (intervalId !== null) return;
    document.addEventListener('visibilitychange', handleVisibilityChange);
    intervalId = setInterval(tick, 100);
  }

  function stopInterval() {
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  function getExtendedHoldMode(isFirst: boolean) {
    return isFirst ? config.extendedHoldMode : config.secondExtendedHoldMode;
  }

  function isToleranceExtendedHold(phase: BreathingPhase, isFirst: boolean) {
    return isExtendedHoldPhase(phase) && getExtendedHoldMode(isFirst) === 'TOLERANCE';
  }

  function isExtendedHoldPhase(phase: BreathingPhase) {
    return phase === 'EXTENDED_INHALE_HOLD' || phase === 'EXTENDED_EXHALE_HOLD';
  }

  function hasActivePhase() {
    return state.value.isRunning && !state.value.isPaused && state.value.phase !== 'SET_COMPLETE';
  }

  function updateTime(now: number) {
    const elapsed = Math.max(0, (now - phaseStartTime) / 1000);
    const tolerance = isToleranceExtendedHold(state.value.phase, state.value.isFirstExtendedHold);
    const currentTime = tolerance ? elapsed : Math.max(0, state.value.totalPhaseTime - elapsed);
    const extendedHoldElapsed = isExtendedHoldPhase(state.value.phase)
      ? tolerance
        ? elapsed
        : Math.min(state.value.totalPhaseTime, elapsed)
      : state.value.extendedHoldElapsed;
    if (
      currentTime !== state.value.currentTime ||
      extendedHoldElapsed !== state.value.extendedHoldElapsed
    ) {
      state.value = { ...state.value, currentTime, extendedHoldElapsed };
    }
  }

  // A release or pause can be the first event delivered after sleep, ahead of the next tick.
  function pauseIfSuspended(now: number) {
    const inBackground = wasHidden || document.hidden;
    const limit = inBackground ? SUSPENDED_IN_BACKGROUND_AFTER_MS : SUSPENDED_AFTER_MS;
    if (!hasActivePhase() || now - lastTickAt <= limit) return false;
    pauseAt(lastTickAt);
    return true;
  }

  function tick() {
    const now = performance.now();
    if (pauseIfSuspended(now)) return;
    lastTickAt = now;
    wasHidden = document.hidden;
    // The metronome follows elapsed session time independently of the countdown.
    // If a callback is delayed, play one beat and advance past missed beats.
    if (hasActivePhase() && now >= nextBeatAt) {
      nextBeatAt += (Math.floor((now - nextBeatAt) / 1000) + 1) * 1000;
      if (!isToleranceExtendedHold(state.value.phase, state.value.isFirstExtendedHold)) {
        soundService.playClick();
      }
    }
    advanceTo(now);
  }

  function advanceTo(now: number) {
    while (hasActivePhase()) {
      updateTime(now);
      if (isToleranceExtendedHold(state.value.phase, state.value.isFirstExtendedHold)) return;
      if (state.value.currentTime > 0) return;
      // Carry the scheduled deadline forward, so fractional durations and late
      // callbacks do not add delay to every subsequent breathing phase.
      transitionToNextPhase(phaseStartTime + state.value.totalPhaseTime * 1000);
    }
  }

  function transitionToNextPhase(startedAt = performance.now()) {
    const { phase: currentPhase } = state.value;

    if (state.value.isRecoveryBreath && currentPhase === 'INHALE') {
      state.value = { ...state.value, isRecoveryBreath: false };
      startExtendedHold(startedAt);
      return;
    }

    if (state.value.isRecoveryExhale && currentPhase === 'EXHALE') {
      state.value = { ...state.value, isRecoveryExhale: false };
      startExtendedHold(startedAt);
      return;
    }

    switch (currentPhase) {
      case 'INHALE':
        if (config.inhaleHoldTime > 0) {
          setPhase('INHALE_HOLD', config.inhaleHoldTime, startedAt);
        } else {
          setPhase('EXHALE', config.exhaleTime, startedAt);
        }
        break;

      case 'INHALE_HOLD':
        setPhase('EXHALE', config.exhaleTime, startedAt);
        break;

      case 'EXHALE':
        if (config.exhaleHoldTime > 0) {
          setPhase('EXHALE_HOLD', config.exhaleHoldTime, startedAt);
        } else {
          handleRepetitionEnd(startedAt);
        }
        break;

      case 'EXHALE_HOLD':
        handleRepetitionEnd(startedAt);
        break;

      case 'EXTENDED_INHALE_HOLD':
      case 'EXTENDED_EXHALE_HOLD':
        const holdType = currentPhase === 'EXTENDED_INHALE_HOLD' ? 'INHALE' : 'EXHALE';
        reportCompletion(
          startedAt,
          (current) => options.onExtendedHoldEnd?.(current.extendedHoldElapsed, holdType, current),
          handlePostExtendedHold
        );
        break;

      case 'SET_REST':
        startNextSet(startedAt);
        break;
    }
  }

  // A callback can stop the session or pause it. Resume the pending step without
  // reporting the completion twice, including when a set save vetoed automatic rest.
  function reportCompletion(
    startedAt: number,
    notify: (current: TimerState) => boolean | void,
    advance: (at: number, canAdvance: boolean) => void
  ) {
    let canAdvance = true;
    const next = (at: number) => advance(at, canAdvance);
    pendingTransition = next;
    try {
      canAdvance = notify(state.value) !== false;
    } catch (error) {
      if (pendingTransition === next) pendingTransition = undefined;
      throw error;
    }
    if (pendingTransition !== next || state.value.isPaused) return;
    pendingTransition = undefined;
    next(startedAt);
  }

  function handleRepetitionEnd(startedAt: number) {
    reportCompletion(
      startedAt,
      (current) => options.onRepetitionComplete?.(current.currentRepetition, current),
      (at) => {
        if (state.value.currentRepetition >= config.repetitions) {
          if (config.extendedHoldEnabled) startExtendedHold(at);
          else completeSet(at);
          return;
        }

        state.value = { ...state.value, currentRepetition: state.value.currentRepetition + 1 };
        setPhase('INHALE', config.inhaleTime, at);
      }
    );
  }

  function startExtendedHold(startedAt: number) {
    const isFirst = state.value.isFirstExtendedHold;
    const holdType = isFirst ? config.extendedHoldType : config.secondExtendedHoldType;
    const holdMode = getExtendedHoldMode(isFirst);
    const holdDuration = isFirst ? config.extendedHoldDuration : config.secondExtendedHoldDuration;
    const currentPhase = state.value.phase;

    state.value = { ...state.value, extendedHoldElapsed: 0 };

    if (holdType === 'INHALE' && currentPhase !== 'INHALE') {
      state.value = { ...state.value, isRecoveryBreath: true };
      setPhase('INHALE', config.inhaleTime, startedAt);
      return;
    }

    const phase = holdType === 'INHALE' ? 'EXTENDED_INHALE_HOLD' : 'EXTENDED_EXHALE_HOLD';
    setPhase(phase, holdMode === 'TIMED' ? holdDuration : 0, startedAt);
    if (state.value.phase === phase) options.onExtendedHoldStart?.(holdType, state.value);
  }

  function handlePostExtendedHold(startedAt: number) {
    if (state.value.isFirstExtendedHold && config.secondExtendedHoldEnabled) {
      state.value = {
        ...state.value,
        isFirstExtendedHold: false,
      };

      // Each inhale hold needs its own recovery breath.
      if (config.secondExtendedHoldType === 'INHALE') {
        state.value = { ...state.value, isRecoveryBreath: true };
        setPhase('INHALE', config.inhaleTime, startedAt);
      } else if (state.value.phase === 'EXTENDED_INHALE_HOLD') {
        // An exhale separates an inhale hold from an exhale hold.
        state.value = { ...state.value, isRecoveryExhale: true };
        setPhase('EXHALE', config.exhaleTime, startedAt);
      } else {
        startExtendedHold(startedAt);
      }
      return;
    }

    completeSet(startedAt);
  }

  function completeSet(startedAt: number) {
    reportCompletion(
      startedAt,
      (current) => options.onSetComplete?.(current.currentSet, current),
      handlePostSet
    );
  }

  function handlePostSet(startedAt: number, canAdvance: boolean) {
    if (config.targetSets > 0 && state.value.currentSet >= config.targetSets) {
      completeSession(startedAt);
      return;
    }

    if (canAdvance && config.restBetweenSetsSeconds > 0) {
      setPhase('SET_REST', config.restBetweenSetsSeconds, startedAt);
    } else {
      stopInterval();
      setPhase('SET_COMPLETE', 0, startedAt);
    }
  }

  function completeSession(startedAt = performance.now()) {
    stopInterval();
    state.value = { ...state.value, isRunning: false };
    setPhase('SESSION_COMPLETE', 0, startedAt);
    if (state.value.phase === 'SESSION_COMPLETE') options.onSessionComplete?.(state.value);
  }

  function setPhase(newPhase: BreathingPhase, duration: number, startedAt: number) {
    state.value = {
      ...state.value,
      phase: newPhase,
      currentTime: duration,
      totalPhaseTime: duration,
    };

    phaseStartTime = startedAt;
    if (
      startedAt + duration * 1000 > performance.now() ||
      isToleranceExtendedHold(newPhase, state.value.isFirstExtendedHold)
    ) {
      soundService.playPhaseCue();
    }

    options.onPhaseChange?.(newPhase, state.value);
  }

  function start() {
    if (state.value.isRunning) return;

    soundService.setEnabled(config.soundEnabled);

    state.value = {
      ...INITIAL_TIMER_STATE,
      currentRepetition: 1,
      currentSet: 1,
      isRunning: true,
    };

    const startedAt = performance.now();
    nextBeatAt = startedAt + 1000;
    setPhase('INHALE', config.inhaleTime, startedAt);

    startInterval();
  }

  function pause() {
    const now = performance.now();
    if (!pauseIfSuspended(now)) pauseAt(now);
  }

  function pauseAt(time: number) {
    if (!state.value.isRunning || state.value.isPaused) return;

    if (hasActivePhase() && !pendingTransition) {
      // A pause can land after the deadline but before the next display tick.
      advanceTo(time);
      if (!hasActivePhase()) return;
    }
    pausedPhase.value = state.value.phase;
    pausedElapsedMs = Math.max(0, time - phaseStartTime);
    state.value = { ...state.value, isPaused: true, phase: 'PAUSED' };
    stopInterval();
    options.onPhaseChange?.('PAUSED', state.value);
  }

  function resume() {
    if (!state.value.isPaused || !pausedPhase.value) return;

    state.value = { ...state.value, isPaused: false, phase: pausedPhase.value };
    pausedPhase.value = null;

    const now = performance.now();
    const resumedAt = now - pausedElapsedMs;
    nextBeatAt += resumedAt - phaseStartTime;
    phaseStartTime = resumedAt;

    const next = pendingTransition;
    pendingTransition = undefined;
    if (next) next(now);
    startInterval();
    if (!next) options.onPhaseChange?.(state.value.phase, state.value);
  }

  function stop() {
    stopInterval();
    pendingTransition = undefined;
    state.value = { ...INITIAL_TIMER_STATE };
    pausedPhase.value = null;
    phaseStartTime = 0;
    pausedElapsedMs = 0;
    nextBeatAt = 0;
    options.onPhaseChange?.('IDLE', state.value);
  }

  function endExtendedHold() {
    if (pendingTransition || !isExtendedHoldPhase(state.value.phase)) return;

    const now = performance.now();
    if (pauseIfSuspended(now)) return;
    updateTime(now);
    transitionToNextPhase(now);
  }

  function startNextSet(startedAt = performance.now()) {
    // A manual break or an interrupted rest has no running beat to carry over.
    if (intervalId === null) nextBeatAt = startedAt + 1000;
    state.value = {
      ...state.value,
      currentSet: state.value.currentSet + 1,
      currentRepetition: 1,
      isFirstExtendedHold: true,
      extendedHoldElapsed: 0,
    };

    setPhase('INHALE', config.inhaleTime, startedAt);
    startInterval();
  }

  function prepareSetBreakTransition(): boolean {
    const activePhase = state.value.isPaused ? pausedPhase.value : state.value.phase;
    if (activePhase !== 'SET_COMPLETE' && activePhase !== 'SET_REST') return false;
    if (state.value.isPaused) {
      state.value = { ...state.value, isPaused: false, phase: activePhase };
      pausedPhase.value = null;
      pausedElapsedMs = 0;
    }
    return true;
  }

  function nextSet() {
    if (!prepareSetBreakTransition()) return;
    startNextSet();
  }

  /** Ends the session by hand between sets. */
  function finish() {
    if (!prepareSetBreakTransition()) return;
    completeSession();
  }

  function skipPhase() {
    if (pendingTransition || !state.value.isRunning || state.value.isPaused) return;
    if (isExtendedHoldPhase(state.value.phase)) {
      endExtendedHold();
      return;
    }

    state.value = { ...state.value, currentTime: 0 };
    transitionToNextPhase();
  }

  if (getCurrentInstance()) onUnmounted(stopInterval);

  return {
    // State - Note: Exposed as mutable for testing purposes, but should be treated as readonly in production code
    state,
    phase,
    currentTime,
    totalPhaseTime,
    currentRepetition,
    currentSet,
    isRunning,
    isPaused,
    pausedPhase,
    extendedHoldElapsed,
    isFirstExtendedHold,
    phaseInfo,
    displayTime,
    breathingScale,

    start,
    pause,
    resume,
    stop,
    endExtendedHold,
    nextSet,
    finish,
    skipPhase,
  };
}
