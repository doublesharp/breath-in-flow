import { describe, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { DEFAULT_BREATHING_CONFIG } from '@breath-in-flow/shared';
import RhythmCurve from '../../src/components/RhythmCurve.vue';

describe('RhythmCurve', () => {
  it.each([
    [5, 5, 0, 118],
    [3.7, 5.3, 1, 92],
  ])(
    'keeps the grab offset when dragging a %ss / %ss rhythm',
    async (inhaleTime, exhaleTime, inhaleHoldTime, x) => {
      const config = { ...DEFAULT_BREATHING_CONFIG, inhaleTime, exhaleTime, inhaleHoldTime };
      const wrapper = mount(RhythmCurve, { props: { config } });
      const peak = wrapper.get<HTMLElement>('[role="slider"]');
      const plot = wrapper.get('.curve-plot').element;
      vi.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 104));
      const capture = vi.fn();
      peak.element.setPointerCapture = capture;
      peak.element.hasPointerCapture = (id) => id === 1;
      const move = (clientX: number) =>
        peak.trigger('pointermove', { pointerId: 1, clientX, clientY: 70 });

      await peak.trigger('pointerdown', { pointerId: 1, clientX: x, clientY: 20 });
      expect(capture).toHaveBeenCalledWith(1);
      await move(x);
      expect(wrapper.emitted('balance')).toBeUndefined();

      // The 200px plot spans ten seconds, including any holds.
      await move(x + 10);
      const changed = { ...config, inhaleTime: inhaleTime + 0.5, exhaleTime: exhaleTime - 0.5 };
      expect(wrapper.emitted('balance')).toEqual([[changed.inhaleTime, changed.exhaleTime]]);
      await wrapper.setProps({ config: changed });
      await move(x);
      expect(wrapper.emitted('balance')?.[1]).toEqual([inhaleTime, exhaleTime]);

      await wrapper.setProps({ config });
      await peak.trigger('pointerdown', { pointerId: 1, clientX: x - 30 });
      await move(x - 30);
      expect(wrapper.emitted('balance')).toHaveLength(2);
      wrapper.unmount();
    }
  );
});
