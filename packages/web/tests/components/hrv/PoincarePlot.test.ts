import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { resizeCanvas } from './canvas';
import PoincarePlot from '@/components/hrv/PoincarePlot.vue';

describe('PoincarePlot', () => {
  it('plots each interval against the next on one shared scale', () => {
    const wrapper = mount(PoincarePlot, {
      props: {
        points: [
          { previousInterval: 900, nextInterval: 1000 },
          { previousInterval: 1000, nextInterval: 900 },
          { previousInterval: 900, nextInterval: 900 },
          { previousInterval: 1100, nextInterval: 900 },
        ],
      },
    });

    const { arc } = wrapper.get('canvas').element.getContext('2d')!;
    const [rising, falling, steady] = vi.mocked(arc).mock.calls;
    expect(arc).toHaveBeenCalledTimes(4);
    // 900 → 1000 and 1000 → 900 mirror each other across the dashed line.
    expect(falling[0] - rising[0]).toBeCloseTo(falling[1] - rising[1]);
    expect(falling[0]).toBeGreaterThan(rising[0]);
    expect(steady[0]).toBeCloseTo(rising[0]);
    expect(steady[1]).toBeCloseTo(falling[1]);
    expect(wrapper.get('canvas').attributes('aria-label')).toBe(
      'Poincaré plot of 4 pairs of neighboring intervals'
    );
  });

  it('draws nothing without a pair and redraws at the new size when the window is resized', async () => {
    const wrapper = mount(PoincarePlot, { props: { points: [] } });
    const canvas = wrapper.get('canvas').element;
    const { fillText, arc } = canvas.getContext('2d')!;
    expect(fillText).not.toHaveBeenCalled();

    await wrapper.setProps({ points: [{ previousInterval: 850, nextInterval: 870 }] });
    expect(arc).toHaveBeenCalledTimes(1);
    await resizeCanvas(canvas);
    expect(vi.mocked(arc).mock.calls.at(-1)?.slice(0, 2)).toEqual([122, 108]);
  });
});
