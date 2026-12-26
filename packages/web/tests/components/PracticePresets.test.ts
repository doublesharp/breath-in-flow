import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { nextTick } from 'vue';
import PracticePresets from '../../src/components/PracticePresets.vue';

const { useStorageMock } = vi.hoisted(() => ({ useStorageMock: vi.fn() }));
vi.mock('../../src/composables', () => ({ useStorage: useStorageMock }));
enableAutoUnmount(afterEach);

describe('PracticePresets.vue', () => {
  beforeEach(() => {
    useStorageMock.mockReset();
  });
  it('filters saved names and built-in descriptions without case or whitespace sensitivity', async () => {
    const config = { id: 'saved', name: 'Evening calm', inhaleTime: 4, exhaleTime: 6 };
    useStorageMock.mockReturnValue({ getAllConfigs: () => [config] });
    const wrapper = mount(PracticePresets);
    const search = wrapper.get('input[type="search"]');
    await search.setValue('  EVENING  ');
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('1 routine');
    expect(wrapper.findAll('[data-testid="saved-routine"]')).toHaveLength(1);
    expect(wrapper.find('[data-testid="load-coherent-breathing"]').exists()).toBe(false);
    await wrapper.get('[data-testid="saved-routine"] .routine-actions button').trigger('click');
    expect(wrapper.emitted('loadConfig')).toEqual([[config]]);
    await search.setValue('five-second');
    expect(wrapper.findAll('[data-testid="saved-routine"]')).toHaveLength(0);
    expect(wrapper.find('[data-testid="load-coherent-breathing"]').exists()).toBe(true);
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('1 routine');
  });

  it('clears a search with no matches and restores the library', async () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });
    const wrapper = mount(PracticePresets);
    await wrapper.get('input[type="search"]').setValue('no such routine');
    expect(wrapper.get('[data-testid="search-results"]').text()).toBe('0 routines');
    expect(wrapper.text()).toContain('No routines match');
    expect(wrapper.find('[data-testid="load-coherent-breathing"]').exists()).toBe(false);
    await wrapper.get('button[aria-label="Clear search"]').trigger('click');
    expect(wrapper.find('[data-testid="load-coherent-breathing"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('No routines match');
  });

  it('offers a create action from the empty saved library', async () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });
    const wrapper = mount(PracticePresets);
    await wrapper.get('[data-testid="create-preset"]').trigger('click');
    expect(wrapper.emitted('createConfig')).toEqual([[]]);
  });

  it('offers direct editing for a saved preset without emitting a load', async () => {
    const config = { id: 'saved', name: 'Evening calm', inhaleTime: 4, exhaleTime: 6 };
    useStorageMock.mockReturnValue({ getAllConfigs: () => [config] });
    const wrapper = mount(PracticePresets);

    await wrapper.get('button[aria-label="Edit Evening calm"]').trigger('click');

    expect(wrapper.emitted('edit-config')).toEqual([[config]]);
    expect(wrapper.emitted('loadConfig')).toBeUndefined();
  });
  it('shows empty state when no configs', async () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });

    const wrapper = mount(PracticePresets);
    expect(wrapper.text()).toContain('None yet');
  });

  it('renders config details including hold lines and extended hold info', async () => {
    const createdAt = new Date(2026, 10, 15, 12);
    const config = {
      id: 'c1',
      name: 'Test Config',
      createdAt,
      inhaleTime: 4,
      inhaleHoldTime: 3,
      exhaleTime: 5,
      exhaleHoldTime: 2,
      repetitions: 4,
      targetSets: 1,
      extendedHoldEnabled: true,
      extendedHoldType: 'EXHALE',
      extendedHoldMode: 'TIMED',
      extendedHoldDuration: 10,
      secondExtendedHoldEnabled: true,
      secondExtendedHoldType: 'INHALE',
      secondExtendedHoldMode: 'TIMED',
    };

    useStorageMock.mockReturnValue({ getAllConfigs: () => [config] });

    const wrapper = mount(PracticePresets);
    const text = wrapper.text();

    expect(text).toContain('Test Config');
    expect(text).toContain('Nov 15, 2026');
    const phases = wrapper.get('[data-testid="saved-routine"]').findAll('dl > div');
    expect(phases.map((phase) => phase.text())).toEqual([
      'Inhale4s',
      'Hold3s',
      'Exhale5s',
      'Hold2s',
    ]);
    expect(text).toContain('Exhale hold · 10s');
    expect(text).toContain('Inhale hold');
  });

  it('calls deleteConfig when confirmed', async () => {
    const deleteMock = vi.fn();
    const config = {
      id: 'c1',
      name: 'ToDelete',
      createdAt: new Date(),
      inhaleTime: 2,
      exhaleTime: 2,
      inhaleHoldTime: 0,
      exhaleHoldTime: 0,
      repetitions: 1,
      targetSets: 0,
      extendedHoldEnabled: false,
    };

    useStorageMock.mockReturnValue({ getAllConfigs: () => [config], deleteConfig: deleteMock });

    const wrapper = mount(PracticePresets, {
      attachTo: document.body,
    });

    // Click delete button
    const btn = wrapper.find('button[title="Delete routine"]');
    await btn.trigger('click');
    await nextTick();

    // Modal should be visible in document.body (Teleport)
    expect(document.body.textContent).toContain('Delete “ToDelete”?');

    // Click confirm delete button in modal
    const confirmBtn = document.body.querySelector('button.btn-danger') as HTMLElement;
    expect(confirmBtn).toBeTruthy();
    confirmBtn.click();
    await nextTick();

    expect(deleteMock).toHaveBeenCalledWith('c1');
    wrapper.unmount();
  });

  it('explains a failed deletion and lets it be retried', async () => {
    const config = { id: 'c1', name: 'ToDelete', inhaleTime: 2, exhaleTime: 2 };
    const deleteConfig = vi.fn().mockImplementationOnce(() => {
      throw new Error('Storage blocked');
    });
    useStorageMock.mockReturnValue({ getAllConfigs: () => [config], deleteConfig });
    const wrapper = mount(PracticePresets, { attachTo: document.body });
    await wrapper.get('button[aria-label="Delete ToDelete"]').trigger('click');
    const page = new DOMWrapper(document.body);

    await page.get('[role="alertdialog"] .btn-danger').trigger('click');
    expect(page.get('[role="alertdialog"] [role="alert"]').text()).toContain(
      'could not be deleted'
    );

    await page.get('[role="alertdialog"] .btn-danger').trigger('click');
    expect(deleteConfig).toHaveBeenCalledTimes(2);
    expect(page.find('[role="alertdialog"]').exists()).toBe(false);
  });

  it('isolates the delete modal and cancels with Escape without removing the preset', async () => {
    const deleteMock = vi.fn();
    const config = {
      id: 'c1',
      name: 'ToDelete',
      createdAt: new Date(),
      inhaleTime: 2,
      exhaleTime: 2,
      inhaleHoldTime: 0,
      exhaleHoldTime: 0,
      repetitions: 1,
      targetSets: 0,
      extendedHoldEnabled: false,
    };

    useStorageMock.mockReturnValue({ getAllConfigs: () => [config], deleteConfig: deleteMock });

    const wrapper = mount(PracticePresets, { attachTo: document.body });
    const trigger = wrapper.get<HTMLButtonElement>('button[aria-label="Delete ToDelete"]');
    trigger.element.focus();
    await trigger.trigger('click');
    await nextTick();

    const page = new DOMWrapper(document.body);
    const modalSelector =
      '[role="alertdialog"][aria-modal="true"][aria-labelledby="delete-preset-title"]';
    const modal = page.get(modalSelector);
    expect(modal.text()).toContain('Delete “ToDelete”?');
    const cancel = modal.get('button.btn-secondary');
    expect(document.activeElement).toBe(cancel.element);
    expect(trigger.element.closest('[inert]')).not.toBeNull();
    await cancel.trigger('keydown', { key: 'Escape' });
    expect(page.find(modalSelector).exists()).toBe(false);
    expect(document.activeElement).toBe(trigger.element);
    expect(trigger.element.closest('[inert]')).toBeNull();
    expect(deleteMock).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('ToDelete');
  });

  it('lists built-in routines and their load actions when there are no saved presets', () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });
    const wrapper = mount(PracticePresets);

    expect(wrapper.text()).toContain('Built-in routines');
    const coherentBreathing = wrapper.get('[data-testid="load-coherent-breathing"]');
    expect(coherentBreathing.element.tagName).toBe('BUTTON');
    expect(coherentBreathing.element.closest('article')?.querySelector('h4')?.textContent).toBe(
      'Coherent Breathing'
    );
    expect(wrapper.findAll('[data-testid="saved-routine"]')).toHaveLength(0);
  });

  it('uses a saved routine as it was saved', async () => {
    const mockConfig = {
      id: '1',
      name: 'Custom Breathing',
      inhaleTime: 4,
      inhaleHoldTime: 0,
      exhaleTime: 6,
      exhaleHoldTime: 0,
      repetitions: 5,
      extendedHoldEnabled: false,
      targetSets: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    useStorageMock.mockReturnValue({ getAllConfigs: () => [mockConfig], deleteConfig: vi.fn() });

    const wrapper = mount(PracticePresets);

    await wrapper.get(`button[aria-label="Use routine ${mockConfig.name}"]`).trigger('click');
    expect(wrapper.emitted('loadConfig')).toEqual([[mockConfig]]);
  });

  it('emits loadConfig when clicking preset button', async () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });

    const wrapper = mount(PracticePresets);

    const use = wrapper.get('[data-testid="load-coherent-breathing"]');
    expect(use.attributes('aria-label')).toBe('Use routine Coherent Breathing');
    await use.trigger('click');
    expect(wrapper.emitted('loadConfig')).toEqual([
      [
        expect.objectContaining({
          name: 'Coherent Breathing',
          inhaleTime: 5,
          exhaleTime: 5,
          targetSets: 1,
        }),
      ],
    ]);
  });

  it('shows diaphragm resistance guidance and emits only its validated breathing config', async () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });

    const wrapper = mount(PracticePresets);

    expect(wrapper.text()).toContain('Diaphragm Resistance Training — Starter');
    const guidanceButton = wrapper.get('[data-testid="guidance-diaphragm-resistance-starter"]');
    expect(guidanceButton.attributes('aria-expanded')).toBe('false');

    await guidanceButton.trigger('click');

    expect(guidanceButton.attributes('aria-expanded')).toBe('true');
    const card = wrapper
      .findAll('article')
      .find((article) => article.get('h4').text() === 'Diaphragm Resistance Training — Starter');
    expect(card).toBeDefined();
    expect(card!.findAll('h4')).toHaveLength(1);
    expect(card!.findAll('h5').map((heading) => heading.text())).toEqual([
      'Set up',
      'Technique',
      'Endurance',
      'Strengthening',
      'Precautions',
    ]);
    expect(wrapper.text()).toContain('Stop for dizziness');
    expect(wrapper.text()).toContain('purpose-designed inspiratory resistance trainer');

    await wrapper.get('[data-testid="load-diaphragm-resistance-starter"]').trigger('click');
    const emittedConfig = wrapper.emitted('loadConfig')?.at(-1)?.[0] as Record<string, unknown>;

    expect(emittedConfig).toMatchObject({
      name: 'Diaphragm Resistance Training — Starter',
      inhaleTime: 3,
      inhaleHoldTime: 1,
      exhaleTime: 4,
      exhaleHoldTime: 1,
      repetitions: 10,
      targetSets: 2,
      restBetweenSetsSeconds: 60,
      extendedHoldEnabled: false,
    });
    expect(emittedConfig.guidance).toBeUndefined();
    expect(emittedConfig.description).toBeUndefined();
  });

  it('brings a card into view when its guidance opens, but not when it closes', async () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });
    const scrollIntoView = vi.fn();
    const wrapper = mount(PracticePresets, { attachTo: document.body });
    const toggle = wrapper.get('[data-testid="guidance-cyclic-hyperventilation"]');
    expect(toggle.attributes('aria-label')).toBe('How to use Cyclic Hyperventilation Method');
    toggle.element.closest('article')!.scrollIntoView = scrollIntoView;

    await toggle.trigger('click');
    await flushPromises();
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({
      block: 'nearest',
      behavior: 'smooth',
    });

    await toggle.trigger('click');
    await flushPromises();
    expect(scrollIntoView).toHaveBeenCalledOnce();
  });

  it('shows the risks of cyclic hyperventilation before it can be loaded', async () => {
    useStorageMock.mockReturnValue({ getAllConfigs: () => [] });
    const wrapper = mount(PracticePresets);
    const card = wrapper
      .findAll('article')
      .find((article) => article.get('h4').text() === 'Cyclic Hyperventilation Method')!;
    expect(card.get('[data-testid="pattern-caution"]').text()).toContain(
      'Never practice this in water'
    );

    await card.get('[data-testid="guidance-cyclic-hyperventilation"]').trigger('click');
    expect(card.findAll('h5').map((heading) => heading.text())).toEqual([
      'Set up',
      'Technique',
      'Precautions',
    ]);
    expect(card.text()).toMatch(/pregnant.*epilepsy.*heart/);
  });

  it('gives the recommended coherent-breathing routine a finite completion target', async () => {
    const { guidedPresets } = await import('../../src/data/guidedPresets');
    const coherent = guidedPresets.find((preset) => preset.id === 'coherent-breathing');

    expect(coherent?.config.targetSets).toBe(1);
  });
});
