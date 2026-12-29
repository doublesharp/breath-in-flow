import { vi } from 'vitest';

const mockCtx = {
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
  font: '',
  textAlign: 'left',
  lineCap: 'butt',
  lineJoin: 'miter',
  fillRect: vi.fn(),
  clearRect: vi.fn(),
  beginPath: vi.fn(),
  closePath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  arc: vi.fn(),
  fill: vi.fn(),
  stroke: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  rect: vi.fn(),
  clip: vi.fn(),
  setLineDash: vi.fn(),
  fillText: vi.fn(),
  drawImage: vi.fn(),
  getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(0) })),
  setTransform: vi.fn(),
};

if (typeof HTMLCanvasElement !== 'undefined') {
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: vi.fn(() => mockCtx),
    writable: true,
    configurable: true,
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'getBoundingClientRect', {
    value: vi.fn(() => ({ width: 400, height: 200, top: 0, left: 0, right: 400, bottom: 200 })),
    writable: true,
    configurable: true,
  });
}

vi.mock('vue-chartjs', async () => {
  const { defineComponent, h } = await import('vue');
  const CanvasStub = defineComponent({
    name: 'CanvasStub',
    render() {
      return h('canvas');
    },
  });
  return {
    Line: CanvasStub,
    Bar: CanvasStub,
  };
});
