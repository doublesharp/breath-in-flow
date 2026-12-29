import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ASSESSMENT_TRIALS } from '@breath-in-flow/shared';

let ttsService: typeof import('@/services/ttsService').ttsService;

const { nativeGetVoicesMock, nativeSpeakMock, nativeStopMock } = vi.hoisted(() => ({
  nativeGetVoicesMock: vi.fn(),
  nativeSpeakMock: vi.fn(),
  nativeStopMock: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@capacitor-community/text-to-speech', () => ({
  TextToSpeech: {
    getSupportedVoices: nativeGetVoicesMock,
    speak: nativeSpeakMock,
    stop: nativeStopMock,
  },
}));

const mockVoices: SpeechSynthesisVoice[] = [
  {
    voiceURI: 'voice-en-us',
    name: 'Test EN',
    lang: 'en-US',
    localService: true,
    default: false,
  } as SpeechSynthesisVoice,
  {
    voiceURI: 'voice-es',
    name: 'Test ES',
    lang: 'es-ES',
    localService: true,
    default: false,
  } as SpeechSynthesisVoice,
];

const kokoroVoice = {
  voiceURI: 'kokoro:af_heart',
  name: 'Kokoro Heart',
  lang: 'en-US',
  localService: true,
  default: true,
};
const kokoroVoices = [
  kokoroVoice,
  { ...kokoroVoice, voiceURI: 'kokoro:af_bella', name: 'Kokoro Bella', default: false },
  { ...kokoroVoice, voiceURI: 'kokoro:am_michael', name: 'Kokoro Michael', default: false },
  {
    ...kokoroVoice,
    voiceURI: 'kokoro:bf_emma',
    name: 'Kokoro Emma',
    lang: 'en-GB',
    default: false,
  },
];

let audioInstances: Array<{
  src: string;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  currentTime: number;
  playbackRate: number;
  onerror: (() => void) | null;
}>;
const speakMock = vi.fn();
const cancelMock = vi.fn();
const getVoicesMock = vi.fn(() => mockVoices);
const addEventListenerMock = vi.fn();
const removeEventListenerMock = vi.fn();
const utteranceCtor = vi.fn(function (this: SpeechSynthesisUtterance, text: string) {
  (this as SpeechSynthesisUtterance).text = text;
});

function installSpeechSynthesis() {
  vi.stubGlobal('speechSynthesis', {
    getVoices: getVoicesMock,
    speak: speakMock,
    cancel: cancelMock,
    addEventListener: addEventListenerMock,
    removeEventListener: removeEventListenerMock,
  });
  vi.stubGlobal(
    'SpeechSynthesisUtterance',
    utteranceCtor as unknown as typeof SpeechSynthesisUtterance
  );
}

