import { describe, it, expect, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { resizeCanvas } from './canvas';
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

  it('names both bands and marks their peaks, in the drawing and for screen readers', () => {
    const wrapper = mount(FrequencySpectrum, { props });
    const { fillText, arc, lineTo } = wrapper.get('canvas').element.getContext('2d')!;
    const drawnText = vi.mocked(fillText).mock.calls.map(([text]) => text);
    expect(drawnText).toEqual(expect.arrayContaining(['LF', 'HF', '0.15 Hz', '0.33 Hz']));
    const peaks = vi.mocked(arc).mock.calls.map(([x, y]) => [x, y]);
    expect(peaks).toEqual([
      [expect.closeTo(145.68), 92],
      [expect.closeTo(306.9), 52],
    ]);
    expect(vi.mocked(lineTo).mock.calls.slice(-5)).toEqual([
      [expect.closeTo(59.81), 162],
      peaks[0],
      [expect.closeTo(191.24), 142],
      peaks[1],
      [expect.closeTo(366.48), 167],
    ]);
    expect(wrapper.get('canvas').attributes('aria-label')).toBe(
      'Frequency spectrum. The LF peak is at 0.15 Hz and the HF peak at 0.33 Hz.'
    );
  });

  it('keeps adjacent peaks distinct in both the labels and the accessible summary', () => {
    const wrapper = mount(FrequencySpectrum, {
      props: {
        lfPeak: 0.149,
        hfPeak: 0.15,
        spectrum: [
          { frequency: 0.149, power: 10 },
          { frequency: 0.15, power: 10 },
        ],
      },
    });
    const canvas = wrapper.get('canvas');
    expect(canvas.attributes('aria-label')).toContain(
      'LF peak is at 0.149 Hz and the HF peak at 0.150 Hz'
    );
    const [lf, hf] = vi.mocked(canvas.element.getContext('2d')!.fillText).mock.calls.slice(-2);
    expect([lf[0], hf[0]]).toEqual(['0.149 Hz', '0.150 Hz']);
    expect(hf[1] - lf[1]).toBeGreaterThanOrEqual(60);
  });

  it('renders restored spectra larger than the argument limit', async () => {
    const wrapper = mount(FrequencySpectrum, { props: { ...props, spectrum: [] } });
    const context = wrapper.get('canvas').element.getContext('2d')!;
    // Recording every line segment would retain a million calls in the test runner.
    context.lineTo = () => {};
    const spectrum = Array(500_000).fill({ frequency: 0.15, power: 1 });
    Object.freeze(spectrum);
    await wrapper.setProps({ spectrum });
    expect(context.arc).toHaveBeenCalledTimes(2);
  });

  it('draws nothing from a single point and rescales the next spectrum on resize', async () => {
    const wrapper = mount(FrequencySpectrum, {
      props: { ...props, spectrum: props.spectrum.slice(0, 1) },
    });
    const canvas = wrapper.get('canvas').element;
    const { fillText, arc } = canvas.getContext('2d')!;
    expect(fillText).not.toHaveBeenCalled();

    await wrapper.setProps(props);
    expect(arc).toHaveBeenCalledTimes(2);
    await resizeCanvas(canvas);
    expect(vi.mocked(arc).mock.calls.at(-1)?.slice(0, 2)).toEqual([expect.closeTo(385.94), 52]);
  });
});
