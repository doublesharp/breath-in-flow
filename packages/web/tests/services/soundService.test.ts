import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let soundService: typeof import('@/services/soundService').soundService;

class FakeNode {
  public connects: unknown[] = [];
  public disconnect = vi.fn();
  constructor(public ctx: FakeAudioContext) {}
  connect(node: unknown) {
    this.connects.push(node);
    return node;
  }
}

class FakeOscillator extends FakeNode {
  public frequency = {
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
  public type = 'sine';
  public started = false;
  public stopped = false;
  public stoppedAt: number | undefined;
  public onended: (() => void) | null = null;
  start(_t?: number) {
    this.started = true;
    this.ctx._started.push(this);
  }
  stop(t?: number) {
    this.stoppedAt = t;
    this.stopped = true;
    this.ctx._stopped.push(this);
  }
}

class FakeGain extends FakeNode {
  public gain = {
    value: 1,
    cancelScheduledValues: vi.fn(),
    setTargetAtTime: vi.fn(),
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
}

class FakeBufferSource extends FakeNode {
  public onended: (() => void) | null = null;
  public buffer: AudioBuffer | null = null;
  public started = false;
  public stopped = false;
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
  }
}

class FakeFilter extends FakeNode {
  public type = 'lowpass';
  public frequency = { value: 0 };
  public Q = { value: 0 };
}

class FakeAudioContext {
  static instances: FakeAudioContext[] = [];
  public currentTime = 100;
  public state: AudioContextState = 'running';
  public destination = {};
  public sampleRate = 44100;
  public _oscillators: FakeOscillator[] = [];
  public _gains: FakeGain[] = [];
  public _bufferSources: FakeBufferSource[] = [];
  public _filters: FakeFilter[] = [];
  public _shapers: Array<{
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    curve: Float32Array | null;
  }> = [];
  public _started: FakeOscillator[] = [];
  public _stopped: FakeOscillator[] = [];
  public _delays: Array<{ connect: ReturnType<typeof vi.fn>; delayTime: { value: number } }> = [];

  constructor() {
    FakeAudioContext.instances.push(this);
  }

  createOscillator() {
    const o = new FakeOscillator(this);
    this._oscillators.push(o);
    return o as unknown as OscillatorNode;
  }

  createGain() {
    const g = new FakeGain(this);
    this._gains.push(g);
    return g as unknown as GainNode;
  }

  createBuffer(channels: number, length: number, sampleRate: number) {
    return {
      getChannelData: (_channel: number) => new Float32Array(length),
      length,
      sampleRate,
      numberOfChannels: channels,
      duration: length / sampleRate,
    } as AudioBuffer;
  }

  createBufferSource() {
    const bs = new FakeBufferSource(this);
    this._bufferSources.push(bs);
    return bs as unknown as AudioBufferSourceNode;
  }

  createBiquadFilter() {
    const f = new FakeFilter(this);
    this._filters.push(f);
    return f as unknown as BiquadFilterNode;
  }

  createWaveShaper() {
    const shaper = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      curve: null,
    };
    this._shapers.push(shaper);
    return shaper as unknown as WaveShaperNode;
  }

  createDelay() {
    const delay = { connect: vi.fn(), delayTime: { value: 0 } };
    this._delays.push(delay);
    return delay as unknown as DelayNode;
  }

  resume = vi.fn(async () => {
    this.state = 'running';
  });
}

function deferredResume(context: FakeAudioContext) {
  let resume!: () => void;
  context.resume.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resume = () => {
          context.state = 'running';
          resolve();
        };
      })
  );
  return () => resume();
}

