import { FREQUENCY_BANDS } from './types.js';
import type {
  FrequencyDomainAvailability,
  FrequencyDomainUnavailableReason,
  SpectralPoint,
} from './types.js';

/**
 * Lomb-Scargle periodogram for unevenly-sampled data.
 *
 * @param timestamps - sample times in seconds
 * @param values     - mean-subtracted RR intervals in ms
 * @param frequencies - frequencies (Hz) at which to evaluate power
 * @returns per-sample projection power at each frequency (ms²), using
 * the classical unnormalized periodogram divided by N/2. This is not a
 * calibrated power density; consumers report relative band/spectral power.
 */
export function lombScargle(
  timestamps: number[],
  values: number[],
  frequencies: number[]
): number[] {
  const N = timestamps.length;
  if (N < 2 || frequencies.length === 0) return frequencies.map(() => 0);

  const result = new Array<number>(frequencies.length);
  const cosWT = new Float64Array(N);
  const sinWT = new Float64Array(N);

  for (let fi = 0; fi < frequencies.length; fi++) {
    const omega = 2 * Math.PI * frequencies[fi];

    // Compute time offset τ using sin(2ωt) = 2sc and cos(2ωt) = c² - s²
    // so each (frequency, sample) evaluates trig once instead of twice.
    let sinSum = 0;
    let cosSum = 0;
    for (let i = 0; i < N; i++) {
      const wt = omega * timestamps[i];
      const c = Math.cos(wt);
      const s = Math.sin(wt);
      cosWT[i] = c;
      sinWT[i] = s;
      sinSum += 2 * s * c;
      cosSum += c * c - s * s;
    }
    const tau = Math.atan2(sinSum, cosSum) / (2 * omega);
    const cosTau = Math.cos(omega * tau);
    const sinTau = Math.sin(omega * tau);

    // Compute numerator and denominator terms via angle-difference identities
    let cosNumer = 0;
    let sinNumer = 0;
    let cosDenom = 0;
    let sinDenom = 0;

    for (let i = 0; i < N; i++) {
      const cw = cosWT[i];
      const sw = sinWT[i];
      const c = cw * cosTau + sw * sinTau;
      const s = sw * cosTau - cw * sinTau;
      cosNumer += values[i] * c;
      sinNumer += values[i] * s;
      cosDenom += c * c;
      sinDenom += s * s;
    }

    // Normalized Lomb-Scargle power (units: ms²)
    let power = 0;
    if (cosDenom > 1e-12) power += (0.5 * (cosNumer * cosNumer)) / cosDenom;
    if (sinDenom > 1e-12) power += (0.5 * (sinNumer * sinNumer)) / sinDenom;

    // Preserve the existing per-sample power normalization, including at
    // frequencies where only one of the orthogonal bases is nondegenerate.
    result[fi] = power / (N / 2);
  }

  return result;
}

/**
 * Linear detrending: fit y = a + b*t via least squares and subtract.
 * Removes slow HR trends that create spurious VLF power.
 */
export function linearDetrend(values: number[], timestamps: number[]): number[] {
  const N = values.length;
  if (N < 2) return values.slice();

  // Center timestamps and values before computing least squares to avoid
  // float64 cancellation when callers pass large epoch timestamps.
  let sumT = 0;
  let sumY = 0;
  for (let i = 0; i < N; i++) {
    sumT += timestamps[i];
    sumY += values[i];
  }
  const meanT = sumT / N;
  const meanY = sumY / N;

  let sumDT2 = 0;
  let sumDTDY = 0;
  for (let i = 0; i < N; i++) {
    const dt = timestamps[i] - meanT;
    sumDT2 += dt * dt;
    sumDTDY += dt * (values[i] - meanY);
  }

  if (sumDT2 < 1e-12) {
    // Degenerate: all timestamps equal — just subtract mean
    return values.map((v) => v - meanY);
  }

  const b = sumDTDY / sumDT2;
  return values.map((v, i) => v - (meanY + b * (timestamps[i] - meanT)));
}

/**
 * Hanning window: reduces spectral leakage for short recordings.
 * w[n] = 0.5 * (1 - cos(2π*n / (N-1)))
 */
export function hanningWindow(values: number[]): number[] {
  const N = values.length;
  if (N <= 1) return values.slice();
  return values.map((v, i) => v * 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1))));
}

/**
 * Generates a uniform frequency grid from start to end (inclusive) with given step.
 */
function generateFrequencyGrid(start: number, end: number, step: number): number[] {
  const freqs: number[] = [];
  for (let f = start; f <= end + step * 0.5; f += step) {
    freqs.push(Math.round(f * 1000) / 1000); // round to avoid float drift
  }
  return freqs;
}

const FREQ_START = 0.003;
const FREQ_END = 0.4;
const FREQ_STEP = 0.001;
const DEFAULT_FREQUENCY_GRID = generateFrequencyGrid(FREQ_START, FREQ_END, FREQ_STEP);

/**
 * Integrate power within a frequency band.
 * bandPower = sum of psd values in band * frequency_resolution
 */
