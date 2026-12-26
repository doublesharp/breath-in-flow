import { playSoundscape } from './soundscape';
import type { SoundTheme } from '@breath-in-flow/shared';

// Web Audio spans [-1, 1] across length - 1 intervals. An odd table places silent
// input exactly at zero instead of interpolating a negative DC value.
const SATURATION_CURVE = Float32Array.from({ length: 257 }, (_, i) =>
  Math.tanh(((2 * i) / 256 - 1) * 1.7)
);

class SoundService {
  private audioContext: AudioContext | null = null;
  private isEnabled = false;
  private currentTheme: SoundTheme = 'wood';
  private playbackGeneration = 0;
  private reverbs = new WeakMap<AudioContext, { input: GainNode; output: GainNode }>();
  private noise = new WeakMap<AudioContext, AudioBuffer>();

  private createReverb(ctx: AudioContext) {
    const existing = this.reverbs.get(ctx);
    if (existing) return existing;
    const input = ctx.createGain();
    const delay = ctx.createDelay();
    const feedback = ctx.createGain();
    const lp = ctx.createBiquadFilter();

    // Play the beat immediately and leave headroom for the delayed reflections.
    input.gain.value = 0.7;
    delay.delayTime.value = 0.12;
    feedback.gain.value = 0.06;
    lp.type = 'lowpass';
    lp.frequency.value = 1800;

    input.connect(ctx.destination);
    input.connect(delay);
    delay.connect(feedback);
    feedback.connect(lp);
    lp.connect(delay);

    const out = ctx.createGain();
    out.gain.value = 0.35;
    delay.connect(out);
    out.connect(ctx.destination);
    const reverb = { input, output: out };
    this.reverbs.set(ctx, reverb);
    return reverb;
  }

  private applySoftSaturation(ctx: AudioContext, node: AudioNode) {
    const shaper = ctx.createWaveShaper();
    shaper.curve = SATURATION_CURVE;
    node.connect(shaper);
    return shaper;
  }

  private releaseOnEnd(source: AudioScheduledSourceNode, ...nodes: AudioNode[]) {
    source.onended = () => {
      source.disconnect();
      for (const node of nodes) node.disconnect();
    };
  }

  private getContext() {
    if (!this.audioContext) {
      const AC =
        window.AudioContext || (window as unknown as Record<string, unknown>).webkitAudioContext;
      if (AC) this.audioContext = new (AC as unknown as typeof AudioContext)();
    }
    return this.audioContext;
  }

  /** Call during a tap so browsers allow audio that starts later, such as after a countdown. */
  public unlock() {
    const ctx = this.getContext();
    // iOS reports "interrupted" after a call, an alarm or Siri.
    if (ctx && ctx.state !== 'running') {
      ctx.resume().catch(() => {
        // Will be retried on next playback attempt
      });
    }
    return ctx;
  }

  public startAmbience(kind: Parameters<typeof playSoundscape>[1], volume: number) {
    const ctx = this.unlock();
    if (!ctx) return;
    return playSoundscape(ctx, kind, volume);
  }

  public setEnabled(enabled: boolean) {
    if (!enabled) this.playbackGeneration += 1;
    this.isEnabled = enabled;
    if (enabled) this.unlock();
  }

  public setTheme(theme: SoundTheme) {
    this.currentTheme = theme;
  }

  public getTheme() {
    return this.currentTheme;
  }

  // ------------------------------------------------------------
  // PUBLIC API (same)
  // ------------------------------------------------------------

  public playClick() {
    this.playCue('beat');
  }

  public playPhaseCue() {
    this.playCue('phase');
  }

  private playCue(cue: 'beat' | 'phase') {
    if (!this.isEnabled) return;
    const ctx = this.getContext();
    if (!ctx) return;
    const generation = ++this.playbackGeneration;
    const play = () => {
      if (cue === 'beat') this.playTick(ctx, 1.0);
      else this.playPhaseTone(ctx);
    };

    // Electron starts suspended, and iOS reports "interrupted" after a call, an alarm or Siri.
    if (ctx.state !== 'running') {
      ctx
        .resume()
        .then(() => {
          if (this.isEnabled && generation === this.playbackGeneration) {
            play();
          }
        })
        .catch(() => {
          // Silently fail - audio context couldn't resume
        });
    } else {
      play();
    }
  }

  private playPhaseTone(ctx: AudioContext) {
    const time = ctx.currentTime;
    const tone = ctx.createOscillator();
    tone.frequency.value = 880;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, time);
    gain.gain.linearRampToValueAtTime(0.22, time + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    tone.connect(gain);
    gain.connect(ctx.destination);
    this.releaseOnEnd(tone, gain);
    tone.start(time);
    tone.stop(time + 0.15);
  }

