import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import SignalQualityIndicator from '@/components/hrv/SignalQualityIndicator.vue';

describe('SignalQualityIndicator', () => {
  it.each([
    [1.5, 'ppg', '100%', 'Excellent signal'],
    [0.85, 'ppg', '85%', 'Excellent signal'],
    [0.75, 'scg', '75%', 'Good signal'],
    [0.5, 'ppg', '50%', 'Fair signal'],
    [0.35, 'ppg', '35%', 'Adjust finger position'],
    [0.35, 'scg', '35%', 'Hold very still'],
    [0.2, 'ppg', '20%', 'Poor signal. Check your finger'],
    [0.2, 'scg', '20%', 'Too much motion'],
    [-0.5, 'ppg', '0%', 'Poor signal. Check your finger'],
  ] as const)(
    'turns a quality of %s from %s into %s and "%s"',
    (quality, sensorType, percent, message) => {
      const wrapper = mount(SignalQualityIndicator, { props: { quality, sensorType } });
      expect(wrapper.get('span').text()).toBe(percent);
      expect(wrapper.get('p').text()).toBe(message);
    }
  );

  it('fills the ring with the signal and leaves it empty without one', async () => {
    const wrapper = mount(SignalQualityIndicator, { props: { quality: 0.75, sensorType: 'ppg' } });
    const level = () => wrapper.find('[data-testid="signal-level"]');
    expect(level().attributes('stroke-dashoffset')).toBe('0.25');
    await wrapper.setProps({ quality: 0 });
    expect(level().exists()).toBe(false);
  });
});
