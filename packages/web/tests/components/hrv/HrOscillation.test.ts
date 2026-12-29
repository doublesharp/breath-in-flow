import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { resizeCanvas } from './canvas';
import HrOscillation from '@/components/hrv/HrOscillation.vue';

describe('HrOscillation', () => {
  const props = {
    // Beats from 10 to 30 seconds into the breathing guide.
    hrData: Array.from({ length: 21 }, (_, i) => ({ time: 10 + i, hr: 65 + Math.sin(i) * 8 })),
    inhaleSeconds: 4,
    exhaleSeconds: 6,
  };

  it('shades every inhale of the breathing guide behind the pulse', () => {
    const wrapper = mount(HrOscillation, { props });
    const { fillRect, moveTo, lineTo } = wrapper.get('canvas').element.getContext('2d')!;
    expect(vi.mocked(fillRect).mock.calls).toEqual([
      [40, 12, expect.closeTo(69.2), 160],
      [213, 12, expect.closeTo(69.2), 160],
    ]);
    expect(vi.mocked(moveTo).mock.calls.at(-1)?.[0]).toBe(40);
    expect(vi.mocked(lineTo).mock.calls.at(-1)?.[0]).toBe(386);
    expect(wrapper.text()).toContain('Breathing in');
  });

  it('keeps the breathing guide aligned when recording starts partway through an inhale', () => {
    const wrapper = mount(HrOscillation, {
      props: {
        ...props,
        hrData: [
          { time: 12, hr: 60 },
          { time: 22, hr: 70 },
        ],
      },
    });
    const { fillRect, moveTo, lineTo } = wrapper.get('canvas').element.getContext('2d')!;
    expect(vi.mocked(fillRect).mock.calls).toEqual([
      [expect.closeTo(-29.2), 12, expect.closeTo(138.4), 160],
      [expect.closeTo(316.8), 12, expect.closeTo(138.4), 160],
    ]);
    expect(vi.mocked(moveTo).mock.calls.at(-1)).toEqual([40, 142]);
    expect(vi.mocked(lineTo).mock.calls.at(-1)).toEqual([386, 42]);
  });

  it('draws nothing without beats and rescales the pulse on resize', async () => {
    const wrapper = mount(HrOscillation, { props: { ...props, hrData: [] } });
    const canvas = wrapper.get('canvas').element;
    const { fillText, lineTo } = canvas.getContext('2d')!;
    expect(fillText).not.toHaveBeenCalled();

    await wrapper.setProps(props);
    expect(fillText).toHaveBeenCalled();
    await resizeCanvas(canvas);
    expect(vi.mocked(lineTo).mock.calls.at(-1)?.[0]).toBe(486);
  });
});