describe('ttsService', () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.resetAllMocks();
    ({ ttsService } = await import('@/services/ttsService'));
    installSpeechSynthesis();
    audioInstances = [];
    vi.stubGlobal(
      'Audio',
      vi.fn(function (src: string) {
        const audio = {
          src,
          play: vi.fn().mockResolvedValue(undefined),
          pause: vi.fn(),
          currentTime: 0,
          playbackRate: 1,
          onerror: null,
        };
        audioInstances.push(audio);
        return audio;
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('does not start clips or synthesize guidance when disabled', async () => {
    await ttsService.speak('Hold');
    await ttsService.speak('hello');
    expect(audioInstances).toHaveLength(0);
    expect(nativeSpeakMock).not.toHaveBeenCalled();
    expect(speakMock).not.toHaveBeenCalled();
  });

  it('speaks using selected voice when enabled', async () => {
    ttsService.setEnabled(true);
    await ttsService.loadVoices();
    ttsService.setVoiceByUri('voice-es');
    cancelMock.mockClear();
    await ttsService.speak('hello world');

    expect(cancelMock).toHaveBeenCalledOnce();
    expect(cancelMock).toHaveBeenCalledBefore(speakMock);
    expect(speakMock).toHaveBeenCalledOnce();
    const utterance = speakMock.mock.calls[0][0] as SpeechSynthesisUtterance;
    expect(utterance.voice?.voiceURI).toBe('voice-es');
  });

  it('prefers an English voice for fallback even when it is listed second', async () => {
    getVoicesMock.mockReturnValue([mockVoices[1], mockVoices[0]]);
    ttsService.setEnabled(true);
    await ttsService.loadVoices();
    ttsService.speak('fallback');

    const utterance = speakMock.mock.calls[0][0] as SpeechSynthesisUtterance;
    expect(utterance.voice?.voiceURI).toBe('voice-en-us');
  });

  it('returns the same de-duplicated web voice list that it caches', async () => {
    getVoicesMock.mockReturnValue([mockVoices[0], mockVoices[0], mockVoices[1]]);

    const loaded = await ttsService.loadVoices();

    expect(loaded.map((voice) => voice.voiceURI)).toEqual([
      'kokoro:af_heart',
      'kokoro:af_bella',
      'kokoro:am_michael',
      'kokoro:bf_emma',
      'voice-en-us',
      'voice-es',
    ]);
    await expect(ttsService.loadVoices()).resolves.toEqual(loaded);
    expect(getVoicesMock).toHaveBeenCalledOnce();
  });

  it('waits for asynchronously published web voices and removes its listener', async () => {
    vi.useFakeTimers();
    getVoicesMock.mockReturnValue([]);
    const pendingVoices = ttsService.loadVoices();
    const concurrent = ttsService.loadVoices();
    expect(addEventListenerMock).toHaveBeenCalledOnce();
    const handler = addEventListenerMock.mock.calls[0]?.[1] as (() => void) | undefined;
    expect(handler).toBeTypeOf('function');

    getVoicesMock.mockReturnValue(mockVoices);
    handler?.();

    await expect(pendingVoices).resolves.toEqual([...kokoroVoices, ...mockVoices]);
    await expect(concurrent).resolves.toEqual([...kokoroVoices, ...mockVoices]);
    expect(removeEventListenerMock).toHaveBeenCalledWith('voiceschanged', handler);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resolves an empty web voice list when the browser never publishes voices', async () => {
    vi.useFakeTimers();
    getVoicesMock.mockReturnValue([]);

    const pendingVoices = ttsService.loadVoices();
    await vi.advanceTimersByTimeAsync(600);

    await expect(pendingVoices).resolves.toEqual(kokoroVoices);
    expect(removeEventListenerMock).toHaveBeenCalledWith('voiceschanged', expect.any(Function));
  });

  describe('native speech', () => {
    beforeEach(() => {
      vi.stubGlobal('speechSynthesis', undefined);
      vi.stubGlobal('SpeechSynthesisUtterance', undefined);
    });

    it('loads and de-duplicates native voices when Web Speech is unavailable', async () => {
      nativeGetVoicesMock.mockResolvedValue({
        voices: [mockVoices[0], mockVoices[0], mockVoices[1]],
      });

      await expect(ttsService.loadVoices()).resolves.toEqual([...kokoroVoices, ...mockVoices]);
      expect(ttsService.hasNativeSupport()).toBe(true);
    });

    it('drops stale indices and languages on a failed refresh and restores the selected URI on retry', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      nativeGetVoicesMock
        .mockResolvedValueOnce({ voices: mockVoices })
        .mockRejectedValueOnce(new Error('native voices unavailable'))
        .mockResolvedValueOnce({ voices: [mockVoices[1], mockVoices[0]] });
      ttsService.setEnabled(true);
      ttsService.setVoiceByUri('voice-es');
      await ttsService.loadVoices();
      await expect(ttsService.loadVoices()).resolves.toEqual(kokoroVoices);
      expect(ttsService.hasNativeSupport()).toBe(false);
      expect(warn).toHaveBeenCalledOnce();
      await ttsService.speak('Test');
      expect(nativeSpeakMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ voice: undefined, lang: navigator.language })
      );

      await ttsService.loadVoices();
      await ttsService.speak('Respira');
      expect(nativeSpeakMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ voice: 0, lang: 'es-ES' })
      );
    });

    it.each([
      ['device', 999, 2],
      ['device', 1000, 1],
      ['clip fallback', 999, 2],
      ['clip fallback', 1100, 1],
    ] as const)(
      'checks the original deadline for a %s cue after %i ms of native cancellation',
      async (path, elapsed, calls) => {
        vi.useFakeTimers();
        ttsService.setEnabled(true);
        let finishSpeaking!: () => void;
        let finishStopping!: () => void;
        nativeSpeakMock.mockReturnValueOnce(
          new Promise<void>((resolve) => {
            finishSpeaking = resolve;
          })
        );
        nativeStopMock.mockReturnValueOnce(
          new Promise<void>((resolve) => {
            finishStopping = resolve;
          })
        );
        const first = ttsService.speak('Previous cue');
        const next = ttsService.speak(path === 'device' ? 'Next cue' : 'Hold', {
          targetDurationSeconds: 1,
        });
        await vi.advanceTimersByTimeAsync(200);
        if (path === 'clip fallback') audioInstances[0].onerror!();
        expect(nativeStopMock).toHaveBeenCalledOnce();
        expect(nativeSpeakMock).toHaveBeenCalledOnce();
        await vi.advanceTimersByTimeAsync(elapsed - 200);
        finishStopping();
        finishSpeaking();
        await Promise.all([first, next]);
        expect(nativeSpeakMock).toHaveBeenCalledTimes(calls);
      }
    );

    it('speaks natively with the selected voice index and language', async () => {
      nativeGetVoicesMock.mockResolvedValue({ voices: mockVoices });
      nativeSpeakMock.mockResolvedValue(undefined);
      ttsService.setEnabled(true);
      await ttsService.loadVoices();
      ttsService.setVoiceByUri('voice-es');

      await ttsService.speak('Respira suavemente', { targetDurationSeconds: 3 });

      expect(nativeSpeakMock).toHaveBeenCalledWith(
        expect.objectContaining({
          text: 'Respira suavemente',
          lang: 'es-ES',
          voice: 1,
          category: 'ambient',
        })
      );
    });

    it('preserves the native plugin index when duplicate voices are hidden from the picker', async () => {
      nativeGetVoicesMock.mockResolvedValue({
        voices: [mockVoices[0], mockVoices[0], mockVoices[1]],
      });
      nativeSpeakMock.mockResolvedValue(undefined);
      ttsService.setEnabled(true);
      await ttsService.loadVoices();
      ttsService.setVoiceByUri('voice-es');

      await ttsService.speak('Respira');

      expect(nativeSpeakMock).toHaveBeenCalledWith(expect.objectContaining({ voice: 2 }));
    });

    it('contains native playback failures and leaves the exercise running', async () => {
      nativeSpeakMock.mockRejectedValue(new Error('speaker unavailable'));
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      ttsService.setEnabled(true);

      await expect(ttsService.speak('Continue breathing')).resolves.toBeUndefined();
      expect(error).toHaveBeenCalledWith(
        'Native TTS failed',
        expect.objectContaining({ message: 'speaker unavailable' })
      );
    });
  });

  it('does not enqueue empty guidance text', async () => {
    ttsService.setEnabled(true);

    await ttsService.speak('');

    expect(speakMock).not.toHaveBeenCalled();
    expect(nativeSpeakMock).not.toHaveBeenCalled();
  });

  it('speeds up guidance for short phases', async () => {
    ttsService.setEnabled(true);
    await ttsService.loadVoices();
    ttsService.setVoiceByUri('voice-en-us');
    ttsService.speak('Full Breath In', { targetDurationSeconds: 1 });

    const utterance = speakMock.mock.calls[0][0] as SpeechSynthesisUtterance;
    expect(utterance.rate).toBeCloseTo(1.25, 2);
  });

  it('slows guidance when there is ample time', async () => {
    ttsService.setEnabled(true);
    await ttsService.loadVoices();
    ttsService.setVoiceByUri('voice-en-us');
    ttsService.speak('Full Breath Out', { targetDurationSeconds: 5 });

    const utterance = speakMock.mock.calls[0][0] as SpeechSynthesisUtterance;
    expect(utterance.rate).toBeCloseTo(0.85, 2);
  });
  it('plays bundled Kokoro guidance by default without device synthesis', async () => {
    ttsService.setEnabled(true);
    await ttsService.speak('Full Breath In');
    expect(audioInstances).toHaveLength(1);
    expect(audioInstances[0].src).toBe('/audio/kokoro/af_heart/inhale.mp3');
    expect(audioInstances[0].play).toHaveBeenCalledOnce();
    expect(speakMock).not.toHaveBeenCalled();
  });

  it('skips leading silence and fits the spoken direction into a one-second phase', async () => {
    ttsService.setEnabled(true);
    ttsService.setVoiceByUri('kokoro:am_michael');
    await ttsService.speak('Full Breath In', { targetDurationSeconds: 1 });
    const [audio] = audioInstances;
    expect(audio.currentTime).toBeCloseTo(0.36);
    expect((1.45 - audio.currentTime) / audio.playbackRate).toBeLessThan(1);
    expect(audio.play).toHaveBeenCalledOnce();
  });

  it.each(['af_heart', 'af_bella', 'am_michael', 'bf_emma'])(
    'plays every practice and assessment cue with %s',
    async (voice) => {
      ttsService.setEnabled(true);
      ttsService.setVoiceByUri(`kokoro:${voice}`);
      const cues = [
        ['inhale', 'Full Breath In'],
        ['exhale', 'Full Breath Out'],
        ['hold', 'Hold'],
        ['warmup', 'Warmup starting'],
        ['rest', 'Rest quietly'],
        ...ASSESSMENT_TRIALS.map((trial, index) => [
          `trial-${index + 1}`,
          `Trial ${index + 1} starting at ${trial.rate} breaths per minute`,
        ]),
      ];
      for (const [id, text] of cues) {
        await ttsService.speak(text);
        expect(audioInstances.at(-1)?.src).toBe(`/audio/kokoro/${voice}/${id}.mp3`);
        expect(audioInstances.at(-1)?.play).toHaveBeenCalledOnce();
      }
      expect(audioInstances).toHaveLength(10);
      expect(speakMock).not.toHaveBeenCalled();
      expect(nativeSpeakMock).not.toHaveBeenCalled();
    }
  );

  it('honors an explicitly selected device voice for standard cues', async () => {
    ttsService.setEnabled(true);
    ttsService.setVoiceByUri('voice-en-us');
    await ttsService.speak('Hold');
    expect(audioInstances).toHaveLength(0);
    expect(speakMock.mock.calls[0][0].voice.voiceURI).toBe('voice-en-us');
  });

  it('falls back once when a bundled clip cannot be played', async () => {
    ttsService.setEnabled(true);
    await ttsService.speak('Hold');
    expect(audioInstances).toHaveLength(1);
    const fail = audioInstances[0].onerror!;
    expect(fail).toBeTypeOf('function');
    fail();
    fail();
    await Promise.resolve();
    expect(speakMock).toHaveBeenCalledOnce();
    expect(speakMock.mock.calls[0][0].text).toBe('Hold');
  });

  it('cancels old clips and ignores their late failures', async () => {
    ttsService.setEnabled(true);
    await ttsService.speak('Full Breath In');
    expect(audioInstances).toHaveLength(1);
    const oldFailure = audioInstances[0].onerror!;
    await ttsService.speak('Full Breath Out');
    expect(audioInstances[0].pause).toHaveBeenCalledOnce();
    oldFailure();
    expect(speakMock).not.toHaveBeenCalled();
    expect(audioInstances[1].play).toHaveBeenCalledOnce();
  });

  it('stops the active clip when guidance is disabled', async () => {
    ttsService.setEnabled(true);
    await ttsService.speak('Hold');
    expect(audioInstances).toHaveLength(1);
    const oldFailure = audioInstances[0].onerror!;
    ttsService.setEnabled(false);
    expect(audioInstances[0].pause).toHaveBeenCalledOnce();
    oldFailure();
    expect(speakMock).not.toHaveBeenCalled();
  });

  it('does not play delayed fallback after the phase deadline', async () => {
    vi.useFakeTimers();
    ttsService.setEnabled(true);
    await ttsService.speak('Hold', { targetDurationSeconds: 1 });
    expect(audioInstances).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1001);
    audioInstances[0].onerror!();
    expect(speakMock).not.toHaveBeenCalled();
  });
});
