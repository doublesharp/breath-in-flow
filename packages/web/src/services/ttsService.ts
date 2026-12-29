import { TextToSpeech } from '@capacitor-community/text-to-speech';
import kokoroCues from '../data/kokoroCues.json';

const kokoroVoices: SpeechSynthesisVoice[] = kokoroCues.voices.map((voice) => ({
  voiceURI: `kokoro:${voice.id}`,
  name: voice.name,
  lang: voice.lang,
  localService: true,
  default: voice.id === kokoroCues.defaultVoice,
}));

// The measured speech range includes a small margin around the spoken words.
const playbackTimings: Record<
  string,
  Partial<Record<string, { start: number; end: number }>>
> = kokoroCues.playbackTimings;

type SpeakOptions = {
  targetDurationSeconds?: number;
};

class TtsService {
  private enabled = false;
  private activeAudio: HTMLAudioElement | null = null;
  private requestId = 0;
  private nativePlaybackActive = false;
  private nativeStopPromise: Promise<void> | null = null;
  private selectedVoiceUri: string | null = null;
  private voicesCache: SpeechSynthesisVoice[] = [];
  // The plugin indexes the full inventory, including duplicates hidden from the picker.
  private nativeVoices: SpeechSynthesisVoice[] | null = null;
  private loadingPromise: Promise<SpeechSynthesisVoice[]> | null = null;

  private computeRate(text: string, targetDurationSeconds?: number): number {
    const comfortableRate = 0.95;
    if (!targetDurationSeconds || targetDurationSeconds <= 0) return comfortableRate;

    const words = text.trim().split(/\s+/).length;
    const baseWordsPerSecond = 2.4; // Typical pacing at rate 1.0
    const baseDuration = words / baseWordsPerSecond;

    // Keep longer phases calm without stretching out individual words.
    if (targetDurationSeconds >= baseDuration * 1.5) return 0.85;
    return Math.min(Math.max(baseDuration / targetDurationSeconds, 0.8), 1.35);
  }

  private getSynth(): SpeechSynthesis | null {
    if (typeof window === 'undefined') return null;
    return (window as Window & { speechSynthesis?: SpeechSynthesis }).speechSynthesis ?? null;
  }

  private dedupeVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
    const seen = new Set<string>();
    const result: SpeechSynthesisVoice[] = [];

