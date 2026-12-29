/* eslint-disable vue/one-component-per-file */
import { enableAutoUnmount, mount } from '@vue/test-utils';
import { defineComponent, nextTick, ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  goBackInModal,
  useModalIsolation,
  type ModalIsolationOptions,
} from '@/composables/useModalIsolation';

enableAutoUnmount(afterEach);

const Harness = defineComponent({
  setup() {
    const open = ref(false);
    const escapeSafe = ref(true);
    const busy = ref(false);
    const showActions = ref(true);
    const phase = ref<'first' | 'second'>('first');
    const dialogRef = ref<HTMLElement | null>(null);
    const backgroundRef = ref<HTMLElement | null>(null);
    const close = vi.fn(() => {
      open.value = false;
    });

    useModalIsolation(dialogRef, open, {
      backgroundRef,
      initialFocus: () =>
        dialogRef.value?.querySelector<HTMLElement>(`[data-focus-phase="${phase.value}"]`) ?? null,
      focusKey: phase,
      onEscape: close,
      canEscape: () => escapeSafe.value,
    });

    return { open, busy, escapeSafe, showActions, phase, dialogRef, backgroundRef, close };
  },
  template: `
    <div>
      <main ref="backgroundRef" data-testid="background">
        <button data-testid="trigger" :disabled="busy" @click="open = true">Open</button>
      </main>
      <div v-if="open" ref="dialogRef" role="dialog" tabindex="-1">
        <template v-if="showActions">
          <button data-testid="initial" data-focus-phase="first">First</button>
          <button v-if="phase === 'second'" data-testid="phase-second" data-focus-phase="second">Second phase</button>
          <button data-testid="last">Last</button>
        </template>
      </div>
    </div>
  `,
});

// The first dialog opens the second, and either can close before the other.
const StackedHarness = defineComponent({
  setup() {
    const first = ref(false);
    const second = ref(false);
    const firstRef = ref<HTMLElement | null>(null);
    const secondRef = ref<HTMLElement | null>(null);
    useModalIsolation(firstRef, first);
    useModalIsolation(secondRef, second);
    return { first, second, firstRef, secondRef };
  },
  template: `
    <main>
      <button data-testid="stack-trigger" @click="first = true">Open</button>
      <Teleport to="body">
        <div v-if="first" ref="firstRef" role="dialog" tabindex="-1">
          <button data-testid="stack-continue" @click="second = true">Continue</button>
        </div>
      </Teleport>
      <Teleport to="body">
        <div v-if="second" ref="secondRef" role="dialog">
          <button data-testid="stack-inside">Inside</button>
        </div>
      </Teleport>
    </main>
  `,
});

// A confirmation that lives inside its parent dialog and disappears with it.
const NestedConfirmation = defineComponent({
  setup() {
    const open = ref(false);
    const dialogRef = ref<HTMLElement | null>(null);
    const contentRef = ref<HTMLElement | null>(null);
    useModalIsolation(dialogRef, open, { backgroundRef: contentRef });
    return { open, dialogRef, contentRef };
  },
  template: `
    <div ref="contentRef"><button data-testid="ask" @click="open = true">Ask</button></div>
    <div v-if="open" ref="dialogRef" role="alertdialog">
      <button data-testid="confirm" @click="$emit('confirm')">Confirm</button>
    </div>
  `,
});

const NestedHarness = defineComponent({
  components: { NestedConfirmation },
  setup() {
    const open = ref(false);
    const dialogRef = ref<HTMLElement | null>(null);
    useModalIsolation(dialogRef, open);
    return { open, dialogRef };
  },
  template: `
    <main>
      <button data-testid="nested-trigger" @click="open = true">Open</button>
      <Teleport to="body">
        <div v-if="open" ref="dialogRef" role="dialog">
          <NestedConfirmation @confirm="open = false" />
        </div>
      </Teleport>
    </main>
  `,
});

// A dialog rendered in place, with page content around it at more than one level.
const InlineHarness = defineComponent({
  setup() {
    const open = ref(false);
    const dialogRef = ref<HTMLElement | null>(null);
    useModalIsolation(dialogRef, open);
    return { open, dialogRef };
  },
  template: `
    <div>
      <header data-testid="inline-header"></header>
      <main data-testid="inline-main">
        <button data-testid="inline-trigger" @click="open = true">Open</button>
        <div v-if="open" ref="dialogRef" role="dialog"><button>Inside</button></div>
      </main>
    </div>
  `,
});

function pageOf(element: Element): Element {
  return Array.from(document.body.children).find((child) => child.contains(element))!;
}

