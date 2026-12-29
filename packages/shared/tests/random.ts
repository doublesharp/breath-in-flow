function nextUint32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

export function createRng(seed: number): () => number {
  const next = nextUint32(seed);
  return () => next() / 0x100000000;
}

// Reproduce the original signed fixtures, including their inclusive upper bound.
export function signedNoise(seed: number): () => number {
  const next = nextUint32(seed);
  return () => (next() / 0xffffffff) * 2 - 1;
}

export function randomInt(rng: () => number, min: number, max: number): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}
