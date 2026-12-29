import type { SampleProvenance } from './types.js';

export function hasDetectedProvenance(provenance: SampleProvenance | undefined): boolean {
  return (
    provenance?.method === 'peak-detected' &&
    (provenance.source === 'ppg' || provenance.source === 'scg' || provenance.source === 'fused')
  );
}