export function integrateFrequencyBand(
  frequencies: number[],
  psd: number[],
  low: number,
  high: number,
  freqResolution: number,
  includeHigh: boolean
): number {
  return summarizeBand(frequencies, psd, low, high, freqResolution, includeHigh).power;
}

function summarizeBand(
  frequencies: number[],
  psd: number[],
  low: number,
  high: number,
  freqResolution: number,
  includeHigh: boolean
) {
  let power = 0;
  let maxPower = -Infinity;
  let peak = (low + high) / 2;
  for (let i = 0; i < frequencies.length; i++) {
    const frequency = frequencies[i];
    if (frequency >= low && (includeHigh ? frequency <= high : frequency < high)) {
      power += psd[i] * freqResolution;
      if (psd[i] > maxPower) {
        maxPower = psd[i];
        peak = frequency;
      }
    }
  }
  return { power, peak };
}

function getFrequencySeriesIssue(
  rrIntervals: number[],
  timestamps: number[]
): FrequencyDomainUnavailableReason | null {
  if (rrIntervals.length !== timestamps.length) return 'invalid-series';
  if (!rrIntervals.every((rr) => Number.isFinite(rr) && rr > 0)) return 'invalid-series';
  if (!timestamps.every((timestamp) => Number.isFinite(timestamp))) return 'invalid-series';
  if (rrIntervals.length < 4) return 'insufficient-data';

  for (let i = 1; i < timestamps.length; i++) {
    if (timestamps[i] <= timestamps[i - 1]) return 'invalid-series';
  }

  return null;
}

function unavailableFrequencyDomain(
  reason: FrequencyDomainUnavailableReason
): FrequencyDomainAvailability {
  return { available: false, reason };
}

/**
 * Computes frequency-domain HRV metrics using the Lomb-Scargle periodogram.
 *
 * Pre-processing pipeline (Bailón et al. 2010; Task Force 1996):
 *   1. Mean subtraction
 *   2. Linear detrending  — removes slow HR drift → reduces spurious VLF
 *   3. Hanning windowing  — reduces spectral leakage for short recordings
 *   4. Variance correction — preserves total power estimate after windowing
 *
 * @param rrIntervals - RR intervals in ms
 * @param timestamps  - timestamps in ms (same length as rrIntervals)
 */
export function computeFrequencyDomainMetrics(
  rrIntervals: number[],
  timestamps: number[]
): FrequencyDomainAvailability {
  const seriesIssue = getFrequencySeriesIssue(rrIntervals, timestamps);
  if (seriesIssue) return unavailableFrequencyDomain(seriesIssue);

  // Convert timestamps to relative seconds so large epoch timestamps do not lose precision
  const origin = timestamps[0];
  const timestampsSec = timestamps.map((t) => (t - origin) / 1000);

  // linearDetrend centers values around meanY before subtracting the least-squares fit.
  const detrendedRR = linearDetrend(rrIntervals, timestampsSec);

  const windowedRR = hanningWindow(detrendedRR);

  // Preserve power estimate: scale windowed signal so its variance matches
  // the detrended signal's variance before windowing.
  const detrendedVar = detrendedRR.reduce((s, v) => s + v * v, 0) / detrendedRR.length;
  if (!Number.isFinite(detrendedVar) || detrendedVar <= 1e-12) {
    return unavailableFrequencyDomain('no-variability');
  }
  const windowedVar = windowedRR.reduce((s, v) => s + v * v, 0) / windowedRR.length;
  const correctionFactor = windowedVar > 1e-12 ? Math.sqrt(detrendedVar / windowedVar) : 1;
  const processedRR = windowedRR.map((v) => v * correctionFactor);

  const frequencies = DEFAULT_FREQUENCY_GRID;
  const psd = lombScargle(timestampsSec, processedRR, frequencies);

  const { power: lfPower, peak: lfPeak } = summarizeBand(
    frequencies,
    psd,
    FREQUENCY_BANDS.LF.low,
    FREQUENCY_BANDS.LF.high,
    FREQ_STEP,
    false
  );
  const { power: hfPower, peak: hfPeak } = summarizeBand(
    frequencies,
    psd,
    FREQUENCY_BANDS.HF.low,
    FREQUENCY_BANDS.HF.high,
    FREQ_STEP,
    true
  );
  const spectrumPower = psd.reduce((sum, power) => sum + power, 0);
  if (!Number.isFinite(spectrumPower) || spectrumPower <= 1e-12) {
    return unavailableFrequencyDomain('no-variability');
  }

  const spectrum: SpectralPoint[] = frequencies.map((frequency, index) => ({
    frequency,
    power: (psd[index] / spectrumPower) * 100,
  }));

  const lfHfSum = lfPower + hfPower;
  const lfPowerNorm = lfHfSum > 0 ? (lfPower / lfHfSum) * 100 : 0;
  const hfPowerNorm = lfHfSum > 0 ? (hfPower / lfHfSum) * 100 : 0;
  const lfHfRatio = hfPower > 0 ? lfPower / hfPower : 0;

  return {
    available: true,
    value: { lfPowerNorm, hfPowerNorm, lfHfRatio, lfPeak, hfPeak, spectrum },
  };
}
