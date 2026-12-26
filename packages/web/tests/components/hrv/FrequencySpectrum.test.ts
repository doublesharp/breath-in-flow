import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import FrequencySpectrum from '@/components/hrv/FrequencySpectrum.vue';

describe('FrequencySpectrum', () => {
  const props = {
    spectrum: [
      { frequency: 0, power: 0 },
      { frequency: 0.05, power: 100 },
      { frequency: 0.148, power: 800 },
      { frequency: 0.2, power: 300 },
      { frequency: 0.332, power: 1200 },
      { frequency: 0.4, power: 50 },
    ],
    lfPeak: 0.148,
    hfPeak: 0.332,
  };
  const { fillText, arc } = document.createElement('canvas').getContext('2d')!;
  const drawnText = () => vi.mocked(fillText).mock.calls.map(([text]) => text);

  it('names both bands and marks their peaks, in the drawing and for screen readers', () => {
    vi.mocked(fillText).mockClear();
    vi.mocked(arc).mockClear();
    const wrapper = mount(FrequencySpectrum, { props });

    expect(drawnText()).toEqual(expect.arrayContaining(['LF', 'HF', '0.15 Hz', '0.33 Hz']));
    expect(arc).toHaveBeenCalledTimes(2);
    expect(wrapper.get('canvas').attributes('aria-label')).toBe(
      'Frequency spectrum. The LF peak is at 0.15 Hz and the HF peak at 0.33 Hz.'
    );
  });

  it('draws nothing from a single point and redraws at the new size when the window is resized', async () => {
    vi.mocked(fillText).mockClear();
    const wrapper = mount(FrequencySpectrum, {
      props: { ...props, spectrum: props.spectrum.slice(0, 1) },
    });
    expect(fillText).not.toHaveBeenCalled();

    await wrapper.setProps(props);
    vi.mocked(fillText).mockClear();
    window.dispatchEvent(new Event('resize'));
    await vi.waitFor(() => expect(fillText).toHaveBeenCalled());
  });
});
