import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOMWrapper, enableAutoUnmount, flushPromises, mount } from '@vue/test-utils';
import {
  DEFAULT_BREATHING_CONFIG,
  type BreathingConfig,
  type ExtendedHoldRecord,
  type Session,
} from '@breath-in-flow/shared';
import { SESSIONS_STORAGE_KEY } from '@/constants/storageKeys';
import { goBackInModal } from '@/composables/useModalIsolation';
import SessionHistory from '@/components/SessionHistory.vue';
import { resetStorageForTesting, useStorage } from '@/composables/useStorage';

enableAutoUnmount(afterEach);

const storage = useStorage();
const now = new Date(2026, 6, 22, 18, 30);

const hold = (type: ExtendedHoldRecord['type'], actualDuration: number): ExtendedHoldRecord => ({
  type,
  mode: 'TOLERANCE',
  actualDuration,
  completedAt: now,
});

// Sessions are listed newest first, so the last one added is the first row.
function addSession(
  name: string,
  updates: Partial<Session> = {},
  { holds = [], ...config }: Partial<BreathingConfig> & { holds?: ExtendedHoldRecord[] } = {}
): Session {
  const { id } = storage.createSession({
    ...DEFAULT_BREATHING_CONFIG,
    targetSets: 1,
    ...config,
    name,
  });
  return storage.updateSession(id!, {
    status: 'COMPLETED',
    startedAt: now,
    completedAt: now,
    completedSets: 1,
    sets: [
      {
        setNumber: 1,
        completedRepetitions: 4,
        extendedHolds: holds,
        startedAt: now,
        completedAt: now,
      },
    ],
    ...updates,
  })!;
}

const page = new DOMWrapper(document.body);
const mountJournal = () => mount(SessionHistory, { attachTo: document.body });
const rows = () => page.findAll('[data-testid="session-card"]');
const rowNames = () => rows().map((row) => row.get('b').text());
const sheet = () => page.find('[data-testid="session-details"]');
const button = (label: string) =>
  page.findAll('button').find((candidate) => candidate.text() === label)!;
const notes = () => page.get<HTMLTextAreaElement>('#journal-note');
// Reads neighbouring elements as separate words, the way they are laid out and announced.
const text = ({ element }: { element: Element }) =>
  element.innerHTML
    .replace(/<[^>]*>|&nbsp;|\s/g, ' ')
    .replace(/ +/g, ' ')
    .trim();
const details = () =>
  page
    .findAll('.metric-rows > div')
    .map((row) => [row.get('dt').text(), row.get('dd').text().trim()]);

function delayJournalWrite() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => (release = resolve));
  const request = vi.fn((_key: string, write: () => void) => ready.then(write));
  vi.stubGlobal('navigator', { locks: { request } });
  return async () => {
    expect(request).toHaveBeenCalledExactlyOnceWith(SESSIONS_STORAGE_KEY, expect.any(Function));
    release();
    await flushPromises();
  };
}

async function tryDismissing(dialog: Pick<DOMWrapper<Element>, 'trigger'>) {
  await dialog.trigger('click');
  await dialog.trigger('keydown', { key: 'Escape' });
  expect(goBackInModal()).toBe(true);
}

function failWrites() {
  const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  return () => setItem.mockRestore();
}

