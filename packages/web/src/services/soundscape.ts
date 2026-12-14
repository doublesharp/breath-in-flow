import type { UserPreferences } from '@breath-in-flow/shared';

type Soundscape = Exclude<UserPreferences['soundscape'], 'off' | undefined>;

// One short looping buffer or three quiet oscillators. The audio clock drives the
// swell, so neither the practice timer nor the render loop needs to schedule work.
export function playSoundscape(ctx: BaseAudioContext, kind: Soundscape, volume: number) {
  const sources: AudioScheduledSourceNode[] = [];
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);

  if (kind === 'tones') {
    for (const hz of [146.83, 220, 293.86]) {
      const tone = ctx.createOscillator();
      tone.frequency.value = hz;
      tone.connect(master);
      sources.push(tone);
    }
  } else {
    const noise = ctx.createBufferSource();
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 4, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
    noise.buffer = buffer;
    noise.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = kind === 'ocean' ? 650 : 4200;
    filter.Q.value = -3;
    const swell = ctx.createGain();
    const wave = ctx.createOscillator();
    const depth = ctx.createGain();
    wave.frequency.value = kind === 'ocean' ? 0.095 : 0.18;
    depth.gain.value = kind === 'ocean' ? 0.78 : 0.1;
    wave.connect(depth).connect(swell.gain);
    noise.connect(filter).connect(swell).connect(master);
    sources.push(wave, noise);
  }

  const limit = { rain: 0.32, ocean: 0.55, tones: 0.045 }[kind];
  function setVolume(value: number) {
    master.gain.setTargetAtTime((value / 100) * limit, ctx.currentTime, 0.06);
  }
  setVolume(volume);
  for (const source of sources) source.start();
  return {
    setVolume,
    stop() {
      const now = ctx.currentTime;
      master.gain.cancelScheduledValues(now);
      master.gain.setTargetAtTime(0, now, 0.01);
      sources[0].onended = () => master.disconnect();
      for (const source of sources) source.stop(now + 0.06);
    },
  };
}
