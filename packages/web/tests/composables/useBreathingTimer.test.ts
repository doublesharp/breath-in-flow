import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { defineComponent } from 'vue';
import { mount } from '@vue/test-utils';
import { useBreathingTimer } from '../../src/composables/useBreathingTimer';
import { soundService } from '../../src/services/soundService';
import type { BreathingConfig } from '@breath-in-flow/shared';
import { DEFAULT_BREATHING_CONFIG } from '@breath-in-flow/shared';

describe('useBreathingTimer', () => {
  let config: BreathingConfig;
  const timers: ReturnType<typeof useBreathingTimer>[] = [];

  function makeTimer(...args: Parameters<typeof useBreathingTimer>) {
    const timer = useBreathingTimer(...args);
    timers.push(timer);
    return timer;
  }

  function oneBreath(inhaleTime = 1, exhaleTime = 1): BreathingConfig {
    return { ...DEFAULT_BREATHING_CONFIG, inhaleTime, exhaleTime, repetitions: 1 };
  }

  beforeEach(() => {
    vi.useFakeTimers();
    config = {
      ...DEFAULT_BREATHING_CONFIG,
      inhaleTime: 2,
      inhaleHoldTime: 1,
      exhaleTime: 2,
      exhaleHoldTime: 1,
      repetitions: 2,
    };
  });

  afterEach(() => {
    for (const timer of timers.splice(0)) timer.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('Basic Functionality', () => {
    it('should initialize with IDLE phase', () => {
      const timer = makeTimer(config);

      expect(timer.phase.value).toBe('IDLE');
      expect(timer.isRunning.value).toBe(false);
      expect(timer.isPaused.value).toBe(false);
    });

    it('should start with INHALE phase', () => {
      const timer = makeTimer(config);

      timer.start();

      expect(timer.phase.value).toBe('INHALE');
      expect(timer.isRunning.value).toBe(true);
      expect(timer.currentTime.value).toBe(2);
      expect(timer.currentRepetition.value).toBe(1);
      expect(timer.currentSet.value).toBe(1);
    });

    it('should transition through phases', () => {
      const timer = makeTimer(config);

      timer.start();
      expect(timer.phase.value).toBe('INHALE');

      for (const [milliseconds, phase, remaining] of [
        [2000, 'INHALE_HOLD', 1],
        [1000, 'EXHALE', 2],
        [2000, 'EXHALE_HOLD', 1],
        [1000, 'INHALE', 2],
      ] as const) {
        vi.advanceTimersByTime(milliseconds);
        expect(timer.phase.value).toBe(phase);
        expect(timer.currentTime.value).toBe(remaining);
      }
      expect(timer.currentRepetition.value).toBe(2);
    });

    it('should pause and resume', () => {
      const timer = makeTimer(config);

      timer.start();
      vi.advanceTimersByTime(300);

      timer.pause();
      expect(timer.isPaused.value).toBe(true);
      expect(timer.phase.value).toBe('PAUSED');

      const timeBeforePause = timer.currentTime.value;
      vi.advanceTimersByTime(2000);

      timer.resume();
      expect(timer.isPaused.value).toBe(false);
      expect(timer.currentTime.value).toBe(timeBeforePause);
    });

    it('should not resume if not paused', () => {
      const timer = makeTimer(config);

      timer.start();
      vi.advanceTimersByTime(500);

      const phase = timer.phase.value;
      const time = timer.currentTime.value;

      timer.resume();
      expect(timer.phase.value).toBe(phase);
      expect(timer.currentTime.value).toBe(time);
      expect(timer.isPaused.value).toBe(false);
    });

    it('should not pause if not running', () => {
      const timer = makeTimer(config);

      timer.pause();
      expect(timer.isPaused.value).toBe(false);
      expect(timer.phase.value).toBe('IDLE');
    });

    it('should not pause if already paused', () => {
      const timer = makeTimer(config);

      timer.start();
      vi.advanceTimersByTime(500);

      timer.pause();
      expect(timer.isPaused.value).toBe(true);

      const pausedPhase = timer.phase.value;

      timer.pause();
      expect(timer.isPaused.value).toBe(true);
      expect(timer.phase.value).toBe(pausedPhase);
      timer.resume();
      expect(timer.phase.value).toBe('INHALE');
    });

    it('should stop and reset', () => {
      const timer = makeTimer(config);

      timer.start();
      vi.advanceTimersByTime(1000);

      timer.stop();

      expect(timer.phase.value).toBe('IDLE');
      expect(timer.isRunning.value).toBe(false);
      expect(timer.currentRepetition.value).toBe(0);
    });

    it('should call onPhaseChange callback', () => {
      const onPhaseChange = vi.fn();
      const timer = makeTimer(config, { onPhaseChange });

      timer.start();

      expect(onPhaseChange).toHaveBeenCalledWith('INHALE', expect.any(Object));
    });

    it('should calculate breathing scale correctly', () => {
      const timer = makeTimer(config);

      timer.start();

      expect(timer.breathingScale.value).toBeCloseTo(0.6, 1);

      vi.advanceTimersByTime(1000);
      expect(timer.phase.value).toBe('INHALE');
      expect(timer.breathingScale.value).toBeCloseTo(0.8, 6);
      vi.advanceTimersByTime(1000);
      expect(timer.phase.value).toBe('INHALE_HOLD');
      expect(timer.breathingScale.value).toBe(1);
      vi.advanceTimersByTime(1500);
      expect(timer.breathingScale.value).toBeCloseTo(0.941421, 6);
      vi.advanceTimersByTime(500);
      expect(timer.phase.value).toBe('EXHALE');
      expect(timer.breathingScale.value).toBeCloseTo(0.8, 6);
    });

    it('should skip phase when skipPhase is called', () => {
      const timer = makeTimer(config);

      timer.start();
      expect(timer.phase.value).toBe('INHALE');

      timer.skipPhase();
      expect(timer.phase.value).toBe('INHALE_HOLD');
      expect(timer.currentTime.value).toBe(config.inhaleHoldTime);
    });

    it('should handle nextSet correctly', () => {
      const timer = makeTimer(config);

      timer.start();
      vi.advanceTimersByTime(12000);
      expect(timer.phase.value).toBe('SET_COMPLETE');
      expect(vi.getTimerCount()).toBe(0);
      timer.nextSet();
      expect(vi.getTimerCount()).toBe(1);

      expect(timer.phase.value).toBe('INHALE');
      expect(timer.currentSet.value).toBe(2);
      expect(timer.currentRepetition.value).toBe(1);
    });

    it('counts down configured rest and starts the next set automatically', () => {
      const timer = makeTimer({
        ...oneBreath(),
        targetSets: 2,
        restBetweenSetsSeconds: 3,
      });

      timer.start();
      vi.advanceTimersByTime(2300);

      expect(timer.phase.value).toBe('SET_REST');
      expect(timer.currentSet.value).toBe(1);
      expect(timer.totalPhaseTime.value).toBe(3);

      vi.advanceTimersByTime(3200);

      expect(timer.phase.value).toBe('INHALE');
      expect(timer.currentSet.value).toBe(2);
      expect(timer.currentRepetition.value).toBe(1);
    });

    it('starts the next set early when nextSet is called during rest', () => {
      const timer = makeTimer({
        ...oneBreath(),
        targetSets: 2,
        restBetweenSetsSeconds: 30,
      });

      timer.start();
      vi.advanceTimersByTime(2300);
      expect(timer.phase.value).toBe('SET_REST');

      timer.nextSet();

      expect(timer.phase.value).toBe('INHALE');
      expect(timer.currentSet.value).toBe(2);
    });

    it.each([0, 30])('finishes by hand between sets with a %i s rest', (rest) => {
      const onSessionComplete = vi.fn();
      const timer = makeTimer(
        {
          ...oneBreath(),
          targetSets: 0,
          restBetweenSetsSeconds: rest,
        },
        { onSessionComplete }
      );

      timer.start();
      timer.finish();
      expect(timer.phase.value).toBe('INHALE');
      vi.advanceTimersByTime(2300);
      timer.finish();

      expect(timer.phase.value).toBe('SESSION_COMPLETE');
      expect(timer.isRunning.value).toBe(false);
      expect(onSessionComplete).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
      vi.advanceTimersByTime(60_000);
      expect(timer.phase.value).toBe('SESSION_COMPLETE');
    });
  });

  describe('Clock accuracy and scheduling', () => {
    const fractionalBreath = oneBreath(1, 1.05);

    it('counts a completed breath before pausing between ticks', () => {
      const onRepetitionComplete = vi.fn();
      const timer = makeTimer({ ...fractionalBreath, repetitions: 2 }, { onRepetitionComplete });
      timer.start();
      vi.advanceTimersByTime(2075);
      timer.pause();
      expect(onRepetitionComplete).toHaveBeenCalledExactlyOnceWith(1, expect.any(Object));
      expect(timer.currentRepetition.value).toBe(2);
      expect(timer.pausedPhase.value).toBe('INHALE');
      expect(timer.currentTime.value).toBeCloseTo(0.975, 6);
      timer.resume();
      vi.advanceTimersByTime(100);
      expect(onRepetitionComplete).toHaveBeenCalledOnce();
      expect(timer.currentTime.value).toBeCloseTo(0.875, 6);
    });

    it('finishes a timed hold and the session if pause lands just after the deadline', () => {
      const onExtendedHoldEnd = vi.fn();
      const onSessionComplete = vi.fn();
      const timer = makeTimer(
        {
          ...fractionalBreath,
          targetSets: 1,
          extendedHoldEnabled: true,
          extendedHoldMode: 'TIMED',
          extendedHoldDuration: 3,
        },
        { onExtendedHoldEnd, onSessionComplete }
      );
      timer.start();
      vi.advanceTimersByTime(5075);
      timer.pause();
      expect(onExtendedHoldEnd).toHaveBeenCalledExactlyOnceWith(3, 'EXHALE', expect.any(Object));
      expect(onSessionComplete).toHaveBeenCalledOnce();
      expect(timer.phase.value).toBe('SESSION_COMPLETE');
      expect(timer.isPaused.value).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('leaves a failed set save waiting for manual progression when pausing late', () => {
      const onSetComplete = vi.fn(() => false);
      const timer = makeTimer(
        { ...fractionalBreath, restBetweenSetsSeconds: 3, targetSets: 2 },
        { onSetComplete }
      );
      timer.start();
      vi.advanceTimersByTime(2075);
      timer.pause();
      expect(onSetComplete).toHaveBeenCalledOnce();
      expect(timer.phase.value).toBe('SET_COMPLETE');
      expect(timer.isPaused.value).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each(['onRepetitionComplete', 'onSetComplete', 'onExtendedHoldEnd'] as const)(
      'honors stop from %s without advancing the stopped session',
      (callback) => {
        const onPhaseChange = vi.fn();
        const onSessionComplete = vi.fn();
        const timer = makeTimer(
          {
            ...fractionalBreath,
            repetitions: callback === 'onRepetitionComplete' ? 2 : 1,
            targetSets: 1,
            extendedHoldEnabled: callback === 'onExtendedHoldEnd',
            extendedHoldMode: 'TIMED',
            extendedHoldDuration: 1,
          },
          { onPhaseChange, onSessionComplete, [callback]: () => timer.stop() }
        );
        timer.start();
        vi.advanceTimersByTime(3100);
        expect(timer.phase.value).toBe('IDLE');
        expect(onPhaseChange).toHaveBeenLastCalledWith('IDLE', expect.any(Object));
        expect(onSessionComplete).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      }
    );

    it.each(['INHALE', 'EXTENDED_EXHALE_HOLD', 'SESSION_COMPLETE'] as const)(
      'does not leave work pending when a phase callback stops at %s',
      (stopAt) => {
        const onExtendedHoldStart = vi.fn();
        const onSessionComplete = vi.fn();
        const timer = makeTimer(
          { ...oneBreath(), targetSets: 1, extendedHoldEnabled: stopAt === 'EXTENDED_EXHALE_HOLD' },
          {
            onPhaseChange: (phase) => {
              if (phase === stopAt) timer.stop();
            },
            onExtendedHoldStart,
            onSessionComplete,
          }
        );
        timer.start();
        vi.advanceTimersByTime(2000);
        expect(timer.phase.value).toBe('IDLE');
        expect(onExtendedHoldStart).not.toHaveBeenCalled();
        expect(onSessionComplete).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      }
    );

    it('ignores nested skips and releases while reporting a breath or hold', () => {
      const onRepetitionComplete = vi.fn().mockImplementationOnce(() => timer.skipPhase());
      const onExtendedHoldEnd = vi.fn().mockImplementationOnce(() => timer.endExtendedHold());
      const onSetComplete = vi.fn();
      const timer = makeTimer(
        { ...oneBreath(), extendedHoldEnabled: true, extendedHoldMode: 'TOLERANCE', targetSets: 1 },
        { onRepetitionComplete, onExtendedHoldEnd, onSetComplete }
      );
      timer.start();
      vi.advanceTimersByTime(2500);
      timer.endExtendedHold();
      expect(onRepetitionComplete).toHaveBeenCalledOnce();
      expect(onExtendedHoldEnd).toHaveBeenCalledExactlyOnceWith(0.5, 'EXHALE', expect.any(Object));
      expect(onSetComplete).toHaveBeenCalledOnce();
      expect(timer.phase.value).toBe('SESSION_COMPLETE');
    });

    it('cannot skip past a set save veto from inside its callback', () => {
      const onSetComplete = vi.fn().mockImplementationOnce(() => {
        timer.skipPhase();
        return false;
      });
      const timer = makeTimer({ ...oneBreath(), restBetweenSetsSeconds: 5 }, { onSetComplete });
      timer.start();
      vi.advanceTimersByTime(2000);
      expect(onSetComplete).toHaveBeenCalledOnce();
      expect(timer.phase.value).toBe('SET_COMPLETE');
      expect(vi.getTimerCount()).toBe(0);
    });

    it('does not resume a failed completion and allows retry after a callback throws', () => {
      const onRepetitionComplete = vi.fn().mockImplementationOnce(() => {
        throw new Error('callback failure');
      });
      const timer = makeTimer({ ...oneBreath(), repetitions: 2 }, { onRepetitionComplete });
      timer.start();
      timer.skipPhase();
      expect(() => timer.skipPhase()).toThrow('callback failure');
      timer.pause();
      timer.resume();
      expect(timer.phase.value).toBe('EXHALE');
      expect(timer.currentRepetition.value).toBe(1);
      timer.skipPhase();
      expect(onRepetitionComplete).toHaveBeenCalledTimes(2);
      expect(timer.phase.value).toBe('INHALE');
      expect(timer.currentRepetition.value).toBe(2);
    });

    it('resumes after a completion callback without reporting the same breath twice', () => {
      const onRepetitionComplete = vi.fn(() => timer.pause());
      const timer = makeTimer({ ...oneBreath(), repetitions: 2 }, { onRepetitionComplete });
      timer.start();
      vi.advanceTimersByTime(3000);
      expect(timer.phase.value).toBe('PAUSED');
      timer.resume();
      vi.advanceTimersByTime(100);
      expect(onRepetitionComplete).toHaveBeenCalledOnce();
      expect(timer.currentRepetition.value).toBe(2);
      expect(timer.phase.value).toBe('INHALE');
      expect(timer.currentTime.value).toBeCloseTo(0.9, 6);
    });

    it('keeps a save veto when resuming a set completion callback', () => {
      const onSetComplete = vi.fn(() => {
        timer.pause();
        return false;
      });
      const timer = makeTimer({ ...oneBreath(), restBetweenSetsSeconds: 5 }, { onSetComplete });
      timer.start();
      vi.advanceTimersByTime(2000);
      expect(timer.phase.value).toBe('PAUSED');
      timer.resume();
      expect(timer.phase.value).toBe('SET_COMPLETE');
      expect(onSetComplete).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('starts a fresh beat interval when advancing manually from an interrupted rest', () => {
      const click = vi.spyOn(soundService, 'playClick').mockImplementation(() => {});
      const timer = makeTimer({ ...fractionalBreath, restBetweenSetsSeconds: 30 });
      timer.start();
      vi.advanceTimersByTime(2300);
      timer.pause();
      vi.advanceTimersByTime(2100);
      timer.nextSet();
      click.mockClear();
      vi.advanceTimersByTime(999);
      expect(click).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(click).toHaveBeenCalledOnce();
    });

    it('does not accumulate sampling delay across fractional phases', () => {
      const onSessionComplete = vi.fn();
      const timer = makeTimer(
        {
          ...config,
          inhaleTime: 1.25,
          exhaleTime: 1.25,
          inhaleHoldTime: 0,
          exhaleHoldTime: 0,
          repetitions: 10,
          targetSets: 1,
        },
        { onSessionComplete }
      );
      timer.start();
      vi.advanceTimersByTime(25000);
      expect(timer.phase.value).toBe('SESSION_COMPLETE');
      expect(onSessionComplete).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('catches up delayed callbacks without overlapping overdue clicks', () => {
      const click = vi.spyOn(soundService, 'playClick').mockImplementation(() => {});
      const timer = makeTimer({
        ...config,
        inhaleTime: 1,
        exhaleTime: 1,
        inhaleHoldTime: 0,
        exhaleHoldTime: 0,
        repetitions: 5,
      });
      timer.start();
      // Move the clock without delivering the intervening interval callbacks.
      vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 9000);
      vi.advanceTimersByTime(100);
      expect(timer.phase.value).toBe('EXHALE');
      expect(timer.currentRepetition.value).toBe(5);
      expect(timer.currentTime.value).toBe(1);
      expect(click).toHaveBeenCalledTimes(1);
    });

    describe('after the computer sleeps or the tab is suspended', () => {
      // Time passes on the clock while no timer callback can run.
      function suspendable() {
        const clock = performance.now.bind(performance);
        let asleep = 0;
        vi.spyOn(performance, 'now').mockImplementation(() => clock() + asleep);
        return (seconds: number, tick = true) => {
          asleep += seconds * 1000;
          if (tick) vi.advanceTimersByTime(100);
        };
      }

      it.each(['endExtendedHold', 'pause', 'skipPhase'] as const)(
        'ignores sleep before %s runs ahead of the first callback on wake',
        (action) => {
          const suspend = suspendable();
          const onExtendedHoldEnd = vi.fn();
          const timer = makeTimer(
            {
              ...config,
              repetitions: 1,
              extendedHoldEnabled: true,
              extendedHoldType: 'EXHALE',
              extendedHoldMode: 'TOLERANCE',
            },
            { onExtendedHoldEnd }
          );
          timer.start();
          vi.advanceTimersByTime(7500);
          suspend(600, false);
          timer[action]();
          expect(timer.isPaused.value).toBe(true);
          expect(timer.extendedHoldElapsed.value).toBeCloseTo(1.5);
          expect(onExtendedHoldEnd).not.toHaveBeenCalled();
          timer.resume();
          timer.endExtendedHold();
          expect(onExtendedHoldEnd.mock.calls[0][0]).toBeCloseTo(1.5);
        }
      );

      it('pauses where the guide stopped instead of finishing the session alone', () => {
        const suspend = suspendable();
        const onSetComplete = vi.fn();
        const onSessionComplete = vi.fn();
        const timer = makeTimer(
          { ...config, repetitions: 8, targetSets: 1 },
          { onSetComplete, onSessionComplete }
        );
        timer.start();
        vi.advanceTimersByTime(6500);
        expect(timer.currentRepetition.value).toBe(2);
        suspend(3600);

        expect(timer.isPaused.value).toBe(true);
        expect(timer.pausedPhase.value).toBe('INHALE');
        expect(timer.currentRepetition.value).toBe(2);
        expect(timer.currentTime.value).toBeCloseTo(1.5, 6);
        expect(onSetComplete).not.toHaveBeenCalled();
        expect(onSessionComplete).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);

        timer.resume();
        vi.advanceTimersByTime(1500);
        expect(timer.phase.value).toBe('INHALE_HOLD');
      });

      it('leaves the time asleep out of a breath hold', () => {
        const suspend = suspendable();
        const onExtendedHoldEnd = vi.fn();
        const timer = makeTimer(
          {
            ...config,
            repetitions: 1,
            extendedHoldEnabled: true,
            extendedHoldType: 'EXHALE',
            extendedHoldMode: 'TOLERANCE',
          },
          { onExtendedHoldEnd }
        );
        timer.start();
        vi.advanceTimersByTime(6000 + 5000);
        expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');
        suspend(7200);
        expect(timer.isPaused.value).toBe(true);

        timer.resume();
        vi.advanceTimersByTime(1000);
        timer.endExtendedHold();
        expect(onExtendedHoldEnd.mock.calls[0][0]).toBeCloseTo(6, 1);
      });

      it('notices a short sleep while the guide is in view', () => {
        const suspend = suspendable();
        const timer = makeTimer({ ...config, repetitions: 20 });
        timer.start();
        suspend(20);
        expect(timer.isPaused.value).toBe(true);
        expect(timer.currentRepetition.value).toBe(1);
      });

      it('keeps going when a background tab only wakes once a minute, and when it returns', () => {
        const suspend = suspendable();
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        const timer = makeTimer({ ...config, repetitions: 40 });
        timer.start();
        suspend(60);
        expect(timer.isPaused.value).toBe(false);
        expect(timer.currentRepetition.value).toBe(11);

        hidden.mockReturnValue(false);
        suspend(60);
        expect(timer.isPaused.value).toBe(false);
        expect(timer.currentRepetition.value).toBe(21);
      });

      it('does not falsely suspend when starting visible, switching away for 30 seconds, and returning', () => {
        const suspend = suspendable();
        let isHidden = false;
        vi.spyOn(document, 'hidden', 'get').mockImplementation(() => isHidden);
        const timer = makeTimer({ ...config, repetitions: 40 });
        timer.start();

        // User leaves the tab (zero ticks fire while hidden), then returns 30 seconds later.
        isHidden = true;
        document.dispatchEvent(new Event('visibilitychange'));
        isHidden = false;
        document.dispatchEvent(new Event('visibilitychange'));
        suspend(30);

        expect(timer.isPaused.value).toBe(false);
        expect(timer.currentRepetition.value).toBe(6);
      });

      it('allows nextSet and finish to leave a paused SET_REST phase cleanly', () => {
        const timer = makeTimer({
          ...config,
          repetitions: 1,
          targetSets: 3,
          restBetweenSetsSeconds: 30,
        });
        timer.start();
        vi.advanceTimersByTime(6000);
        expect(timer.phase.value).toBe('SET_REST');
        timer.pause();
        expect(timer.phase.value).toBe('PAUSED');
        expect(timer.pausedPhase.value).toBe('SET_REST');

        timer.nextSet();
        expect(timer.isPaused.value).toBe(false);
        expect(timer.phase.value).toBe('INHALE');
        expect(timer.currentSet.value).toBe(2);

        vi.advanceTimersByTime(6000);
        expect(timer.phase.value).toBe('SET_REST');
        timer.pause();
        timer.finish();
        expect(timer.isPaused.value).toBe(false);
        expect(timer.phase.value).toBe('SESSION_COMPLETE');
      });
    });

    it('preserves phase overflow when pausing between its deadline and next tick', () => {
      const timer = makeTimer({
        ...config,
        inhaleTime: 1.25,
        exhaleTime: 1.25,
        inhaleHoldTime: 0,
        exhaleHoldTime: 0,
      });
      timer.start();
      vi.advanceTimersByTime(1275);
      timer.pause();
      vi.advanceTimersByTime(1000);
      timer.resume();
      vi.advanceTimersByTime(100);
      expect(timer.phase.value).toBe('EXHALE');
      expect(timer.currentTime.value).toBeCloseTo(1.125, 6);
    });

    it('preserves time elapsed between the last tick and pause', () => {
      const timer = makeTimer(config);
      timer.start();
      vi.advanceTimersByTime(350);
      timer.pause();
      expect(timer.currentTime.value).toBeCloseTo(1.65, 6);
      vi.advanceTimersByTime(5000);
      timer.resume();
      vi.advanceTimersByTime(100);
      expect(timer.currentTime.value).toBeCloseTo(1.55, 6);
    });

    it('ignores wall clock changes during a running phase', () => {
      const timer = makeTimer(config);
      timer.start();
      vi.advanceTimersByTime(500);
      vi.setSystemTime(Date.now() + 60000);
      vi.advanceTimersByTime(100);
      expect(timer.phase.value).toBe('INHALE');
      expect(timer.currentTime.value).toBeCloseTo(1.4, 6);
    });

    it('does not restart background ticks when resuming between sets', () => {
      const timer = makeTimer(config);
      timer.start();
      vi.advanceTimersByTime(13000);
      expect(timer.phase.value).toBe('SET_COMPLETE');
      timer.pause();
      timer.resume();
      expect(timer.phase.value).toBe('SET_COMPLETE');
      expect(vi.getTimerCount()).toBe(0);
      timer.nextSet();
      vi.advanceTimersByTime(2000);
      expect(timer.phase.value).toBe('INHALE_HOLD');
    });

    it('does not leave a deferred transition at the phase deadline', () => {
      const timer = makeTimer(config);
      timer.start();
      vi.advanceTimersByTime(2000);
      timer.stop();
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('Extended Hold Features', () => {
    it('should handle extended hold in tolerance mode', () => {
      config.extendedHoldEnabled = true;
      config.extendedHoldType = 'EXHALE';
      config.extendedHoldMode = 'TOLERANCE';
      config.repetitions = 1;

      const onExtendedHoldStart = vi.fn();
      const timer = makeTimer(config, { onExtendedHoldStart });

      timer.start();
      vi.advanceTimersByTime(6500); // Complete one rep with buffer

      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');
      expect(onExtendedHoldStart).toHaveBeenCalledWith('EXHALE', expect.any(Object));

      vi.advanceTimersByTime(5000);
      expect(timer.extendedHoldElapsed.value).toBe(5.5);
    });

    it('should complete set after all repetitions', () => {
      const onSetComplete = vi.fn();
      const timer = makeTimer(config, { onSetComplete });

      timer.start();
      vi.advanceTimersByTime(13000); // 2 full cycles with buffer

      expect(onSetComplete).toHaveBeenCalledWith(1, expect.any(Object));
      expect(timer.phase.value).toBe('SET_COMPLETE');
    });

    it('should handle recovery breath correctly (Cyclic Hyperventilation style)', () => {
      config.extendedHoldEnabled = true;
      config.extendedHoldType = 'EXHALE';
      config.secondExtendedHoldEnabled = true;
      config.secondExtendedHoldType = 'INHALE';
      config.repetitions = 1;

      const timer = makeTimer(config);
      timer.start();

      vi.advanceTimersByTime(6500);

      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');

      timer.endExtendedHold();

      expect(timer.phase.value).toBe('INHALE');
      expect(timer.state.value.isRecoveryBreath).toBe(true);

      vi.advanceTimersByTime(2100);

      expect(timer.phase.value).toBe('EXTENDED_INHALE_HOLD');
      expect(timer.state.value.isRecoveryBreath).toBe(false);
    });

    it('reports elapsed duration when a timed extended hold completes', () => {
      const onExtendedHoldEnd = vi.fn();
      config.extendedHoldEnabled = true;
      config.extendedHoldMode = 'TIMED';
      config.extendedHoldDuration = 5;
      config.repetitions = 1;

      const timer = makeTimer(config, { onExtendedHoldEnd });
      timer.start();

      vi.advanceTimersByTime(6500);
      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');

      vi.advanceTimersByTime(5100);

      expect(onExtendedHoldEnd).toHaveBeenCalledExactlyOnceWith(5, 'EXHALE', expect.any(Object));
      expect(timer.extendedHoldElapsed.value).toBe(5);
      expect(timer.phase.value).toBe('SET_COMPLETE');
    });

    it('starts recovery inhale before first EXTENDED_INHALE_HOLD', () => {
      const onExtendedHoldStart = vi.fn();
      config.extendedHoldEnabled = true;
      config.extendedHoldType = 'INHALE';
      config.extendedHoldMode = 'TIMED';
      config.extendedHoldDuration = 5;
      config.repetitions = 1;
      config.inhaleHoldTime = 0;
      config.exhaleHoldTime = 0;

      const timer = makeTimer(config, { onExtendedHoldStart });
      timer.start();

      vi.advanceTimersByTime(4500);

      expect(timer.phase.value).toBe('INHALE');
      expect(timer.state.value.isRecoveryBreath).toBe(true);
      expect(onExtendedHoldStart).not.toHaveBeenCalled();

      vi.advanceTimersByTime(2100);
      expect(timer.phase.value).toBe('EXTENDED_INHALE_HOLD');
      expect(timer.state.value.isRecoveryBreath).toBe(false);
      expect(onExtendedHoldStart).toHaveBeenCalledTimes(1);
      expect(onExtendedHoldStart).toHaveBeenCalledWith(
        'INHALE',
        expect.objectContaining({
          phase: 'EXTENDED_INHALE_HOLD',
        })
      );
    });

    it('starts recovery exhale before second EXTENDED_EXHALE_HOLD after INHALE extended hold', () => {
      config.extendedHoldEnabled = true;
      config.extendedHoldType = 'INHALE';
      config.extendedHoldMode = 'TIMED';
      config.extendedHoldDuration = 5;
      config.secondExtendedHoldEnabled = true;
      config.secondExtendedHoldType = 'EXHALE';
      config.secondExtendedHoldMode = 'TIMED';
      config.secondExtendedHoldDuration = 10;
      config.inhaleHoldTime = 0;
      config.exhaleHoldTime = 0;
      config.repetitions = 1;

      const timer = makeTimer(config);

      timer.start();

      vi.advanceTimersByTime(4500); // inhale(2s) + exhale(2s) + buffer
      expect(timer.phase.value).toBe('INHALE');
      expect(timer.state.value.isRecoveryBreath).toBe(true);

      vi.advanceTimersByTime(2100);
      expect(timer.phase.value).toBe('EXTENDED_INHALE_HOLD');

      timer.endExtendedHold();
      expect(timer.phase.value).toBe('EXHALE');
      expect(timer.state.value.isRecoveryExhale).toBe(true);

      vi.advanceTimersByTime(2100);
      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');
    });

    it.each([
      ['EXHALE', 'INHALE', 3.5, 'isRecoveryBreath'],
      ['INHALE', 'EXHALE', 4, 'isRecoveryExhale'],
    ] as const)(
      'recovers after releasing a timed %s hold early before %s',
      (first, second, duration, recovery) => {
        const onExtendedHoldEnd = vi.fn();
        const timer = makeTimer(
          {
            ...oneBreath(2, 2),
            extendedHoldEnabled: true,
            extendedHoldMode: 'TIMED',
            extendedHoldType: first,
            extendedHoldDuration: 10,
            secondExtendedHoldEnabled: true,
            secondExtendedHoldType: second,
            soundEnabled: false,
          },
          { onExtendedHoldEnd }
        );

        timer.start();
        timer.skipPhase();
        timer.skipPhase();
        if (first === 'INHALE') timer.skipPhase();
        expect(timer.phase.value).toBe(`EXTENDED_${first}_HOLD`);
        vi.advanceTimersByTime(duration * 1000);
        timer.endExtendedHold();
        expect(onExtendedHoldEnd).toHaveBeenCalledExactlyOnceWith(
          duration,
          first,
          expect.objectContaining({ isFirstExtendedHold: true })
        );
        expect(timer.state.value.isFirstExtendedHold).toBe(false);
        expect(timer.state.value[recovery]).toBe(true);
        expect(timer.phase.value).toBe(second);
      }
    );

    it.each([true, false])(
      'ignores a release during inhale with extended holds enabled=%s',
      (extendedHoldEnabled) => {
        const onExtendedHoldEnd = vi.fn();
        const timer = makeTimer(
          {
            ...oneBreath(2, 2),
            extendedHoldEnabled,
            extendedHoldMode: 'TIMED',
            extendedHoldDuration: 10,
            soundEnabled: false,
          },
          { onExtendedHoldEnd }
        );
        timer.start();
        timer.endExtendedHold();
        expect(onExtendedHoldEnd).not.toHaveBeenCalled();
        expect(timer.phase.value).toBe('INHALE');
      }
    );
  });

  describe('Session Management', () => {
    it('should handle session completion with target sets', () => {
      config.targetSets = 2;
      config.repetitions = 1;

      const timer = makeTimer(config);
      timer.start();

      vi.advanceTimersByTime(6500); // Cycle complete
      expect(timer.phase.value).toBe('SET_COMPLETE');
      expect(timer.currentSet.value).toBe(1);

      timer.nextSet();
      expect(timer.phase.value).toBe('INHALE');

      vi.advanceTimersByTime(6500); // Cycle complete

      expect(timer.phase.value).toBe('SESSION_COMPLETE');
    });

    it('should correctly reset state on stop', () => {
      const timer = makeTimer(config);
      timer.start();
      vi.advanceTimersByTime(2000);
      timer.pause();

      timer.stop();

      expect(timer.phase.value).toBe('IDLE');
      expect(timer.currentTime.value).toBe(0);
      expect(timer.currentRepetition.value).toBe(0);
      expect(timer.currentSet.value).toBe(0);
      expect(timer.isPaused.value).toBe(false);
      expect(timer.isRunning.value).toBe(false);
    });

    it('completes session when targetSets is 1', () => {
      const shortConfig = {
        ...oneBreath(),
        targetSets: 1,
        extendedHoldEnabled: false,
      };

      const onSessionComplete = vi.fn();
      const timer = makeTimer(shortConfig, { onSessionComplete });

      timer.start();

      vi.advanceTimersByTime(2500);

      expect(onSessionComplete).toHaveBeenCalled();
      expect(timer.phase.value).toBe('SESSION_COMPLETE');
    });
  });

  describe('Advanced Modes', () => {
    it('follows a tolerance exhale with a recovery breath and a 15s inhale hold', () => {
      const onExtendedHoldEnd = vi.fn();
      const timer = makeTimer(
        {
          ...oneBreath(2, 2),
          extendedHoldEnabled: true,
          extendedHoldMode: 'TOLERANCE',
          extendedHoldType: 'EXHALE',
          secondExtendedHoldEnabled: true,
          secondExtendedHoldType: 'INHALE',
          secondExtendedHoldMode: 'TIMED',
          secondExtendedHoldDuration: 15,
        },
        { onExtendedHoldEnd }
      );
      timer.start();
      vi.advanceTimersByTime(4200);
      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');
      expect(timer.currentTime.value).toBe(0.2);
      timer.endExtendedHold();
      expect(timer.phase.value).toBe('INHALE');
      expect(timer.state.value.isRecoveryBreath).toBe(true);
      vi.advanceTimersByTime(2000);
      expect(timer.phase.value).toBe('EXTENDED_INHALE_HOLD');
      expect(timer.currentTime.value).toBe(15);
      vi.advanceTimersByTime(15000);
      expect(timer.phase.value).toBe('SET_COMPLETE');
      expect(onExtendedHoldEnd.mock.calls.map(([duration, type]) => [duration, type])).toEqual([
        [0.2, 'EXHALE'],
        [15, 'INHALE'],
      ]);
    });

    it('recovery breath flag causes startExtendedHold when INHALE transitions', () => {
      const recConfig: BreathingConfig = {
        ...oneBreath(1, 2),
        extendedHoldEnabled: true,
        extendedHoldType: 'INHALE',
      };

      const timer = makeTimer(recConfig);

      timer.start();
      expect(timer.phase.value).toBe('INHALE');

      timer.skipPhase();
      timer.skipPhase();
      expect(timer.phase.value).toBe('INHALE');
      expect(timer.state.value.isRecoveryBreath).toBe(true);
      timer.skipPhase();
      expect(timer.phase.value).toBe('EXTENDED_INHALE_HOLD');
      expect(timer.state.value.isRecoveryBreath).toBe(false);
    });

    it('skipPhase ends tolerance extended hold', () => {
      const baseConfig: BreathingConfig = {
        ...oneBreath(),
        extendedHoldEnabled: true,
        extendedHoldMode: 'TOLERANCE',
        extendedHoldType: 'EXHALE',
        soundEnabled: false,
      };
      const onExtendedHoldEnd = vi.fn();
      const timer = makeTimer(baseConfig, { onExtendedHoldEnd });

      timer.start();
      timer.skipPhase();
      timer.skipPhase();
      vi.advanceTimersByTime(4050);
      timer.skipPhase();
      expect(onExtendedHoldEnd).toHaveBeenCalledExactlyOnceWith(4.05, 'EXHALE', expect.any(Object));
      expect(timer.phase.value).toBe('SET_COMPLETE');
    });

    it('pauses and resumes tolerance extended hold without time jump', () => {
      const baseConfig: BreathingConfig = {
        ...oneBreath(),
        extendedHoldEnabled: true,
        extendedHoldMode: 'TOLERANCE',
        extendedHoldType: 'EXHALE',
      };

      const timer = makeTimer(baseConfig);
      timer.start();

      vi.advanceTimersByTime(2500);
      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');

      vi.advanceTimersByTime(1500);
      const elapsedBeforePause = timer.extendedHoldElapsed.value;

      timer.pause();
      vi.advanceTimersByTime(3000);

      timer.resume();
      vi.advanceTimersByTime(1000);

      expect(timer.extendedHoldElapsed.value).toBe(elapsedBeforePause + 1);
    });

    it('increments extendedHoldElapsed for second (non-first) tolerance mode', () => {
      config.extendedHoldEnabled = true;
      config.extendedHoldType = 'EXHALE';
      config.extendedHoldMode = 'TIMED';
      config.extendedHoldDuration = 3;
      config.secondExtendedHoldEnabled = true;
      config.secondExtendedHoldType = 'EXHALE';
      config.secondExtendedHoldMode = 'TOLERANCE';
      config.inhaleHoldTime = 0;
      config.exhaleHoldTime = 0;
      config.repetitions = 1;

      const timer = makeTimer(config);
      timer.start();

      // Inhale (2s) + exhale (2s) + timed hold (3s) leaves 0.4s in the second hold.
      vi.advanceTimersByTime(7400);

      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');
      expect(timer.isFirstExtendedHold.value).toBe(false);

      expect(timer.extendedHoldElapsed.value).toBe(0.4);
      vi.advanceTimersByTime(500);
      expect(timer.extendedHoldElapsed.value).toBe(0.9);
    });

    it('starts second EXHALE extended hold (else branch) when first was EXHALE', () => {
      config.extendedHoldEnabled = true;
      config.extendedHoldType = 'EXHALE';
      config.extendedHoldMode = 'TIMED';
      config.extendedHoldDuration = 3;
      config.secondExtendedHoldEnabled = true;
      config.secondExtendedHoldType = 'EXHALE';
      config.secondExtendedHoldMode = 'TIMED';
      config.secondExtendedHoldDuration = 5;
      config.inhaleTime = 4;
      config.inhaleHoldTime = 0;
      config.exhaleHoldTime = 0;
      config.repetitions = 1;

      const timer = makeTimer(config);
      timer.start();

      vi.advanceTimersByTime(6500);
      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');

      timer.endExtendedHold();
      expect(timer.isFirstExtendedHold.value).toBe(false);
      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');
      expect(timer.currentTime.value).toBe(5);
    });
  });

  describe('Sound Handling', () => {
    it.each(['IDLE', 'SESSION_COMPLETE'] as const)('plays no extra cue on entering %s', (phase) => {
      const cue = vi.spyOn(soundService, 'playPhaseCue').mockImplementation(() => {});
      const timer = makeTimer({ ...oneBreath(), targetSets: 1, soundEnabled: true });
      timer.start();
      expect(cue).toHaveBeenCalledOnce();
      if (phase === 'IDLE') {
        timer.stop();
      } else {
        vi.advanceTimersByTime(1000);
        expect(timer.phase.value).toBe('EXHALE');
        expect(cue).toHaveBeenCalledTimes(2);
        vi.advanceTimersByTime(1000);
      }
      expect(timer.phase.value).toBe(phase);
      expect(cue).toHaveBeenCalledTimes(phase === 'IDLE' ? 1 : 2);
    });

    it('plays clicks at the countdown boundaries shown on screen', () => {
      const click = vi.spyOn(soundService, 'playClick').mockImplementation(() => {});
      const timer = makeTimer({ ...config, inhaleTime: 3 });
      timer.start();
      vi.advanceTimersByTime(900);
      expect(timer.displayTime.value).toBe('3');
      expect(click).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(timer.displayTime.value).toBe('2');
      expect(click).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1000);
      expect(timer.displayTime.value).toBe('1');
      expect(click).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(1000);
      expect(timer.phase.value).toBe('INHALE_HOLD');
      expect(click).toHaveBeenCalledTimes(3);
    });

    it('keeps one-second clicks through fractional phase changes and marks the boundary separately', () => {
      const click = vi.spyOn(soundService, 'playClick').mockImplementation(() => {});
      const cue = vi.spyOn(soundService, 'playPhaseCue').mockImplementation(() => {});
      const phaseTimes: number[] = [];
      const start = performance.now();
      const timer = makeTimer(
        { ...config, inhaleTime: 2.5, inhaleHoldTime: 0 },
        { onPhaseChange: () => phaseTimes.push(performance.now() - start) }
      );
      timer.start();
      vi.advanceTimersByTime(999);
      expect(click).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1501);
      expect(click).toHaveBeenCalledTimes(2);
      expect(phaseTimes).toEqual([0, 2500]);
      expect(cue).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(500);
      expect(click).toHaveBeenCalledTimes(3);
    });
  });

  describe('Computed Properties & Edge Cases', () => {
    it('breathingScale returns expected values for EXHALE_HOLD, SESSION_COMPLETE, and IDLE', () => {
      config.inhaleHoldTime = 0;
      config.repetitions = 1;
      config.targetSets = 1;

      const timer = makeTimer(config);

      config.exhaleHoldTime = 2;
      timer.start();
      vi.advanceTimersByTime(4000);
      expect(timer.phase.value).toBe('EXHALE_HOLD');
      expect(timer.breathingScale.value).toBeCloseTo(0.6, 3);

      vi.advanceTimersByTime(2100);
      expect(timer.phase.value).toBe('SESSION_COMPLETE');
      expect(timer.breathingScale.value).toBe(1);

      timer.stop();
      expect(timer.breathingScale.value).toBeCloseTo(0.8, 3);
    });

    it('endExtendedHold includes elapsed time since the last tick', () => {
      const onExtendedHoldEnd = vi.fn();
      const baseConfig: BreathingConfig = {
        ...oneBreath(),
        extendedHoldEnabled: true,
        extendedHoldMode: 'TOLERANCE',
        extendedHoldType: 'EXHALE',
        secondExtendedHoldEnabled: true,
        soundEnabled: false,
      };
      const timer = makeTimer(baseConfig, { onExtendedHoldEnd });

      timer.start();
      timer.skipPhase();
      timer.skipPhase();
      expect(timer.phase.value).toBe('EXTENDED_EXHALE_HOLD');
      vi.advanceTimersByTime(5250);

      timer.endExtendedHold();

      expect(onExtendedHoldEnd).toHaveBeenCalled();
      // Include the 50 ms since the last display update.
      const calledWith = onExtendedHoldEnd.mock.calls[0][0];
      expect(calledWith).toBeCloseTo(5.25, 6);
    });

    it('nextSet does nothing when not on SET_COMPLETE', () => {
      const timer = makeTimer(oneBreath(3, 2));
      timer.start();
      expect(timer.currentSet.value).toBe(1);

      timer.nextSet();
      expect(timer.currentSet.value).toBe(1);
    });

    it('skipPhase is a no-op when paused', () => {
      const pauseConfig = {
        ...DEFAULT_BREATHING_CONFIG,
        inhaleTime: 3,
        exhaleTime: 2,
        inhaleHoldTime: 0,
        exhaleHoldTime: 0,
        repetitions: 1,
      };

      const timer = makeTimer(pauseConfig);
      timer.start();
      timer.pause();
      expect(timer.phase.value).toBe('PAUSED');

      timer.skipPhase();
      expect(timer.phase.value).toBe('PAUSED');
    });

    it('skipPhase advances phase immediately from INHALE to EXHALE (no inhale hold)', () => {
      const skipConfig = { ...oneBreath(2, 2), soundEnabled: false };
      const timer = makeTimer(skipConfig);
      timer.start();

      expect(timer.phase.value).toBe('INHALE');

      timer.skipPhase();

      expect(timer.phase.value).toBe('EXHALE');
      expect(timer.currentTime.value).toBe(skipConfig.exhaleTime);
    });

    it('removes the visibility handler and stops ticking on component unmount', () => {
      const onPhaseChange = vi.fn();
      const add = vi.spyOn(document, 'addEventListener');
      const remove = vi.spyOn(document, 'removeEventListener');
      const wrapper = mount(
        defineComponent({
          setup() {
            const timer = useBreathingTimer(oneBreath(4, 2), { onPhaseChange });
            return { start: timer.start };
          },
          template: '<div />',
        })
      );
      const before = vi.getTimerCount();
      wrapper.vm.start();
      const listener = add.mock.calls.find(([type]) => type === 'visibilitychange')?.[1];
      expect(listener).toBeTypeOf('function');
      expect(vi.getTimerCount()).toBe(before + 1);
      wrapper.unmount();
      expect(remove).toHaveBeenCalledWith('visibilitychange', listener);
      expect(vi.getTimerCount()).toBe(before);
      vi.advanceTimersByTime(5000);
      expect(onPhaseChange).toHaveBeenCalledExactlyOnceWith('INHALE', expect.any(Object));
    });

    it('should not start if already running', () => {
      const onPhaseChangeMock = vi.fn();
      const timer = makeTimer(config, { onPhaseChange: onPhaseChangeMock });

      timer.start();
      timer.start();

      expect(onPhaseChangeMock).toHaveBeenCalledOnce();
      expect(timer.isRunning.value).toBe(true);
    });

    it('clears the paused phase on stop and ignores later resume attempts', () => {
      const timer = makeTimer(config);
      timer.start();
      timer.pause();
      expect(timer.pausedPhase.value).toBe('INHALE');
      timer.stop();
      expect(timer.pausedPhase.value).toBeNull();
      timer.resume();
      expect(timer.phase.value).toBe('IDLE');
      expect(timer.isRunning.value).toBe(false);
    });
  });
});