describe('SessionHistory.vue', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    localStorage.clear();
    resetStorageForTesting();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('moves the Journal window to the new day after the app wakes', async () => {
    addSession('Evening');
    const wrapper = mountJournal();
    vi.setSystemTime(new Date(2026, 6, 23));
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.findAll('.journal-week b').at(-1)?.text()).toBe('23');
  });

  it('sums up a session in its row and opens it in full', async () => {
    addSession(
      'Extended practice',
      {
        checkIn: { before: 2, after: 4, comment: 'Felt easier by the end' },
        notes: 'Window open',
      },
      {
        inhaleHoldTime: 3,
        exhaleHoldTime: 2,
        holds: [hold('EXHALE', 67.6), hold('INHALE', 25), hold('EXHALE', 46)],
      }
    );
    mountJournal();
    expect(text(rows()[0])).toBe(
      'Extended practice Today, 6:30 PM · 3m 19s · 1m 8s hold ' +
        'Felt uncomfortable before. Felt comfortable after. Felt easier by the end Window open'
    );
    expect(rows()[0].element.textContent).toContain('comfortable after.\u00a0Felt easier');

    (rows()[0].element as HTMLElement).focus();
    await rows()[0].trigger('click');
    await flushPromises();
    expect(sheet().attributes('aria-modal')).toBe('true');
    expect(document.activeElement).toBe(page.get('#session-details-title').element);
    expect(text(page.get('#session-details-title + p'))).toBe('Today, 6:30 PM');
    expect(text(page.get('.session-totals'))).toBe('Time 3m 19s Breaths 4 Longest hold 1m 8s');
    expect(details()).toEqual([
      ['Rhythm', '4s in · 3s hold · 4s out · 2s hold'],
      ['Inhale hold', '25s'],
      ['Exhale holds', '1m 8s · 46s'],
      ['Felt before', 'Uncomfortable'],
      ['Felt after', 'Comfortable'],
    ]);
    const comment = page.get('blockquote');
    expect(comment.text()).toBe('“Felt easier by the end”');
    expect(comment.element.previousElementSibling?.textContent).toBe('Check-in note');
    expect(notes().element.value).toBe('Window open');

    await button('Done').trigger('click');
    expect(sheet().exists()).toBe(false);
    expect(document.activeElement).toBe(rows()[0].element);
  });

  it('leaves out holds, feelings and words that a session does not have', async () => {
    addSession('Simple practice');
    mountJournal();
    expect(text(rows()[0])).toBe('Simple practice Today, 6:30 PM · 32s');

    await rows()[0].trigger('click');
    expect(details()).toEqual([['Rhythm', '4s in · 4s out']]);
    expect(page.find('blockquote').exists()).toBe(false);
  });

  it('says when a session did not run to its end', async () => {
    addSession('Stopped', { status: 'CANCELLED' });
    addSession('Running', { status: 'IN_PROGRESS', sets: [] });
    mountJournal();
    expect(rows().map(text)).toEqual([
      'Running Today, 6:30 PM · In progress',
      'Stopped Today, 6:30 PM · 32s · Ended early',
    ]);

    await rows()[1].trigger('click');
    expect(text(page.get('#session-details-title + p'))).toBe('Today, 6:30 PM · Ended early');
  });

  it('counts only completed sessions in the local week', () => {
    addSession('Older', { startedAt: new Date(2026, 6, 15, 18, 30) });
    addSession('Stopped', { status: 'CANCELLED' });
    addSession('Finished');
    const wrapper = mountJournal();
    expect(wrapper.findAll('.journal-week li')).toHaveLength(7);
    expect(wrapper.findAll('.journal-week li.practiced')).toHaveLength(1);
    expect(wrapper.text()).toContain('1 session in the last seven days');
  });

  it('starts a new user with a practice instead of an empty list', async () => {
    const wrapper = mountJournal();
    expect(wrapper.text()).toContain('Your journal starts with one practice');
    expect(wrapper.find('.journal-week').exists()).toBe(false);
    expect(wrapper.findAll('button').map((item) => item.text())).toEqual(['Start a practice']);
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('practice')).toHaveLength(1);
  });

  it('opens analytics, and practices the recorded rhythm again', async () => {
    const { configSnapshot } = addSession('Evening', {}, { inhaleTime: 5, exhaleTime: 7 });
    const wrapper = mountJournal();
    await button('Analytics').trigger('click');
    expect(wrapper.emitted('analytics')).toHaveLength(1);

    await rows()[0].trigger('click');
    await notes().setValue('Once more');
    await button('Practice again').trigger('click');
    expect(wrapper.emitted('repeat')).toEqual([[configSnapshot]]);
    expect(storage.getAllSessions()[0].notes).toBe('Once more');
  });

  it.each([
    ['Done', () => button('Done').trigger('click')],
    ['Escape', () => notes().trigger('keydown', { key: 'Escape' })],
    ['a tap beside it', () => sheet().trigger('click')],
  ])('saves the notes when %s closes the session', async (_name, close) => {
    addSession('Evening', { notes: 'First version' });
    mountJournal();
    await rows()[0].trigger('click');
    await notes().setValue('  Slept well  ');
    await close();
    expect(sheet().exists()).toBe(false);
    expect(storage.getAllSessions()[0].notes).toBe('Slept well');
    expect(rows()[0].text()).toContain('Slept well');

    await rows()[0].trigger('click');
    await notes().setValue('');
    await close();
    expect(storage.getAllSessions()[0].notes).toBeUndefined();
    expect(rows()[0].text()).not.toContain('Slept well');
  });

  it('keeps typed notes on screen until they are saved or given up', async () => {
    addSession('Evening', { notes: 'Before' });
    mountJournal();
    await rows()[0].trigger('click');
    await notes().setValue('After');
    let allowWrites = failWrites();
    await button('Done').trigger('click');
    expect(page.get('.task-actions [role="alert"]').text()).toContain('could not be saved');
    expect(notes().element.value).toBe('After');
    allowWrites();
    await button('Try again').trigger('click');
    expect(sheet().exists()).toBe(false);
    expect(storage.getAllSessions()[0].notes).toBe('After');

    await rows()[0].trigger('click');
    await notes().setValue('Never saved');
    allowWrites = failWrites();
    await button('Done').trigger('click');
    await button('Close without saving').trigger('click');
    allowWrites();
    expect(sheet().exists()).toBe(false);
    expect(storage.getAllSessions()[0].notes).toBe('After');
  });

  it('finishes Practice again once after a retry, with no chance to discard a queued write', async () => {
    const { configSnapshot } = addSession('Evening');
    const wrapper = mountJournal();
    await rows()[0].trigger('click');
    await notes().setValue('Typed here');
    const allowWrites = failWrites();
    await button('Practice again').trigger('click');
    allowWrites();
    const finish = delayJournalWrite();
    await button('Try again').trigger('click');
    expect(notes().element.readOnly).toBe(true);
    expect(button('Try again').attributes('disabled')).toBeDefined();
    expect(button('Close without saving').attributes('disabled')).toBeDefined();
    await tryDismissing(sheet());
    expect(wrapper.emitted('repeat')).toBeUndefined();
    await finish();
    expect(wrapper.emitted('repeat')).toEqual([[configSnapshot]]);
    expect(storage.getAllSessions()[0].notes).toBe('Typed here');
  });

  it('keeps the editor open when a session disappears during the update', async () => {
    addSession('Evening');
    const wrapper = mountJournal();
    await rows()[0].trigger('click');
    await notes().setValue('Still needed');
    const getItem = localStorage.getItem.bind(localStorage);
    let reads = 0;
    vi.spyOn(localStorage, 'getItem').mockImplementation((key) => {
      if (key === SESSIONS_STORAGE_KEY && ++reads === 2) localStorage.removeItem(key);
      return getItem(key);
    });
    await button('Practice again').trigger('click');
    expect(wrapper.emitted('repeat')).toBeUndefined();
    expect(notes().element.value).toBe('Still needed');
    expect(page.get('[role="alert"]').text()).toContain('deleted in another window');
  });

  it('keeps the delete confirmation open until a queued deletion finishes', async () => {
    addSession('Evening');
    mountJournal();
    await rows()[0].trigger('click');
    await button('Delete session').trigger('click');
    const finish = delayJournalWrite();
    await button('Delete').trigger('click');
    await tryDismissing(sheet());
    expect(button('Keep').attributes('disabled')).toBeDefined();
    expect(button('Delete').attributes('disabled')).toBeDefined();
    expect(rowNames()).toEqual(['Evening']);
    await finish();
    expect(sheet().exists()).toBe(false);
    expect(rows()).toHaveLength(0);
  });

  it('waits for the journal lock before clearing and ignores dismissal while busy', async () => {
    addSession('Evening');
    mountJournal();
    await button('Clear journal').trigger('click');
    const dialog = page.get('[role="alertdialog"]');
    const finish = delayJournalWrite();
    await dialog.get('.btn-danger').trigger('click');
    await tryDismissing(dialog);
    expect(button('Cancel').attributes('disabled')).toBeDefined();
    expect(dialog.get('.btn-danger').attributes('disabled')).toBeDefined();
    expect(rowNames()).toEqual(['Evening']);
    await finish();
    expect(page.find('[role="alertdialog"]').exists()).toBe(false);
    expect(rows()).toHaveLength(0);
  });

  it('does not replace notes that changed in another window', async () => {
    const session = addSession('Evening', { notes: 'Before' });
    mountJournal();
    await rows()[0].trigger('click');
    await notes().setValue('Typed here');
    localStorage.setItem(
      SESSIONS_STORAGE_KEY,
      JSON.stringify([{ ...session, notes: 'Typed elsewhere' }])
    );
    await button('Done').trigger('click');
    expect(page.get('[role="alert"]').text()).toContain('changed in another window');
    expect(notes().element.value).toBe('Typed here');
    expect(storage.getAllSessions()[0].notes).toBe('Typed elsewhere');
  });

  it('keeps an open session, and what is being typed, when another window deletes it', async () => {
    addSession('Evening');
    mountJournal();
    await rows()[0].trigger('click');
    await notes().setValue('Typed here');
    localStorage.removeItem(SESSIONS_STORAGE_KEY);
    await flushPromises();
    expect(notes().element.value).toBe('Typed here');
    await button('Done').trigger('click');
    expect(page.get('[role="alert"]').text()).toContain('deleted in another window');
    await button('Close without saving').trigger('click');
    expect(sheet().exists()).toBe(false);
    expect(storage.getAllSessions()).toEqual([]);
  });

  it('asks before deleting a session, then continues from the next one', async () => {
    addSession('Third');
    addSession('Second');
    addSession('First');
    mountJournal();
    const remove = async (index: number) => {
      await rows()[index].trigger('click');
      await button('Delete session').trigger('click');
      await button('Delete').trigger('click');
      await flushPromises();
    };

    await rows()[0].trigger('click');
    await flushPromises();
    await button('Delete session').trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(button('Keep').element);
    await button('Keep').trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(button('Done')).toBeDefined();
    expect(document.activeElement).toBe(page.get('#session-details-title').element);
    await button('Done').trigger('click');
    expect(rowNames()).toEqual(['First', 'Second', 'Third']);

    await remove(0);
    expect(rowNames()).toEqual(['Second', 'Third']);
    expect(document.activeElement).toBe(rows()[0].element);
    await remove(1);
    expect(document.activeElement).toBe(rows()[0].element);
    await remove(0);
    expect(storage.getAllSessions()).toEqual([]);
    expect(document.activeElement).toBe(page.get('h2').element);
  });

  it('isolates the question before clearing and returns focus when it is cancelled', async () => {
    addSession('Evening');
    const wrapper = mountJournal();
    const trigger = button('Clear journal');
    trigger.element.focus();
    await trigger.trigger('click');
    await flushPromises();
    const dialog = page.get('[role="alertdialog"][aria-modal="true"]');
    expect(page.get(`#${dialog.attributes('aria-labelledby')}`).text()).toBe('Clear your journal?');
    expect(page.get(`#${dialog.attributes('aria-describedby')}`).text()).toContain(
      'your only session and its notes'
    );
    expect(document.activeElement).toBe(button('Cancel').element);
    expect(trigger.element.closest('[inert]')).not.toBeNull();

    await button('Cancel').trigger('keydown', { key: 'Escape' });
    expect(page.find('[role="alertdialog"]').exists()).toBe(false);
    expect(trigger.element.closest('[inert]')).toBeNull();
    expect(document.activeElement).toBe(trigger.element);
    expect(wrapper.text()).toContain('Evening');
  });

  it('explains a failed delete or clear until it works', async () => {
    addSession('Second');
    addSession('First');
    mountJournal();
    await rows()[0].trigger('click');
    await button('Delete session').trigger('click');
    let allowWrites = failWrites();
    await button('Delete').trigger('click');
    expect(page.get('[role="alert"]').text()).toContain('could not be deleted');
    allowWrites();
    await button('Delete').trigger('click');
    await flushPromises();
    expect(rowNames()).toEqual(['Second']);

    addSession('First');
    await flushPromises();
    await button('Clear journal').trigger('click');
    const dialog = page.get('[role="alertdialog"]');
    expect(text(dialog)).toContain('all 2 sessions and their notes');
    allowWrites = failWrites();
    await dialog.get('.btn-danger').trigger('click');
    expect(dialog.get('[role="alert"]').text()).toContain('could not be cleared');
    allowWrites();
    await dialog.get('.btn-danger').trigger('click');
    expect(page.find('[role="alertdialog"]').exists()).toBe(false);
    expect(storage.getAllSessions()).toEqual([]);
  });

  it('offers search and routines once the list is long enough to need them', async () => {
    for (const name of ['Evening', 'Morning', 'Morning', 'Morning']) addSession(name);
    addSession('Evening', { checkIn: { after: 4, comment: 'Calmer than usual' } });
    const wrapper = mountJournal();
    expect(wrapper.find('.journal-tools').exists()).toBe(false);

    addSession('Morning', { notes: 'Slept badly' });
    await flushPromises();
    const search = wrapper.get('[aria-label="Search journal"]');
    const routine = wrapper.get<HTMLSelectElement>('[aria-label="Filter by routine"]');
    await search.setValue('CALMER');
    expect(rowNames()).toEqual(['Evening']);
    await search.setValue('slept');
    expect(rowNames()).toEqual(['Morning']);
    await search.setValue('even');
    expect(rowNames()).toEqual(['Evening', 'Evening']);
    expect(wrapper.get('[role="status"]').text()).toBe('2 found');
    // Clearing everything is not offered next to a part of the list.
    expect(button('Clear journal')).toBeUndefined();

    await routine.setValue('Morning');
    expect(wrapper.text()).toContain('No matching sessions');
    await button('Show all sessions').trigger('click');
    expect(rows()).toHaveLength(6);
    expect(routine.element.value).toBe('');

    await routine.setValue('Evening');
    for (const session of storage.getAllSessions().slice(1, 3)) storage.deleteSession(session.id!);
    await flushPromises();
    expect(wrapper.find('.journal-tools').exists()).toBe(true);
    expect(rowNames()).toEqual(['Evening']);
    storage.deleteSession(storage.getAllSessions().at(-1)!.id!);
    await flushPromises();
    expect(rowNames()).toEqual(['Morning', 'Morning', 'Morning']);
  });

  it('opens a long history in pages and moves focus to each newly shown page', async () => {
    for (let number = 1; number <= 120; number++) addSession(`Practice ${number}`);
    const wrapper = mountJournal();
    const more = () => wrapper.find('[data-testid="show-more-sessions"]');
    expect(rows()).toHaveLength(50);
    expect(more().text()).toContain('Show 50 more');
    expect(wrapper.text()).toContain('Showing 50 of 120');

    await more().trigger('click');
    await flushPromises();
    expect(rows()).toHaveLength(100);
    expect(document.activeElement).toBe(rows()[50].element);
    expect(more().text()).toContain('Show 20 more');

    await more().trigger('click');
    await flushPromises();
    expect(rows()).toHaveLength(120);
    expect(rowNames()[119]).toBe('Practice 1');
    expect(document.activeElement).toBe(rows()[100].element);
    expect(more().exists()).toBe(false);
  });

  it('cancels delete confirmation on backdrop click and allows clearing whitespace-only notes', async () => {
    addSession('Evening', { notes: '   ' });
    mountJournal();
    await rows()[0].trigger('click');
    await button('Delete session').trigger('click');
    expect(sheet().text()).toContain('Delete this session and its notes?');
    await sheet().trigger('click');
    await flushPromises();
    expect(sheet().exists()).toBe(true);
    expect(sheet().text()).not.toContain('Delete this session and its notes?');

    await notes().setValue('');
    await button('Done').trigger('click');
    await flushPromises();
    expect(storage.getAllSessions()[0].notes).toBeUndefined();
  });
});
