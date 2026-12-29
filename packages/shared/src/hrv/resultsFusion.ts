import type { HRVAnalysis } from './types.js';

export interface FusedTrialResult {
  rate: number;
  ppgAnalysis?: HRVAnalysis;
  scgAnalysis?: HRVAnalysis;
  fusedMetrics: {
    lfPowerNorm: number | null;
    peakToTroughAmplitude: number | null;
    waveformSmoothness: number | null;
    phaseSynchrony: number | null;
    confidence: number;
  };
  source: 'ppg' | 'scg' | 'fused';
}

/**
 * Fuse HRV analysis results from PPG and SCG runs for a single trial rate.
 *
 * At least one source is required.
 * When only one source is available, its metrics are used directly.
 * When both are available, metrics are weighted by signal quality and
 * confidence is boosted when the two sources agree.
 */
export function fuseTrialResults(
  ppgAnalysis: HRVAnalysis | undefined,
  scgAnalysis: HRVAnalysis | undefined,
  rate: number
): FusedTrialResult {
  if (!ppgAnalysis || !scgAnalysis) {
    const analysis = ppgAnalysis ?? scgAnalysis;
    if (!analysis) throw new RangeError('A trial requires at least one sensor analysis');
    return {
      rate,
      ...(ppgAnalysis
        ? { ppgAnalysis, source: 'ppg' as const }
        : { scgAnalysis: analysis, source: 'scg' as const }),
      fusedMetrics: {
        ...trialMetrics(analysis),
        confidence: analysis.quality.meanSignalQuality,
      },
    };
  }

  const wPpg = ppgAnalysis.quality.meanSignalQuality;
  const wScg = scgAnalysis.quality.meanSignalQuality;
  const wTotal = wPpg + wScg;

  if (wTotal === 0) {
    return {
      rate,
      ppgAnalysis,
      scgAnalysis,
      fusedMetrics: {
        lfPowerNorm: null,
        peakToTroughAmplitude: null,
        waveformSmoothness: null,
        phaseSynchrony: null,
        confidence: 0,
      },
      source: 'fused',
    };
  }

  const ppg = trialMetrics(ppgAnalysis);
  const scg = trialMetrics(scgAnalysis);
  let compared = false;
  let agree = true;
  const fuse = (key: keyof typeof ppg) => {
    const a = ppg[key];
    const b = scg[key];
    if (a == null || b == null) return a ?? b;

    // Agreement requires at least one comparable metric and a relative
    // difference of at most 25% for every comparable pair.
    compared = true;
    if (Math.abs(a - b) > 0.25 * Math.max(Math.abs(a), Math.abs(b))) agree = false;
    return (a * wPpg + b * wScg) / wTotal;
  };
  const metrics = {
    lfPowerNorm: fuse('lfPowerNorm'),
    peakToTroughAmplitude: fuse('peakToTroughAmplitude'),
    waveformSmoothness: fuse('waveformSmoothness'),
    phaseSynchrony: fuse('phaseSynchrony'),
  };
  const confidence =
    compared && agree ? Math.min(1, (wTotal / 2) * 1.2) : Math.max(wPpg, wScg) * 0.7;
  return {
    rate,
    ppgAnalysis,
    scgAnalysis,
    fusedMetrics: { ...metrics, confidence },
    source: 'fused',
  };
}

function trialMetrics({ frequencyDomain, resonance }: HRVAnalysis) {
  const training = resonance.available ? resonance.value : null;
  return {
    lfPowerNorm: frequencyDomain.available ? frequencyDomain.value.lfPowerNorm : null,
    peakToTroughAmplitude: training?.peakToTroughAmplitude ?? null,
    waveformSmoothness: training?.waveformSmoothness ?? null,
    phaseSynchrony: training?.phaseSynchrony ?? null,
  };
}

/**
 * Fuse results from full PPG and SCG assessment runs.
 * Matches trials by rate and produces a FusedTrialResult for each unique rate.
 */
export function fuseAssessmentRuns(
  ppgTrials: { rate: number; analysis: HRVAnalysis }[],
  scgTrials: { rate: number; analysis: HRVAnalysis }[]
): FusedTrialResult[] {
  const rateSet = new Set<number>();
  for (const t of ppgTrials) rateSet.add(t.rate);
  for (const t of scgTrials) rateSet.add(t.rate);

  const rates = Array.from(rateSet).sort((a, b) => b - a); // descending

  return rates.map((rate) => {
    const ppg = ppgTrials.find((t) => t.rate === rate)?.analysis;
    const scg = scgTrials.find((t) => t.rate === rate)?.analysis;
    return fuseTrialResults(ppg, scg, rate);
  });
}
