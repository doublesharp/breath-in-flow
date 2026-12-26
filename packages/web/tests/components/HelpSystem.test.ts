import { afterEach, describe, it, expect, vi } from 'vitest';
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import AppSettings from '../../src/components/AppSettings.vue';
import HeaderDialog from '../../src/components/HeaderDialog.vue';
import HelpSystem from '../../src/components/HelpSystem.vue';
import { getPulseSensors } from '../../src/constants/pulseSensors';

enableAutoUnmount(afterEach);

// Backup and support services are mocked so Settings can reach its restore
// confirmation without touching real storage or plugins.
const backupServiceMock = vi.hoisted(() => ({
  createBackup: vi.fn(),
  parseBackupFile: vi.fn(),
  parseBackupText: vi.fn(),
  restoreBackup: vi.fn(),
}));

vi.mock('@/services/appBackupService', () => ({
  createDefaultBackupService: vi.fn(() => backupServiceMock),
}));
vi.mock('@/services/supportService', () => ({
  sendSupportMessage: vi.fn().mockResolvedValue({ method: 'share' }),
  shareBackupFile: vi.fn().mockResolvedValue({ method: 'download' }),
  createSupportMessage: vi.fn(),
}));

function parsedBackupFixture() {
  return {
    exportedAt: '2026-07-01T10:00:00.000Z',
    data: {
      preferences: { version: 1, goal: 'RELAX' },
      configs: [{ id: 'c1' }],
      sessions: [{ id: 's1' }, { id: 's2' }],
      soundTheme: 'wood',
      lastConfig: null,
      measurements: [{ id: 'm1' }],
      assessments: [],
    },
  };
}

const helpDialog = () => document.body.querySelector<HTMLElement>('[data-testid="help-dialog"]');
const pressEscape = () => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  document.dispatchEvent(event);
  return event;
};

async function openHelp() {
  const wrapper = mount(HelpSystem, { attachTo: document.body });
  const trigger = wrapper.get<HTMLElement>('[aria-label="Open help"]');
  trigger.element.focus();
  await trigger.trigger('click');
  await flushPromises();
  return { wrapper, trigger: trigger.element };
}

async function openTopic(name: string) {
  const topic = [...helpDialog()!.querySelectorAll<HTMLButtonElement>('.help-topics button')].find(
    (button) => button.textContent?.trim() === name
  )!;
  topic.click();
  await flushPromises();
  return topic;
}