  /**
   * Play an ascending three-note completion chime.
   * Works regardless of isEnabled (measurement completion should always be audible).
   */
  public playCompletionChime() {
    const ctx = this.getContext();
    if (!ctx) return;

    const resume = ctx.state === 'running' ? Promise.resolve() : ctx.resume();
    void resume
      .then(() => {
        const t = ctx.currentTime;

        // C5, E5, and G5, each starting while the last one fades.
        for (const [frequency, delay, peak, end] of [
          [523, 0, 0.3, 0.6],
          [659, 0.15, 0.3, 0.8],
          [784, 0.3, 0.25, 1.2],
        ]) {
          const note = ctx.createOscillator();
          note.type = 'sine';
          note.frequency.value = frequency;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0, t + delay);
          gain.gain.linearRampToValueAtTime(peak, t + delay + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.001, t + end);
          note.connect(gain).connect(ctx.destination);
          this.releaseOnEnd(note, gain);
          note.start(t + delay);
          note.stop(t + end);
        }
      })
      .catch(() => {
        // Completion still succeeds when the browser cannot resume audio.
      });
  }

  // ------------------------------------------------------------
  // Tick dispatcher
  // ------------------------------------------------------------

  private playTick(ctx: AudioContext, accent: number) {
    switch (this.currentTheme) {
      case 'water':
        return this.waterTick(ctx, accent);
      case 'wind':
        return this.windTick(ctx, accent);
      case 'subtle':
        return this.subtleTick(ctx, accent);
      case 'chimes':
        return this.chimesTick(ctx, accent);
      case 'wood':
      default:
        return this.defaultTick(ctx, accent);
    }
  }

  // ------------------------------------------------------------
  // Tick implementations
  // ------------------------------------------------------------

  private defaultTick(ctx: AudioContext, accent: number) {
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    // A lower pure tone and rounded attack keep the beat audible without a sharp click.
    osc.type = 'sine';
    osc.frequency.value = 240;

    const gain = ctx.createGain();
    const peak = 0.4 * accent;

    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);

    const rev = this.createReverb(ctx);
    osc.connect(gain);
    gain.connect(rev.input);
    this.releaseOnEnd(osc, gain);

    osc.start(t);
    osc.stop(t + 0.1);
  }

  private waterTick(ctx: AudioContext, accent: number) {
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';

    const base = 650;
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 0.85, t + 0.06);

    const gain = ctx.createGain();
    const peak = 0.33 * accent;

    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

    const saturated = this.applySoftSaturation(ctx, gain);

    const rev = this.createReverb(ctx);
    osc.connect(gain);
    saturated.connect(rev.input);
    this.releaseOnEnd(osc, gain, saturated);

    osc.start(t);
    osc.stop(t + 0.28);
  }

  private windTick(ctx: AudioContext, accent: number) {
    const t = ctx.currentTime;

    const noise = this.makeNoise(ctx);

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1400;
    band.Q.value = 1.8;

    const gain = ctx.createGain();
    const peak = 0.3 * accent;

    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);

    const saturated = this.applySoftSaturation(ctx, gain);

    noise.connect(band);
    band.connect(gain);

    // airy anchor tone
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 500;

    const toneGain = ctx.createGain();
    toneGain.gain.setValueAtTime(0, t);
    toneGain.gain.linearRampToValueAtTime(peak * 0.4, t + 0.02);
    toneGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);

    osc.connect(toneGain);
    toneGain.connect(gain);

    const rev = this.createReverb(ctx);
    saturated.connect(rev.input);
    this.releaseOnEnd(noise, osc, band, toneGain, gain, saturated);

    noise.start(t);
    noise.stop(t + 0.22);

    osc.start(t);
    osc.stop(t + 0.2);
  }

  private subtleTick(ctx: AudioContext, accent: number) {
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 660;

    const gain = ctx.createGain();
    const peak = 0.12 * accent;

    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);

    osc.connect(gain);
    gain.connect(ctx.destination);
    this.releaseOnEnd(osc, gain);

    osc.start(t);
    osc.stop(t + 0.14);
  }

  private chimesTick(ctx: AudioContext, accent: number) {
    const t = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = 1200;

    const gain = ctx.createGain();
    const peak = 0.38 * accent;

    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);

    const saturated = this.applySoftSaturation(ctx, gain);

    const rev = this.createReverb(ctx);
    osc.connect(gain);
    saturated.connect(rev.input);
    this.releaseOnEnd(osc, gain, saturated);

    osc.start(t);
    osc.stop(t + 0.32);
  }

  private makeNoise(ctx: AudioContext) {
    let buffer = this.noise.get(ctx);
    if (!buffer) {
      buffer = ctx.createBuffer(1, ctx.sampleRate * 0.2, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      this.noise.set(ctx, buffer);
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    return src;
  }
}

export const soundService = new SoundService();
