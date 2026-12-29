import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDemoSession } from '@/services/wearables/demo';

describe('wearable demo', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('can load and produce samples when reading localStorage would throw', async () => {
    vi.resetModules();
    const get = vi.fn(() => {
      throw new Error('Storage unavailable');
    });
    vi.stubGlobal('localStorage', undefined);
    Object.defineProperty(globalThis, 'localStorage', { get, configurable: true });
    const demo = await import('@/services/wearables/demo');
    expect(demo.createDemoSession().duringData).toHaveLength(4);
    expect(get).not.toHaveBeenCalled();
  });

  it('uses consecutive five-minute intervals across all three phases', () => {
    const { preData, duringData, postData } = createDemoSession();
    const points = [...preData, ...duringData, ...postData];
    expect(points).toHaveLength(8);
    for (let i = 1; i < points.length; i++) {
      expect(points[i].timestamp.getTime() - points[i - 1].timestamp.getTime()).toBe(300_000);
    }
  });
});
