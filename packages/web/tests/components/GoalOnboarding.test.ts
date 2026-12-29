import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, it, expect } from 'vitest';
import GoalOnboarding from '@/components/GoalOnboarding.vue';

enableAutoUnmount(afterEach);

describe('GoalOnboarding', () => {
  it('renders a labelled dialog with exactly four named goal choices when open', () => {
    const wrapper = mount(GoalOnboarding, { props: { open: true } });

    const dialog = wrapper.get('[role="dialog"]');
    expect(dialog.attributes('aria-labelledby')).toBe('goal-onboarding-title');
    expect(wrapper.find('#goal-onboarding-title').exists()).toBe(true);
    expect(wrapper.findAll('input[name="wellness-goal"]')).toHaveLength(4);
    expect(dialog.classes()).toContain('flow-overlay');
    expect(wrapper.get('[data-testid="goal-onboarding-card"]').classes()).toEqual(
      expect.arrayContaining(['max-h-full', 'w-full', 'min-w-0', 'flow-paper'])
    );
    const actions = wrapper.get('[data-testid="goal-onboarding-actions"]');
    // WebKit moves a sticky row to its place only after the dialog has opened.
    expect(actions.classes()).not.toContain('sticky');
    expect(actions.element.previousElementSibling?.classList.contains('overflow-y-auto')).toBe(
      true
    );
    expect(actions.get('button').attributes('disabled')).toBeDefined();
    expect(actions.get('#goal-selection-hint').text()).toBe('Select a goal to continue');
  });

  it('renders nothing while closed', () => {
    const wrapper = mount(GoalOnboarding, { props: { open: false } });
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
  });

  it('discards a dismissed selection and restores the initial hint when reopened', async () => {
    const wrapper = mount(GoalOnboarding, { props: { open: true } });
    const save = () => wrapper.get('[data-testid="save-goal"]');
    expect(save().attributes('aria-describedby')).toBe('goal-selection-hint');
    await wrapper.get('[data-testid="goal-relax"]').setValue();
    expect(wrapper.find('#goal-selection-hint').exists()).toBe(false);
    expect(save().attributes('disabled')).toBeUndefined();
    expect(save().attributes('aria-describedby')).toBeUndefined();
    expect(wrapper.emitted('select')).toBeUndefined();
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    expect(wrapper.find('input:checked').exists()).toBe(false);
    expect(save().attributes('disabled')).toBeDefined();
    expect(wrapper.get('#goal-selection-hint').text()).toBe('Select a goal to continue');
  });

  it.each([
    ['Relax and unwind', 'RELAX'],
    ['Train my diaphragm', 'TRAIN_DIAPHRAGM'],
    ['Build a consistent habit', 'BUILD_CONSISTENCY'],
    ['Explore pulse variability', 'EXPLORE_PULSE_VARIABILITY'],
  ])('selects %s through its label', async (name, goal) => {
    const wrapper = mount(GoalOnboarding, { attachTo: document.body, props: { open: true } });
    const label = wrapper.findAll('label').find((item) => item.text().startsWith(name))!;
    await label.trigger('click');
    expect(label.get('input[type="radio"]').element).toHaveProperty('checked', true);
    await wrapper.get('[data-testid="save-goal"]').trigger('click');
    expect(wrapper.emitted('select')).toEqual([[goal]]);
  });

  it('wraps from the heading and treats the chosen radio as the single group tab stop', async () => {
    const wrapper = mount(GoalOnboarding, { attachTo: document.body, props: { open: true } });
    await flushPromises();
    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
      document.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    expect(document.activeElement).toBe(wrapper.get('h2').element);
    tab(true);
    expect(document.activeElement).toBe(wrapper.get('input').element);
    const selected = wrapper.get('[data-testid="goal-consistency"]');
    await selected.setValue();
    const save = wrapper.get<HTMLButtonElement>('[data-testid="save-goal"]').element;
    save.focus();
    tab();
    expect(document.activeElement).toBe(selected.element);
    tab(true);
    expect(document.activeElement).toBe(save);
  });
});
