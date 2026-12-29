import { afterEach, describe, it, expect, vi } from 'vitest';
import { nextTick } from 'vue';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import BreathingVisualizer from '../../src/components/BreathingVisualizer.vue';
import BreathingPressureField from '../../src/components/BreathingPressureField.vue';
import { DEFAULT_BREATHING_CONFIG } from '@breath-in-flow/shared';

afterEach(() => vi.unstubAllGlobals());
enableAutoUnmount(afterEach);

function mountGuide(overrides: Partial<InstanceType<typeof BreathingVisualizer>['$props']> = {}) {
  return mount(BreathingVisualizer, {
    props: {
      phase: 'INHALE',
      currentTime: 2,
      totalTime: 4,
      scale: 0.8,
      isRunning: true,
      ...overrides,
    },
  });
}

function energy(wrapper: ReturnType<typeof mountGuide>) {
  const { r, opacity, fill } = wrapper.get('[data-testid="pressure-energy"]').attributes();
  return { r, opacity, fill };
}

function reducedMotion() {
  const addEventListener = vi.fn();
  const removeEventListener = vi.fn();
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener, removeEventListener }));
  return { addEventListener, removeEventListener };
}

describe('BreathingVisualizer', () => {
  it('announces the phase without announcing each countdown change', async () => {
    const wrapper = mountGuide({ totalTime: 2, scale: 0.6 });
    const announcement = wrapper.get('[role="status"]');
    expect(announcement.text()).toBe('Inhale');
    await wrapper.setProps({ currentTime: 1 });
    expect(announcement.text()).toBe('Inhale');
    await wrapper.setProps({ phase: 'EXHALE' });
    expect(announcement.text()).toBe('Exhale');
  });

  it('uses the configured exhale duration for the instruction', () => {
    const wrapper = mountGuide({
      phase: 'EXHALE',
      config: { ...DEFAULT_BREATHING_CONFIG, exhaleTime: 4 },
    });
    expect(wrapper.get('.sr-only').text()).toBe('Breathe out steadily');
  });

  it.each([
    [0, 'Hold as long as comfortable'],
    [15, 'Hold for the timer'],
  ])('matches the extended-hold instruction to a %ss timer', (totalTime, instruction) => {
    const wrapper = mountGuide({
      phase: 'EXTENDED_EXHALE_HOLD',
      currentTime: totalTime,
      totalTime,
    });
    expect(wrapper.get('.sr-only').text()).toBe(instruction);
  });

  it.each([
    ['a countdown', 10, 4.2, '5'],
    ['a tolerance hold', 0, 45.2, '45'],
  ])('shows %s the way it will be recorded', (_name, totalTime, currentTime, shown) => {
    const wrapper = mountGuide({ phase: 'EXTENDED_EXHALE_HOLD', currentTime, totalTime });
    expect(wrapper.get('[data-testid="phase-time"]').text()).toBe(shown);
  });

  it('glides to the breathing scale over one timer tick', () => {
    const style = mountGuide().get('.breathing-circle').attributes('style');
    expect(style).toContain('scale(0.8)');
    expect(style).toContain('transition: transform 0.1s linear');
  });

  it('preserves the circle and pressure while paused and names the phase to resume', async () => {
    const wrapper = mountGuide({ phase: 'EXHALE', scale: 0.86 });
    const circle = wrapper.get('.breathing-circle');
    const activeTransform = circle.attributes('style');
    const beforePause = energy(wrapper);

    await wrapper.setProps({ phase: 'PAUSED', pausedPhase: 'EXHALE', scale: 0.8 });
    expect(circle.attributes('style')).toBe(activeTransform);
    expect(energy(wrapper)).toEqual(beforePause);
    expect(wrapper.get('.phase-pill').text()).toBe('Exhale\nPaused');
    await wrapper.setProps({ pausedPhase: 'EXTENDED_EXHALE_HOLD' });
    expect(wrapper.get('.phase-pill').text()).toBe('Exhale hold\nPaused');
  });

  it('keeps a paused hold neutral across a switch to the horizon and back', async () => {
    const wrapper = mountGuide({ phase: 'INHALE_HOLD', scale: 1 });
    const initial = energy(wrapper);
    await wrapper.setProps({
      phase: 'PAUSED',
      pausedPhase: 'INHALE_HOLD',
      horizon: true,
      scale: 0.8,
    });
    expect(wrapper.find('.sun').exists()).toBe(true);
    await wrapper.setProps({ horizon: false });
    expect(wrapper.get('.pressure-field').attributes('data-pressure-state')).toBe('neutral');
    expect(energy(wrapper)).toMatchObject({ r: initial.r, opacity: initial.opacity });
  });

  it('uses one motion listener and freezes scale and pressure while still announcing phases', async () => {
    const { addEventListener, removeEventListener } = reducedMotion();
    const wrapper = mountGuide({ currentTime: 3, scale: 0.7 });
    const circle = wrapper.get('.breathing-circle');
    const initialTransform = circle.attributes('style');
    const initial = energy(wrapper);

    await wrapper.setProps({ scale: 1, currentTime: 1, phase: 'INHALE_HOLD' });
    expect(circle.attributes('style')).toBe(initialTransform);
    expect(energy(wrapper)).toEqual(initial);
    expect(wrapper.get('[role="status"]').text()).toBe('Hold');
    expect(addEventListener).toHaveBeenCalledExactlyOnceWith('change', expect.any(Function));
    const listener = addEventListener.mock.calls[0][1];
    wrapper.unmount();
    expect(removeEventListener).toHaveBeenCalledExactlyOnceWith('change', listener);
  });

  it('resynchronizes with the current phase when motion is reenabled', async () => {
    const { addEventListener } = reducedMotion();
    const wrapper = mountGuide({ scale: 0.6 });
    const change = addEventListener.mock.calls[0][1];
    await wrapper.setProps({ phase: 'EXHALE_HOLD', scale: 1 });
    change({ matches: false });
    await nextTick();
    expect(wrapper.get('.pressure-field').attributes('data-pressure-state')).toBe('neutral');
    expect(wrapper.get('.breathing-circle').attributes('style')).toContain('scale(1)');
    const neutral = energy(wrapper);
    change({ matches: true });
    await wrapper.setProps({ phase: 'EXHALE', scale: 0.7 });
    expect(energy(wrapper)).toEqual(neutral);
  });

  it('drives the pressure field from the breathing scale', async () => {
    const wrapper = mountGuide({ currentTime: 4, scale: 0.6 });
    const field = wrapper.getComponent(BreathingPressureField);
    expect(field.props('scale')).toBe(0.6);
    expect(field.props('phase')).toBe('INHALE');

    await wrapper.setProps({ currentTime: 2, scale: 0.8 });
    expect(field.props('scale')).toBe(0.8);
  });

  it('fills the field and the timer veil with local radial gradients', () => {
    const wrapper = mountGuide();
    const field = wrapper.get('.pressure-field');
    expect(field.find('[data-pressure-point]').exists()).toBe(false);
    const layers = field.findAll('g > circle');
    expect(layers).toHaveLength(4);
    for (const layer of layers) {
      const id = layer.attributes('fill')?.match(/^url\(#([^)]+)\)$/)?.[1];
      expect(id).toBeTruthy();
      const gradient = field.get('defs [id="' + id + '"]');
      expect(gradient.element.tagName.toLowerCase()).toBe('radialgradient');
      const stops = gradient.findAll('stop');
      expect(stops[0].attributes('offset')).toBe('0%');
      expect(stops.at(-1)?.attributes('offset')).toBe('100%');
      const colors = stops.map((stop) => [
        stop.attributes('stop-color'),
        stop.attributes('stop-opacity'),
      ]);
      expect(colors[0]).not.toEqual(colors.at(-1));
    }
    const veil = field.get('[data-testid="pressure-center-veil"]');
    expect(veil.attributes('fill')).toMatch(/^url\(#pressure-center-[^)]+\)$/);
    expect(veil.attributes()).toMatchObject({ cx: '50', cy: '50', r: '29' });
  });

  it('builds pressure through inhale and releases it through exhale', async () => {
    const wrapper = mountGuide({ scale: 0.6 });
    const lowPressure = Number(energy(wrapper).opacity);
    await wrapper.setProps({ scale: 1 });
    const highPressure = Number(energy(wrapper).opacity);
    expect(highPressure).toBeGreaterThan(lowPressure);
    await wrapper.setProps({ phase: 'EXHALE', scale: 0.78 });
    expect(Number(energy(wrapper).opacity)).toBeLessThan(highPressure);
  });

  it('renders regular and extended holds at one steady neutral level', async () => {
    const wrapper = mountGuide({ scale: 1, phase: 'INHALE_HOLD' });
    const initial = energy(wrapper);
    await wrapper.setProps({ scale: 0.6, phase: 'EXTENDED_EXHALE_HOLD' });
    expect(energy(wrapper)).toEqual(initial);
    expect(wrapper.get('.pressure-field').attributes('data-pressure-state')).toBe('neutral');
  });

  it('shows elapsed progress for a running timed phase', () => {
    const ring = mountGuide().get('[data-testid="phase-progress-ring"]');
    expect(ring.get('span').attributes('style')).toContain('rotate(180deg)');
  });

  it.each([
    ['an idle guide', { phase: 'IDLE', isRunning: false, totalTime: 0 }],
    ['a stopped guide with a duration', { isRunning: false }],
    ['a running tolerance hold', { phase: 'EXTENDED_INHALE_HOLD', totalTime: 0 }],
    ['a focused timed breath', { focusMode: true }],
  ] as const)('hides the progress ring for %s', (_description, props) => {
    expect(mountGuide(props).find('[data-testid="phase-progress-ring"]').exists()).toBe(false);
  });

  it('rounds the displayed countdown up', () => {
    const wrapper = mountGuide({ currentTime: 3.5 });
    expect(wrapper.get('[data-testid="phase-time"]').text()).toBe('4');
  });

  it('shows a completion mark instead of a meaningless zero timer', () => {
    const wrapper = mountGuide({
      phase: 'SESSION_COMPLETE',
      currentTime: 0,
      totalTime: 0,
      scale: 1,
      isRunning: false,
    });
    expect(wrapper.find('[data-testid="completion-mark"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="phase-time"]').exists()).toBe(false);
  });

  it('hides the zero timer when paused during SET_COMPLETE', () => {
    const wrapper = mountGuide({
      phase: 'PAUSED',
      pausedPhase: 'SET_COMPLETE',
      currentTime: 0,
      totalTime: 0,
    });
    expect(wrapper.find('[data-testid="phase-time"]').exists()).toBe(false);
  });

  it.each([
    ['INHALE', 'Inhale', ''],
    ['INHALE_HOLD', 'Hold', 'phase-pill-clay'],
    ['EXHALE', 'Exhale', ''],
    ['EXHALE_HOLD', 'Hold', 'phase-pill-clay'],
    ['EXTENDED_INHALE_HOLD', 'Hold', 'phase-pill-clay'],
    ['EXTENDED_EXHALE_HOLD', 'Hold', 'phase-pill-clay'],
    ['SET_REST', 'Rest', ''],
    ['SET_COMPLETE', 'Set complete', ''],
    ['SESSION_COMPLETE', 'Well done', ''],
    ['PAUSED', 'Paused', 'phase-pill-paused'],
    ['IDLE', 'Ready', ''],
  ] as const)('labels and styles the %s cue', (phase, label, style) => {
    const cue = mountGuide({ phase }).get('[role="status"]');
    expect(cue.text()).toBe(label);
    expect(cue.classes()).toContain('phase-pill');
    if (style) expect(cue.classes()).toContain(style);
  });
});