describe('HelpSystem.vue', () => {
  it('opens each topic at the top', async () => {
    await openHelp();
    const content = () => helpDialog()!.querySelector<HTMLElement>('.help-content')!;
    content().scrollTop = 240;
    await openTopic('Practice');
    expect(content().textContent).toContain('Breathing phases');
    expect(content().scrollTop).toBe(0);
  });

  it('switches from the first steps to accurate phase colors and routine instructions', async () => {
    await openHelp();
    const dialog = helpDialog()!;
    expect(dialog.querySelector('h2')?.textContent).toBe('Help');
    expect(dialog.textContent).toContain('Your first practice');
    expect(dialog.textContent).toContain('Follow the circle as it opens and closes');
    expect(dialog.textContent).toContain('follow the sun in Horizon view');

    const practice = await openTopic('Practice');
    expect(dialog.querySelectorAll('.help-topics [aria-pressed="true"]')).toHaveLength(1);
    expect(practice.getAttribute('aria-pressed')).toBe('true');
    expect(dialog.textContent).not.toContain('Your first practice');
    expect(dialog.textContent).toContain('Try one breath');
    expect(dialog.textContent).toContain('hides the countdown');
    for (const [phase, color] of [
      ['Inhale:', 'bg-(--color-inhale)'],
      ['Inhale hold:', 'bg-(--color-inhale-hold)'],
      ['Exhale:', 'bg-(--color-exhale)'],
      ['Exhale hold:', 'bg-(--color-exhale-hold)'],
    ]) {
      const label = Array.from(dialog.querySelectorAll('strong')).find(
        (element) => element.textContent === phase
      );
      expect(label).toBeDefined();
      expect(label!.parentElement?.previousElementSibling?.classList.contains(color)).toBe(true);
    }

    await openTopic('Routines');
    // Help uses the names on the controls it describes.
    for (const name of [
      'Adjust rhythm',
      'New routine',
      'Routine name',
      'Save routine',
      'Use routine',
    ])
      expect(dialog.textContent).toContain(name);

    await openTopic('Journal');
    expect(dialog.textContent).toContain('Open Settings to export a backup');
  });

  it('explains PRV limits, supported sensor instructions, and diaphragm safety', async () => {
    await openHelp();
    const dialog = helpDialog()!;
    await openTopic('Pulse');

    expect(dialog.textContent).toContain('Pulse Variability');
    const sensorCard = Array.from(dialog.querySelectorAll('.help-card')).find((card) =>
      card.textContent?.includes('Pulse sensors')
    )!;
    // Help uses the names people see on the Pulse tab.
    expect(
      Array.from(sensorCard.querySelectorAll('strong')).map((name) => name.textContent)
    ).toEqual(getPulseSensors().map(({ label }) => `${label}:`));
    expect(dialog.textContent).toContain('pulse-rate variability (PRV)');
    expect(dialog.textContent).not.toMatch(/\b(?:experimental|beta)\b/i);
    expect(dialog.textContent).toContain('five minutes');

    await openTopic('Techniques');
    expect(dialog.textContent).toContain('Diaphragm Resistance Training');
    expect(dialog.textContent).toContain('purpose-designed inspiratory resistance trainer');
    expect(dialog.textContent).toContain('Stop for dizziness');
  });

  it('isolates the page, focuses the close action, and restores focus after Escape', async () => {
    const { wrapper, trigger } = await openHelp();

    const dialog = helpDialog();
    expect(dialog?.getAttribute('role')).toBe('dialog');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('help-dialog-title');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close help');
    const background = Array.from(document.body.children).find((element) =>
      element.contains(trigger)
    ) as HTMLElement;
    expect(background.getAttribute('inert')).toBe('');
    expect(background.getAttribute('aria-hidden')).toBe('true');

    pressEscape();
    await wrapper.vm.$nextTick();
    expect(helpDialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(background.hasAttribute('inert')).toBe(false);
  });

  it('handles modal Escape without triggering the active background Escape action', async () => {
    const backgroundEscape = vi.fn();
    window.addEventListener('keydown', backgroundEscape);
    const { wrapper } = await openHelp();

    const escape = pressEscape();
    window.removeEventListener('keydown', backgroundEscape);
    await wrapper.vm.$nextTick();

    expect(helpDialog()).toBeNull();
    expect(escape.defaultPrevented).toBe(true);
    expect(backgroundEscape).not.toHaveBeenCalled();
  });
});

describe('HeaderDialog.vue', () => {
  it('scopes Escape to a confirmation inside Settings', async () => {
    backupServiceMock.parseBackupFile.mockResolvedValue(parsedBackupFixture());
    const wrapper = mount(HeaderDialog, {
      attachTo: document.body,
      props: { name: 'Settings', icon: 'settings' },
      slots: { default: AppSettings },
    });
    await wrapper.get('[aria-label="Open settings"]').trigger('click');
    await flushPromises();
    const settings = () => document.body.querySelector('[data-testid="settings-dialog"]');
    const confirmation = () =>
      document.body.querySelector('[data-testid="restore-confirm-dialog"]');
    expect(settings()!.querySelector('h2')!.textContent).toBe('Settings');

    const input = settings()!.querySelector<HTMLInputElement>(
      '[data-testid="import-backup-input"]'
    )!;
    const file = new File(['{}'], 'backup.json', { type: 'application/json' });
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flushPromises();
    expect(confirmation()).not.toBeNull();

    // Escape with the confirmation open cancels only the confirmation.
    pressEscape();
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(settings()).not.toBeNull();
    expect(backupServiceMock.restoreBackup).not.toHaveBeenCalled();

    // Escape again closes Settings.
    pressEscape();
    await flushPromises();
    expect(settings()).toBeNull();
  });
});
