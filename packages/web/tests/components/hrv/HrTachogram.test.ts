import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mount } from '@vue/test-utils';
import HrTachogram from '@/components/hrv/HrTachogram.vue';

describe('HrTachogram', () => {
  const frames = new Map<number, FrameRequestCallback>();
  let lastFrame = 0;
  const drawFrame = () => {
    const due = [...frames.values()];
    frames.clear();
    due.forEach((frame) => frame(0));
  };

  beforeEach(() => {
    frames.clear();
    vi.stubGlobal('requestAnimationFrame', (frame: FrameRequestCallback) => {
      frames.set(++lastFrame, frame);
      return lastFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  });
  afterEach(() => vi.unstubAllGlobals());

  const beats = (count: number, quality = 0.9) =>
    Array.from({ length: count }, (_, i) => ({ time: 100 + i, hr: 60 + (i % 3), quality }));

  it('scales to the visible window so one early outlier cannot flatten the rest', () => {
    const wrapper = mount(HrTachogram, {
      props: { hrData: [{ time: 2, hr: 150, quality: 0.2 }, ...beats(30)], duration: 20 },
    });
    const fillText = vi.mocked(wrapper.get('canvas').element.getContext('2d')!.fillText);
    fillText.mockClear();
    drawFrame();

    const bpmLabels = fillText.mock.calls.map(([text]) => Number(text)).filter(Number.isFinite);
    expect(bpmLabels).toContain(60);
    expect(Math.max(...bpmLabels)).toBeLessThan(75);
    expect(wrapper.get('[data-testid="current-pulse"]').text()).toBe('62 BPM');
  });

  it('skips old points when drawing a long recording', async () => {
    const points = beats(3_600);
    const seen = vi.fn();
    Object.defineProperty(points[1200], 'time', {
      get: () => {
        seen();
        return 1300;
      },
    });
    const wrapper = mount(HrTachogram, { props: { hrData: points, duration: 60 } });
    drawFrame();
    seen.mockClear();
    await wrapper.setProps({ duration: 30 });
    drawFrame();
    expect(seen).not.toHaveBeenCalled();
  });

  it('dots the line where the signal was weak and explains why', async () => {
    const wrapper = mount(HrTachogram, { props: { hrData: beats(5) } });
    const ctx = wrapper.get('canvas').element.getContext('2d')!;
    const dashes = () =>
      vi.mocked(ctx.setLineDash).mock.calls.filter(([dash]) => [...dash].length > 0);
    vi.mocked(ctx.setLineDash).mockClear();
    drawFrame();
    expect(dashes()).toHaveLength(0);
    expect(wrapper.text()).not.toContain('weak');

    await wrapper.setProps({ hrData: [...beats(5), { time: 105, hr: 61, quality: 0.1 }] });
    drawFrame();
    expect(dashes()).toHaveLength(1);
    expect(wrapper.text()).toContain('Dotted where the signal was weak.');
  });

  it('redraws once per frame instead of running a continuous animation loop', async () => {
    const wrapper = mount(HrTachogram, { props: { hrData: [] } });
    expect(wrapper.find('[data-testid="current-pulse"]').exists()).toBe(false);
    drawFrame();
    expect(frames.size).toBe(0);

    await wrapper.setProps({ hrData: beats(2) });
    await wrapper.setProps({ hrData: beats(3) });
    expect(frames.size).toBe(1);
  });
});
