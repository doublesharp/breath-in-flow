export function generateSine(
  frequencyHz: number,
  sampleRateHz: number,
  numSamples: number,
  amplitude = 1,
  offset = 0
): number[] {
  return Array.from({ length: numSamples }, (_, n) => {
    return offset + amplitude * Math.sin((2 * Math.PI * frequencyHz * n) / sampleRateHz);
  });
}
