import { type Mock, vi } from 'vitest';

export function mockTrack(torchSupported = false) {
  return {
    stop: vi.fn(),
    getCapabilities: vi.fn().mockReturnValue(torchSupported ? { torch: true } : {}),
    applyConstraints: torchSupported
      ? vi.fn().mockResolvedValue(undefined)
      : vi.fn().mockRejectedValue(new Error('torch not supported')),
    readyState: 'live',
  } as unknown as MediaStreamTrack;
}

export function mockStream(track: MediaStreamTrack = mockTrack()): MediaStream {
  return {
    getTracks: () => [track],
    getVideoTracks: () => [track],
  } as MediaStream;
}

export function installMediaDevices(getUserMedia: () => Promise<MediaStream>) {
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
}

interface Capture {
  track: MediaStreamTrack;
  stream: MediaStream;
  video: { play: Mock; videoWidth: number; srcObject: MediaStream | null };
  removeChild: Mock;
  canvas: { getContext: Mock };
  context: { drawImage: Mock; getImageData: Mock };
}

function makeCapture(torchSupported: boolean): Capture {
  const track = mockTrack(torchSupported);
  const stream = mockStream(track);
  const removeChild = vi.fn();
  const video = {
    srcObject: null,
    readyState: 4,
    videoWidth: 320,
    videoHeight: 240,
    style: {},
    setAttribute: vi.fn(),
    parentNode: { removeChild },
    play: vi.fn().mockResolvedValue(undefined),
  };
  const context = { drawImage: vi.fn(), getImageData: vi.fn() };
  const canvas = { getContext: vi.fn().mockReturnValue(context) };
  return { track, stream, video, removeChild, canvas, context };
}

export function installCamera({ torch = false, count = 1 } = {}): Capture & {
  captures: Capture[];
  getUserMedia: Mock;
} {
  const captures = Array.from({ length: count }, () => makeCapture(torch));
  const getUserMedia = vi.fn();
  for (const capture of captures) getUserMedia.mockResolvedValueOnce(capture.stream);
  installMediaDevices(getUserMedia);

  const create = document.createElement.bind(document);
  let current = -1;
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    if (tag === 'video') return captures[++current].video as unknown as HTMLVideoElement;
    if (tag === 'canvas') return captures[current].canvas as unknown as HTMLCanvasElement;
    return create(tag);
  });
  return { ...captures[0], captures, getUserMedia };
}