async function press(testId: string) {
  const button = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`)!;
  button.focus();
  button.click();
  await nextTick();
  await nextTick();
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function openHarness() {
  const wrapper = mount(Harness, { attachTo: document.body });
  const trigger = wrapper.get<HTMLElement>('[data-testid="trigger"]');
  trigger.element.focus();
  await trigger.trigger('click');
  await nextTick();
  await nextTick();
  return { wrapper, trigger };
}

async function openDialog(options: ModalIsolationOptions, initiallyOpen = false) {
  const wrapper = mount(
    defineComponent({
      setup() {
        const open = ref(initiallyOpen);
        const dialogRef = ref<HTMLElement | null>(null);
        useModalIsolation(dialogRef, open, options);
        return { open, dialogRef };
      },
      template: `<div v-if="open" ref="dialogRef" role="dialog"><button>Inside</button></div>`,
    }),
    { attachTo: document.body }
  );
  if (!initiallyOpen) wrapper.vm.open = true;
  await nextTick();
  await nextTick();
  return wrapper;
}

describe('useModalIsolation', () => {
  it('moves focus into the dialog and isolates the background while open', async () => {
    const { wrapper } = await openHarness();
    const background = wrapper.get('[data-testid="background"]');

    expect(document.activeElement).toBe(wrapper.get('[data-testid="initial"]').element);
    expect(background.attributes('inert')).toBe('');
    expect(background.attributes('aria-hidden')).toBe('true');
  });

  it('moves focus to replaced phase content while the dialog remains open', async () => {
    const { wrapper } = await openHarness();

    (wrapper.vm as unknown as { phase: 'first' | 'second' }).phase = 'second';
    await nextTick();
    await nextTick();

    expect(document.activeElement).toBe(wrapper.get('[data-testid="phase-second"]').element);
  });

  it('wraps Tab and Shift+Tab within the dialog', async () => {
    const { wrapper } = await openHarness();
    const first = wrapper.get<HTMLElement>('[data-testid="initial"]').element;
    const last = wrapper.get<HTMLElement>('[data-testid="last"]').element;

    last.focus();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(first);

    first.focus();
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true })
    );
    expect(document.activeElement).toBe(last);
  });

  it('skips controls inside inert or hidden ancestors when trapping Tab focus', async () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          const open = ref(true);
          const dialogRef = ref<HTMLElement | null>(null);
          useModalIsolation(dialogRef, open);
          return { open, dialogRef };
        },
        template: `
          <div ref="dialogRef" role="dialog">
            <div inert><button data-testid="inert-child">Inert</button></div>
            <div aria-hidden="true"><button data-testid="hidden-child">Hidden</button></div>
            <button data-testid="only-active">Cancel</button>
          </div>
        `,
      }),
      { attachTo: document.body }
    );
    await nextTick();
    await nextTick();

    const active = wrapper.get<HTMLElement>('[data-testid="only-active"]').element;
    expect(document.activeElement).toBe(active);

    const shiftTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(active);

    const forwardTab = new KeyboardEvent('keydown', {
      key: 'Tab',
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(forwardTab);
    expect(forwardTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(active);
  });

  it('restores focus and background attributes when the dialog closes', async () => {
    const { wrapper, trigger } = await openHarness();

    (wrapper.vm as unknown as { open: boolean }).open = false;
    await nextTick();

    const background = wrapper.get('[data-testid="background"]');
    expect(document.activeElement).toBe(trigger.element);
    expect(background.attributes('inert')).toBeUndefined();
    expect(background.attributes('aria-hidden')).toBeUndefined();
  });

  it('restores focus after the closing render re-enables its trigger', async () => {
    const { wrapper, trigger } = await openHarness();
    wrapper.vm.busy = true;
    await nextTick();
    expect(trigger.element).toHaveProperty('disabled', true);
    wrapper.vm.busy = false;
    wrapper.vm.open = false;
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(trigger.element);
  });

  it('does not let delayed trigger restoration steal focus from a replacement dialog', async () => {
    const replacement = mount(Harness, { attachTo: document.body });
    const { wrapper } = await openHarness();
    wrapper.vm.busy = true;
    await nextTick();
    replacement.vm.open = true;
    wrapper.vm.busy = false;
    wrapper.vm.open = false;
    await nextTick();
    await nextTick();
    expect(document.activeElement).toBe(replacement.get('[data-testid="initial"]').element);
  });

  it('returns to a tapped control in browsers that leave focus on the page', async () => {
    const wrapper = mount(Harness, { attachTo: document.body });
    const trigger = wrapper.get<HTMLElement>('[data-testid="trigger"]');
    await trigger.trigger('click');
    await nextTick();
    expect(document.activeElement).toBe(wrapper.get('[data-testid="initial"]').element);

    (wrapper.vm as unknown as { open: boolean }).open = false;
    await nextTick();
    expect(document.activeElement).toBe(trigger.element);
  });

  it('preserves background attributes that existed before the dialog opened', async () => {
    const wrapper = mount(Harness, { attachTo: document.body });
    const background = wrapper.get('[data-testid="background"]');
    background.element.setAttribute('inert', '');
    background.element.setAttribute('aria-hidden', 'status-message');

    await wrapper.get('[data-testid="trigger"]').trigger('click');
    await nextTick();
    await nextTick();
    (wrapper.vm as unknown as { open: boolean }).open = false;
    await nextTick();

    expect(background.attributes('inert')).toBe('');
    expect(background.attributes('aria-hidden')).toBe('status-message');
  });

  it('keeps focus on the dialog when it has no focusable controls', async () => {
    const wrapper = mount(Harness, { attachTo: document.body });
    (wrapper.vm as unknown as { showActions: boolean }).showActions = false;
    await nextTick();
    await wrapper.get('[data-testid="trigger"]').trigger('click');
    await nextTick();
    await nextTick();

    const dialog = wrapper.get<HTMLElement>('[role="dialog"]').element;
    dialog.blur();
    expect(document.activeElement).not.toBe(dialog);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(dialog);
  });

  it('only handles Escape when cancellation is safe', async () => {
    const { wrapper } = await openHarness();
    const vm = wrapper.vm as unknown as { escapeSafe: boolean; close: ReturnType<typeof vi.fn> };

    vm.escapeSafe = false;
    await nextTick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(vm.close).not.toHaveBeenCalled();

    vm.escapeSafe = true;
    await nextTick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(vm.close).toHaveBeenCalledOnce();
  });

  it('stops later Escape listeners on the same event target after handling', async () => {
    const { wrapper } = await openHarness();
    const laterListener = vi.fn();
    document.addEventListener('keydown', laterListener, true);
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });

    document.dispatchEvent(escape);
    document.removeEventListener('keydown', laterListener, true);

    expect(
      (wrapper.vm as unknown as { close: ReturnType<typeof vi.fn> }).close
    ).toHaveBeenCalledOnce();
    expect(escape.defaultPrevented).toBe(true);
    expect(laterListener).not.toHaveBeenCalled();
  });

  it('runs before an earlier background bubbling listener on document', async () => {
    const backgroundEscape = vi.fn();
    document.addEventListener('keydown', backgroundEscape);
    const { wrapper } = await openHarness();
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });

    document.dispatchEvent(escape);
    document.removeEventListener('keydown', backgroundEscape);

    expect(
      (wrapper.vm as unknown as { close: ReturnType<typeof vi.fn> }).close
    ).toHaveBeenCalledOnce();
    expect(escape.defaultPrevented).toBe(true);
    expect(backgroundEscape).not.toHaveBeenCalled();
  });

  it('only lets the most recently activated isolation handle Escape', async () => {
    const parent = await openHarness();
    const nested = await openHarness();

    const parentVm = parent.wrapper.vm as unknown as {
      open: boolean;
      close: ReturnType<typeof vi.fn>;
    };
    const nestedVm = nested.wrapper.vm as unknown as {
      open: boolean;
      close: ReturnType<typeof vi.fn>;
    };

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(nestedVm.close).toHaveBeenCalledOnce();
    expect(parentVm.close).not.toHaveBeenCalled();

    await nextTick();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(parentVm.close).toHaveBeenCalledOnce();
  });

  it('removes its key listener and restores isolation when unmounted', async () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removeListener = vi.spyOn(document, 'removeEventListener');
    const { wrapper } = await openHarness();
    const background = wrapper.get('[data-testid="background"]').element;

    wrapper.unmount();

    const listener = added.mock.calls.find(([type]) => type === 'keydown')!;
    expect(listener).toEqual(['keydown', expect.any(Function), true]);
    expect(removeListener).toHaveBeenCalledWith(...listener);
    expect(background.hasAttribute('inert')).toBe(false);
    expect(background.hasAttribute('aria-hidden')).toBe(false);
  });

  it('isolates the page behind a dialog that is already open when it mounts', async () => {
    const page = document.createElement('button');
    document.body.append(page);
    const wrapper = await openDialog({}, true);
    expect(page.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(wrapper.get('button').element);
  });

  it('isolates everything around a dialog that is rendered in place', async () => {
    const wrapper = mount(InlineHarness, { attachTo: document.body });
    const inert = (testId: string) =>
      wrapper.get(`[data-testid="${testId}"]`).element.hasAttribute('inert');
    await press('inline-trigger');
    expect(inert('inline-header')).toBe(true);
    expect(inert('inline-trigger')).toBe(true);
    expect(inert('inline-main')).toBe(false);

    wrapper.vm.open = false;
    await nextTick();
    expect(inert('inline-header')).toBe(false);
    expect(inert('inline-trigger')).toBe(false);
    expect(document.activeElement?.getAttribute('data-testid')).toBe('inline-trigger');
  });

  it('keeps focus in the dialog underneath when the control that opened a dialog is gone', async () => {
    const wrapper = mount(StackedHarness, { attachTo: document.body });
    const vm = wrapper.vm as unknown as { second: boolean };
    await press('stack-trigger');
    await press('stack-continue');
    document.body.querySelector('[data-testid="stack-continue"]')!.remove();

    vm.second = false;
    await nextTick();
    expect(document.activeElement).toBe(document.body.querySelector('[role="dialog"]'));
  });

  it('keeps the page isolated until the last of several dialogs closes, in any order', async () => {
    const wrapper = mount(StackedHarness, { attachTo: document.body });
    const vm = wrapper.vm as unknown as { first: boolean; second: boolean };
    const page = pageOf(wrapper.element);
    await press('stack-trigger');
    await press('stack-continue');
    const inside = document.body.querySelector('[data-testid="stack-inside"]');
    expect(document.activeElement).toBe(inside);

    vm.first = false;
    await nextTick();
    expect(page.hasAttribute('inert')).toBe(true);
    expect(page.getAttribute('aria-hidden')).toBe('true');
    expect(document.activeElement).toBe(inside);

    vm.second = false;
    await nextTick();
    expect(page.hasAttribute('inert')).toBe(false);
    expect(page.hasAttribute('aria-hidden')).toBe(false);
    // The button that opened the second dialog is gone, so focus goes back to the page.
    expect(document.activeElement).toBe(
      document.body.querySelector('[data-testid="stack-trigger"]')
    );
  });

  it('holds the page where it was scrolled to until the last dialog closes', async () => {
    const app = document.body.appendChild(document.createElement('div'));
    app.id = 'app';
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(480);
    const held = () => document.documentElement.hasAttribute('data-held');
    const placeTold = vi.fn(() => held());
    window.addEventListener('scroll', placeTold);
    const wrapper = mount(StackedHarness, { attachTo: document.body });
    const vm = wrapper.vm as unknown as { first: boolean; second: boolean };

    await press('stack-trigger');
    expect(held()).toBe(true);
    expect(app.scrollTop).toBe(480);
    await press('stack-continue');
    vm.first = false;
    await nextTick();
    expect(held()).toBe(true);
    expect(scrollTo).not.toHaveBeenCalled();
    app.scrollTop = 235;

    vm.second = false;
    await nextTick();
    expect(held()).toBe(false);
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 235);
    // The page may have moved while nobody listened, so the header looks again once it scrolls normally.
    expect(placeTold).toHaveBeenCalledExactlyOnceWith(expect.any(Event));
    expect(placeTold).toHaveReturnedWith(false);
    window.removeEventListener('scroll', placeTold);
  });

  it('returns focus to the page when one dialog replaces another in the same update', async () => {
    const wrapper = mount(StackedHarness, { attachTo: document.body });
    const vm = wrapper.vm as unknown as { first: boolean; second: boolean };
    await press('stack-trigger');
    document.body.querySelector<HTMLElement>('[data-testid="stack-continue"]')!.focus();

    vm.second = true;
    vm.first = false;
    await nextTick();
    await nextTick();
    expect(pageOf(wrapper.element).hasAttribute('inert')).toBe(true);

    vm.second = false;
    await nextTick();
    expect(pageOf(wrapper.element).hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(
      document.body.querySelector('[data-testid="stack-trigger"]')
    );
  });

  it('returns focus to the page when a dialog closes together with its confirmation', async () => {
    const wrapper = mount(NestedHarness, { attachTo: document.body });
    await press('nested-trigger');
    await press('ask');
    await press('confirm');

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(pageOf(wrapper.element).hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(
      document.body.querySelector('[data-testid="nested-trigger"]')
    );
  });

  describe('system Back', () => {
    it('is left to the caller when no dialog is open or the dialog has no Back action', async () => {
      expect(goBackInModal()).toBe(false);
      await openDialog({});
      expect(goBackInModal()).toBe(false);
    });

    it('uses the Escape action unless the dialog defines its own', async () => {
      const onEscape = vi.fn();
      const onBack = vi.fn();
      await openDialog({ onEscape });
      expect(goBackInModal()).toBe(true);
      expect(onEscape).toHaveBeenCalledOnce();

      await openDialog({ onBack, onEscape });
      expect(goBackInModal()).toBe(true);
      expect(onBack).toHaveBeenCalledOnce();
      expect(onEscape).toHaveBeenCalledOnce();
    });

    it('is absorbed without acting while the dialog is busy', async () => {
      const onEscape = vi.fn();
      await openDialog({ onEscape, canEscape: () => false });
      expect(goBackInModal()).toBe(true);
      expect(onEscape).not.toHaveBeenCalled();
    });
  });
});
