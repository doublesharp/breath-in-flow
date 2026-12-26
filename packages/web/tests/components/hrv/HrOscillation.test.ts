import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import HrOscillation from '@/components/hrv/HrOscillation.vue';

describe('HrOscillation', () => {
  const props = {
    // Beats from 10 to 30 seconds into the breathing guide.
    hrData: Array.from({ length: 21 }, (_, i) => ({ time: 10 + i, hr: 65 + Math.sin(i) * 8 })),
    inhaleSeconds: 4,
    exhaleSeconds: 6,
  };

  it('shades every inhale of the breathing guide behind the pulse', () => {
    const { fillRect } = document.createElement('canvas').getContext('2d')!;
    vi.mocked(fillRect).mockClear();
    const wrapper = mount(HrOscillation, { props });

    const [first, second, ...others] = vi.mocked(fillRect).mock.calls;
    const pixelsPerSecond = (second[0] - first[0]) / 10;
    expect(others).toHaveLength(0);
    expect(first[2]).toBeCloseTo(4 * pixelsPerSecond);
    expect(second[2]).toBeCloseTo(4 * pixelsPerSecond);
    expect(wrapper.text()).toContain('Breathing in');
  });

  it('draws nothing without beats and redraws at the new size when the window is resized', async () => {
    const { fillText } = document.createElement('canvas').getContext('2d')!;
    vi.mocked(fillText).mockClear();
    const wrapper = mount(HrOscillation, { props: { ...props, hrData: [] } });
    expect(fillText).not.toHaveBeenCalled();

    await wrapper.setProps(props);
    expect(fillText).toHaveBeenCalled();
    vi.mocked(fillText).mockClear();
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(fillText).toHaveBeenCalled());
  });
});