describe('soundService', () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ soundService } = await import('@/services/soundService'));
    vi.stubGlobal('AudioContext', FakeAudioContext);
    FakeAudioContext.instances = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(['rain', 'ocean', 'tones'] as const)(
    'controls %s independently of the beat and stops every source',
    (kind) => {
      const music = soundService.startAmbience(kind, 60)!;
      const ctx = FakeAudioContext.instances[0];
      const master = ctx._gains[0];
      const sources = [...ctx._oscillators, ...ctx._bufferSources];
      expect(sources.length).toBe(kind === 'tones' ? 3 : 2);
      expect(sources.every((source) => source.started && !source.stopped)).toBe(true);
      const limit = { rain: 0.32, ocean: 0.55, tones: 0.045 }[kind];
      expect(master.gain.setTargetAtTime).toHaveBeenCalledExactlyOnceWith(
        0.6 * limit,
        ctx.currentTime,
        0.06
      );
      music.setVolume(0);
      expect(master.gain.setTargetAtTime).toHaveBeenLastCalledWith(
        0,
        ctx.currentTime,
        expect.any(Number)
      );
      music.stop();
      expect(sources.every((source) => source.stopped)).toBe(true);
      ctx._oscillators[0].onended?.();
      expect(master.disconnect).toHaveBeenCalledOnce();
    }
  );

  it.each(['water', 'wind', 'chimes'] as const)(
    '%s produces no DC at silent input and releases its nodes',
    (theme) => {
      soundService.setEnabled(true);
      soundService.setTheme(theme);
      soundService.playClick();
      const ctx = FakeAudioContext.instances[0];
      const shaper = ctx._shapers[0];
      const curve = shaper.curve!;
      // Web Audio interpolates zero input at (length - 1) / 2, not length / 2.
      const middle = (curve.length - 1) / 2;
      const atZero = (curve[Math.floor(middle)] + curve[Math.ceil(middle)]) / 2;
      expect(Math.abs(atZero)).toBeLessThan(1e-12);
      const source = theme === 'wind' ? ctx._bufferSources[0] : ctx._oscillators[0];
      expect(source.onended).toBeTypeOf('function');
      source.onended!();
      expect(source.disconnect).toHaveBeenCalledOnce();
      expect(ctx._gains[0].disconnect).toHaveBeenCalledOnce();
      expect(shaper.disconnect).toHaveBeenCalledOnce();
      if (theme === 'wind') {
        expect(ctx._oscillators[0].disconnect).toHaveBeenCalledOnce();
        expect(ctx._filters[0].disconnect).toHaveBeenCalledOnce();
        expect(ctx._gains[1].disconnect).toHaveBeenCalledOnce();
      }
    }
  );

  it('releases every beat and chime note, so a long practice does not build up nodes', async () => {
    soundService.setEnabled(true);
    for (const theme of ['wood', 'subtle'] as const) {
      soundService.setTheme(theme);
      soundService.playClick();
    }
    soundService.playCompletionChime();
    await Promise.resolve();
    const { _oscillators: sources } = FakeAudioContext.instances[0];
    expect(sources).toHaveLength(5);
    for (const source of sources) {
      const envelope = source.connects[0] as FakeGain;
      source.onended?.();
      expect(source.disconnect).toHaveBeenCalledOnce();
      expect(envelope.disconnect).toHaveBeenCalledOnce();
    }
  });

  it('reuses one burst of noise for every wind beat', () => {
    soundService.setTheme('wind');
    soundService.setEnabled(true);
    const context = FakeAudioContext.instances[0];
    const createBuffer = vi.spyOn(context, 'createBuffer');
    for (let beat = 0; beat < 60; beat++) soundService.playClick();
    expect(context._bufferSources).toHaveLength(60);
    expect(createBuffer).toHaveBeenCalledOnce();
  });

  it.each(['wood', 'water'] as const)(
    'does not create a context for disabled %s beats',
    (theme) => {
      soundService.setTheme(theme);
      soundService.playClick();
      expect(FakeAudioContext.instances).toHaveLength(0);
    }
  );

  it('allows practice to continue without audio and retries after a constructor failure', () => {
    vi.stubGlobal(
      'AudioContext',
      class {
        constructor() {
          throw new Error('Audio device unavailable');
        }
      }
    );
    expect(soundService.unlock()).toBeNull();
    soundService.setEnabled(true);
    soundService.playClick();
    expect(soundService.startAmbience('rain', 40)).toBeUndefined();
    soundService.playCompletionChime();
    vi.stubGlobal('AudioContext', FakeAudioContext);
    soundService.playClick();
    expect(FakeAudioContext.instances).toHaveLength(1);
    expect(FakeAudioContext.instances[0]._started).toHaveLength(1);
  });

  it('gives the default beat a rounded onset and a low pure tone', () => {
    soundService.setEnabled(true);
    soundService.playClick();

    const ctx = FakeAudioContext.instances[0];
    const [tone] = ctx._started;
    expect(tone.type).toBe('sine');
    expect(tone.frequency.value).toBe(240);

    const envelope = ctx._gains[0].gain;
    expect(envelope.setValueAtTime).toHaveBeenCalledWith(0, ctx.currentTime);
    const [peak, attackEnd] = envelope.linearRampToValueAtTime.mock.calls[0];
    expect(peak).toBeGreaterThanOrEqual(0.3);
    expect(peak).toBeLessThanOrEqual(0.45);
    expect(attackEnd - ctx.currentTime).toBeGreaterThanOrEqual(0.015);
    expect(attackEnd - ctx.currentTime).toBeLessThanOrEqual(0.03);
    expect(envelope.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      0.0001,
      ctx.currentTime + 0.1
    );
    expect(tone.stoppedAt).toBeGreaterThanOrEqual(
      envelope.exponentialRampToValueAtTime.mock.calls[0][1]
    );
  });

  it('plays a distinct phase tone only when the metronome is enabled', () => {
    soundService.playPhaseCue();
    expect(FakeAudioContext.instances).toHaveLength(0);
    soundService.setEnabled(true);
    soundService.playClick();
    soundService.playPhaseCue();
    const ctx = FakeAudioContext.instances[0];
    const [beat, phase] = ctx._started;
    expect(phase.frequency.value).toBeGreaterThan(beat.frequency.value);
    expect(phase.onended).toBeTypeOf('function');
    phase.onended!();
    expect(phase.disconnect).toHaveBeenCalledOnce();
  });

  it.each(['wood', 'water', 'wind', 'chimes'] as const)(
    'mixes the %s beat directly into the output alongside the quieter reverb',
    (theme) => {
      soundService.setTheme(theme);
      soundService.setEnabled(true);
      soundService.playClick();

      const ctx = FakeAudioContext.instances[0];
      const [direct, reverb] = ctx._gains.filter((node) => node.connects.includes(ctx.destination));
      expect(direct.gain.value).toBe(0.7);
      expect(reverb.gain.value).toBe(0.35);
      const [delay] = ctx._delays;
      expect(direct.connects).toContain(delay);
      expect(delay.delayTime.value).toBe(0.12);
      expect(delay.connect).toHaveBeenCalledWith(reverb);
      const [envelope] = ctx._gains;
      const source = theme === 'wind' ? ctx._filters[0] : ctx._started[0];
      expect(source.connects[0]).toBe(envelope);
      if (theme === 'wood') {
        expect(envelope.connects[0]).toBe(direct);
      } else {
        const [shaper] = ctx._shapers;
        expect(shaper.curve).toBeInstanceOf(Float32Array);
        expect(envelope.connects[0]).toBe(shaper);
        expect(shaper.connect).toHaveBeenCalledExactlyOnceWith(direct);
      }
    }
  );

  it('switches between distinct clicks without resetting playback', () => {
    soundService.setEnabled(true);
    const [ctx] = FakeAudioContext.instances;
    for (const theme of ['water', 'wind', 'subtle', 'chimes'] as const) {
      soundService.setTheme(theme);
      soundService.playClick();
    }
    expect(ctx._started).toHaveLength(4);
    const [water, wind, subtle, chimes] = ctx._started;
    expect(water.type).toBe('sine');
    expect(water.frequency.setValueAtTime).toHaveBeenCalledWith(650, ctx.currentTime);
    expect(water.frequency.exponentialRampToValueAtTime).toHaveBeenCalledWith(
      552.5,
      ctx.currentTime + 0.06
    );
    expect(wind.frequency.value).toBe(500);
    expect(ctx._bufferSources).toHaveLength(1);
    expect(ctx._bufferSources[0].started).toBe(true);
    expect(ctx._bufferSources[0].connects[0]).toMatchObject({
      type: 'bandpass',
      frequency: { value: 1400 },
    });
    expect(subtle.frequency.value).toBe(660);
    expect((subtle.connects[0] as FakeGain).connects[0]).toBe(ctx.destination);
    expect(chimes.type).toBe('triangle');
    expect(chimes.frequency.value).toBe(1200);
  });

  it.each(['playClick', 'playPhaseCue'] as const)(
    'cancels a pending %s when sound is disabled and re-enabled',
    async (play) => {
      soundService.setEnabled(true);
      const context = FakeAudioContext.instances[0];
      context.state = 'suspended';
      const resume = deferredResume(context);
      soundService[play]();
      soundService.setEnabled(false);
      context.state = 'running';
      soundService.setEnabled(true);
      resume();
      await Promise.resolve();
      expect(context._started).toHaveLength(0);
    }
  );

  it('does not create another persistent reverb graph for each beat', () => {
    soundService.setEnabled(true);
    const context = FakeAudioContext.instances[0];
    const createDelay = vi.spyOn(context, 'createDelay');
    for (let second = 0; second < 60; second++) {
      context.currentTime += 1;
      soundService.playClick();
    }
    expect(context._started).toHaveLength(60);
    expect(createDelay).toHaveBeenCalledTimes(1);
    expect(context._filters).toHaveLength(1);
  });

  it('plays the full three-note completion chime even when click sounds are disabled', async () => {
    soundService.playCompletionChime();
    await Promise.resolve();

    expect(FakeAudioContext.instances).toHaveLength(1);
    const ctx = FakeAudioContext.instances[0];
    expect(ctx._oscillators.map((oscillator) => oscillator.frequency.value)).toEqual([
      523, 659, 784,
    ]);
    expect(ctx._started).toHaveLength(3);
    expect(ctx._stopped).toHaveLength(3);
    expect(ctx._gains).toHaveLength(3);
  });

  it.each(['suspended', 'interrupted'] as const)(
    'resumes a context that is %s before scheduling the completion chime',
    async (state) => {
      soundService.unlock();
      const [context] = FakeAudioContext.instances;
      context.state = state;

      soundService.playCompletionChime();
      await Promise.resolve();

      expect(context.resume).toHaveBeenCalledOnce();
      expect(context._started).toHaveLength(3);
    }
  );

  it.each([
    ['suspended', 'playClick', 240],
    ['interrupted', 'playPhaseCue', 880],
  ] as const)('waits for a %s context before %s', async (state, play, frequency) => {
    soundService.setEnabled(true);
    const [context] = FakeAudioContext.instances;
    context.state = state;
    const resume = deferredResume(context);
    soundService[play]();
    expect(context.resume).toHaveBeenCalledOnce();
    expect(context._started).toHaveLength(0);
    resume();
    await Promise.resolve();
    expect(context._started.map((osc) => osc.frequency.value)).toEqual([frequency]);
  });

  it('brings a soundscape back after an interruption while the beat is off', () => {
    soundService.unlock();
    const [context] = FakeAudioContext.instances;
    context.state = 'interrupted';

    soundService.startAmbience('tones', 35);

    expect(context.resume).toHaveBeenCalledOnce();
    expect(context._started).toHaveLength(3);
  });

  it('unlocks audio without turning the beat on or leaking a refused resume', async () => {
    soundService.unlock();
    const [context] = FakeAudioContext.instances;
    context.state = 'suspended';
    const resume = context.resume.mockRejectedValue(new Error('No tap yet'));

    soundService.unlock();
    expect(resume).toHaveBeenCalledOnce();
    await new Promise((resolve) => setTimeout(resolve, 0));
    soundService.playClick();
    expect(context._started).toHaveLength(0);
  });

  it('handles a rejected completion-chime resume without an unhandled rejection', async () => {
    soundService.unlock();
    const [context] = FakeAudioContext.instances;
    context.state = 'suspended';
    context.resume.mockRejectedValue(new Error('Audio is unavailable'));
    soundService.playCompletionChime();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(context._started).toHaveLength(0);
  });

  it('resumes a newly created suspended context on enable', () => {
    vi.stubGlobal(
      'AudioContext',
      class extends FakeAudioContext {
        state = 'suspended' as const;
      }
    );
    soundService.setEnabled(true);
    expect(FakeAudioContext.instances[0].resume).toHaveBeenCalledOnce();
  });

  it('does not play through an existing context after disabling the beat', () => {
    soundService.setEnabled(true);
    const [context] = FakeAudioContext.instances;
    soundService.setEnabled(false);
    soundService.playClick();
    expect(context._started).toHaveLength(0);
  });

  it('handles a browser without Web Audio support', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    soundService.setEnabled(true);
    expect(() => soundService.playClick()).not.toThrow();
    expect(() => soundService.playCompletionChime()).not.toThrow();
    expect(FakeAudioContext.instances).toHaveLength(0);
  });
});
