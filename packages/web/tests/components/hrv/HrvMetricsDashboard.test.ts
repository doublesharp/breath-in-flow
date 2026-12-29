import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import HrvMetricsDashboard from '@/components/hrv/HrvMetricsDashboard.vue';
import type {
  FrequencyDomainUnavailableReason,
  HRVAnalysis,
  PoincareUnavailableReason,
} from '@breath-in-flow/shared';
import { makeMeasurement, sampleAnalysis } from './fixtures';

describe('HrvMetricsDashboard', () => {
  const show = (changes: Partial<HRVAnalysis> = {}) =>
    mount(HrvMetricsDashboard, { props: { analysis: { ...sampleAnalysis, ...changes } } });

  it('shows every time-domain result with its unit', () => {
    const wrapper = show();
    const value = (label: string) => wrapper.get(`[data-label="${label}"] dd`).text();
    expect(value('Average pulse')).toBe('53 BPM');
    expect(value('RMSSD')).toBe('127.4 ms');
    expect(value('Pulse range')).toBe('48–67 BPM');
    expect(value('SDNN')).toBe('76.0 ms');
    expect(value('pNN50')).toBe('80.0%');
    expect(value('Mean interval')).toBe('1141 ms');
    expect(wrapper.text()).toContain('change from beat to beat');
    expect(wrapper.text()).not.toContain('HRV');
  });

  it('shows the share of each frequency band without absolute power', () => {
    const wrapper = show();
    const bands = wrapper.get('[data-testid="frequency-section"]');
    expect(bands.get('[data-label="LF share"] dd').text()).toBe('7.7%');
    expect(bands.get('[data-label="HF share"] dd').text()).toBe('92.3%');
    expect(bands.get('[data-label="LF/HF ratio"] dd').text()).toBe('0.08');
    expect(bands.text()).not.toContain('ms²');
    expect(wrapper.find('[data-testid="poincare-section"] canvas').exists()).toBe(true);
    expect(wrapper.find('[data-testid="short-protocol-note"]').exists()).toBe(false);
  });

  it.each(['warning', 'metric'])('shows short SDNN from its eligibility %s alone', (flag) => {
    const eligibility = makeMeasurement().eligibility!;
    eligibility.warnings = flag === 'warning' ? ['short-recording-sdnn'] : [];
    eligibility.availableMetrics = flag === 'metric' ? ['sdnn-short-recording'] : ['sdnn'];
    const wrapper = mount(HrvMetricsDashboard, {
      props: { analysis: sampleAnalysis, eligibility },
    });
    expect(wrapper.get('[data-label="SDNN"]').text()).toContain('Short recording');
    expect(wrapper.find('[data-testid="short-protocol-note"]').exists()).toBe(false);
  });

  it('says what Full Analysis adds instead of listing results a short reading never has', () => {
    const wrapper = show({
      frequencyDomain: { available: false, reason: 'protocol-not-supported' },
      poincare: { available: false, reason: 'protocol-not-supported' },
    });
    expect(wrapper.get('[data-label="SDNN"]').text()).toContain('Short recording');
    expect(wrapper.get('[data-testid="short-protocol-note"]').text()).toContain('Full Analysis');
    expect(wrapper.find('[data-testid="frequency-section"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="poincare-section"]').exists()).toBe(false);
  });

  it.each<[FrequencyDomainUnavailableReason, string]>([
    ['no-variability', 'enough beat-to-beat variation'],
    ['invalid-series', 'valid continuous series'],
    ['insufficient-beats', 'More clean detected beats'],
    ['too-many-artifacts', 'Signal quality was not stable enough'],
    ['insufficient-data', 'A longer clean recording'],
  ])('explains frequency results missing because of %s', (reason, message) => {
    const section = show({ frequencyDomain: { available: false, reason } }).get(
      '[data-testid="frequency-section"]'
    );
    expect(section.text()).toContain(message);
    expect(section.find('canvas').exists()).toBe(false);
  });

  it.each<[PoincareUnavailableReason, string]>([
    ['insufficient-data', 'More clean pulse intervals are needed'],
    ['low-signal-quality', 'Signal quality was not stable enough'],
    ['sensor-error', 'did not provide a valid interval series'],
  ])('explains a Poincaré plot missing because of %s', (reason, message) => {
    const section = show({ poincare: { available: false, reason } }).get(
      '[data-testid="poincare-section"]'
    );
    expect(section.text()).toContain(message);
    expect(section.find('canvas').exists()).toBe(false);
  });
});