    for (const voice of voices) {
      const key = voice.voiceURI || `${voice.name}|${voice.lang}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(voice);
    }

    return result;
  }

  public async loadVoices(): Promise<SpeechSynthesisVoice[]> {
    this.loadingPromise ??= this.loadDeviceVoices().finally(() => {
      this.loadingPromise = null;
    });
    return [...kokoroVoices, ...(await this.loadingPromise)];
  }

  private async loadDeviceVoices(): Promise<SpeechSynthesisVoice[]> {
    const synth = this.getSynth();
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      try {
        const { voices } = await TextToSpeech.getSupportedVoices();
        this.nativeVoices = voices ?? [];
        return this.dedupeVoices(this.nativeVoices);
      } catch (err) {
        this.nativeVoices = null;
        console.warn('Native TTS voice discovery failed', err);
        return [];
      }
    }

    if (this.voicesCache.length) return this.voicesCache;
    const voices = synth.getVoices();
    if (voices.length) {
      this.voicesCache = this.dedupeVoices(voices);
      return this.voicesCache;
    }

    return new Promise((resolve) => {
      const finish = (voices: SpeechSynthesisVoice[]) => {
        clearTimeout(timeout);
        synth.removeEventListener('voiceschanged', onChange);
        this.voicesCache = this.dedupeVoices(voices);
        resolve(this.voicesCache);
      };
      const onChange = () => {
        const voices = synth.getVoices();
        if (voices.length) finish(voices);
      };
      const timeout = setTimeout(() => finish(synth.getVoices()), 600);
      synth.addEventListener('voiceschanged', onChange);
    });
  }

  public setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) this.stop();
  }

  public setVoiceByUri(uri: string | null | undefined) {
    if (this.selectedVoiceUri !== (uri ?? null)) this.stop();
    this.selectedVoiceUri = uri ?? null;
  }

  public hasNativeSupport(): boolean {
    return this.nativeVoices !== null;
  }

  public stop(): void {
    this.requestId++;
    if (this.activeAudio) {
      this.activeAudio.onerror = null;
      this.activeAudio.pause();
      this.activeAudio = null;
    }
    this.getSynth()?.cancel();
    if (this.nativePlaybackActive) {
      this.nativePlaybackActive = false;
      this.nativeStopPromise = TextToSpeech.stop().catch(() => undefined);
    }
  }

  public async speak(text: string, options?: SpeakOptions) {
    if (!this.enabled || !text) return;
    this.stop();
    const requestId = this.requestId;
    const duration = options?.targetDurationSeconds;
    const deadline = duration && duration > 0 ? Date.now() + duration * 1000 : Infinity;
    const voice = kokoroCues.voices.find((voice) =>
      this.selectedVoiceUri
        ? this.selectedVoiceUri === `kokoro:${voice.id}`
        : voice.id === kokoroCues.defaultVoice
    );
    const cue = voice ? kokoroCues.cues.find((cue) => cue.text === text) : undefined;
    if (voice && cue && typeof Audio !== 'undefined') {
      const audio = new Audio(`${import.meta.env.BASE_URL}audio/kokoro/${voice.id}/${cue.id}.mp3`);
      this.activeAudio = audio;
      const fallback = () => {
        if (this.activeAudio !== audio || this.requestId !== requestId) return;
        audio.onerror = null;
        audio.pause();
        this.activeAudio = null;
        if (this.enabled && Date.now() < deadline) {
          void this.speakDevice(text, duration, requestId, deadline);
        }
      };
      audio.onerror = fallback;
      try {
        const timing = playbackTimings[voice.id]?.[cue.id];
        if (timing) {
          audio.currentTime = timing.start;
          if (duration && duration > 0) {
            // Finish speaking slightly before the timer can replace the cue.
            const speechRate = (timing.end - timing.start) / (duration * 0.95);
            audio.playbackRate = Math.min(1.5, Math.max(1, speechRate));
          }
        }
        await audio.play();
      } catch {
        fallback();
      }
      return;
    }
    await this.speakDevice(text, duration, requestId, deadline);
  }

  private async speakDevice(
    text: string,
    duration: number | undefined,
    requestId: number,
    deadline: number
  ) {
    const rate = this.computeRate(text, duration);
    const synth = this.getSynth();
    if (synth && typeof SpeechSynthesisUtterance !== 'undefined') {
      const utterance = new SpeechSynthesisUtterance(text);
      const voices = this.voicesCache.length ? this.voicesCache : synth.getVoices();
      const voice =
        voices.find((v) => v.voiceURI === this.selectedVoiceUri) ??
        voices.find((v) => v.lang?.toLowerCase().startsWith('en')) ??
        voices[0];
      if (voice) utterance.voice = voice;
      utterance.rate = rate;
      utterance.pitch = 1;
      utterance.volume = 1;
      synth.speak(utterance);
      return;
    }

    try {
      if (this.nativeStopPromise) await this.nativeStopPromise;
      if (!this.enabled || this.requestId !== requestId || Date.now() >= deadline) return;

      const voices = this.nativeVoices ?? [];
      const voiceIndex = this.selectedVoiceUri
        ? voices.findIndex((voice) => voice.voiceURI === this.selectedVoiceUri)
        : -1;
      const selectedVoice = voices[voiceIndex];
      this.nativePlaybackActive = true;
      await TextToSpeech.speak({
        text,
        rate,
        pitch: 1,
        volume: 1,
        lang:
          selectedVoice?.lang ?? (typeof navigator !== 'undefined' ? navigator.language : 'en-US'),
        voice: voiceIndex >= 0 ? voiceIndex : undefined,
        category: 'ambient',
      });
    } catch (err) {
      console.error('Native TTS failed', err);
    } finally {
      if (this.requestId === requestId) this.nativePlaybackActive = false;
    }
  }
}

export const ttsService = new TtsService();
