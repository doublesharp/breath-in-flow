import { mount } from '@vue/test-utils';
import { describe, it, expect } from 'vitest';
import RecommendedActions from '@/components/RecommendedActions.vue';
import { recommendedRoutine } from '@/services/recommendationService';
import type { BreathingConfig } from '@breath-in-flow/shared';

describe('RecommendedActions', () => {
  it('starts or adjusts a copy of the recommended routine', async () => {
    const routine = recommendedRoutine('RELAX')!;
    const wrapper = mount(RecommendedActions, { props: { routine } });
    expect(wrapper.get('summary').text()).toBe('Recommended · Stress Relief (Quick)');

    const start = wrapper.get('[data-testid="start-recommended"]');
    expect(start.text()).toBe('Start 1m 36s');
    await start.trigger('click');
    await wrapper.get('[data-testid="adjust-recommended"]').trigger('click');
    for (const action of ['start', 'adjust']) {
      const [emitted] = wrapper.emitted(action)![0] as [BreathingConfig];
      expect(emitted).toEqual(routine.config);
      emitted.name = 'Changed';
    }
    expect(routine.config.name).toBe('Stress Relief (Quick)');
  });

  it('offers a pulse reading when the goal has no routine', async () => {
    const wrapper = mount(RecommendedActions);

    expect(wrapper.find('[data-testid="start-recommended"]').exists()).toBe(false);
    await wrapper.get('[data-testid="open-lab"]').trigger('click');
    expect(wrapper.emitted('openLab')).toHaveLength(1);
  });
});
