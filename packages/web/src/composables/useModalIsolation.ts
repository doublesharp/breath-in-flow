import { nextTick, onBeforeUnmount, onMounted, watch, type Ref, type WatchSource } from 'vue';
import { useDimmedPage } from './useSurfaceTone';

interface ModalIsolationOptions {
  backgroundRef?: Ref<HTMLElement | null>;
  initialFocus?: () => HTMLElement | null;
  focusKey?: WatchSource<unknown>;
  onEscape?: () => void;
  canEscape?: () => boolean;
  /** Action for a system Back press. Defaults to the Escape action. */
  onBack?: () => void;
}

interface OriginalAttributes {
  readonly inert: boolean;
  readonly ariaHidden: string | null;
}

interface ActiveIsolation {
  readonly dialog: HTMLElement;
  readonly background: readonly HTMLElement[];
  readonly goBack: () => boolean;
  returnFocusTo: HTMLElement | null;
  /** The focus target came from an older dialog that closed underneath this one. */
  inheritedFocus: boolean;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableElements(dialog: HTMLElement): HTMLElement[] {
  const controls = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled, input[type="hidden"]') &&
      !element.closest('[inert], [aria-hidden="true"], [hidden]')
  );
  return controls.filter((element) => {
    if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || !element.name)
      return true;
    const group = controls.filter(
      (other): other is HTMLInputElement =>
        other instanceof HTMLInputElement &&
        other.type === 'radio' &&
        other.name === element.name &&
        other.form === element.form
    );
    return element === (group.find((radio) => radio.checked) ?? group[0]);
  });
}

// Safari and iOS leave focus on the page when a button is clicked or tapped, so the
// focused element alone does not say which control opened a dialog.
let lastControl: HTMLElement | null = null;
function rememberControl({ target }: Event) {
  lastControl = target instanceof Element ? target.closest<HTMLElement>(FOCUSABLE_SELECTOR) : null;
}
document.addEventListener('click', rememberControl, true);
document.addEventListener('focusin', rememberControl, true);

// Open dialogs, oldest first. Only the newest handles keys and Back, so a nested
// dialog cancels itself without the parent also closing.
//
// Dialogs do not always close newest-first: a preparation dialog closes after the
// measurement it started has opened. Background state is therefore shared. An
// element stays isolated while any open dialog covers it, and gets its original
// attributes back when the last of those dialogs closes.
const activeIsolations: ActiveIsolation[] = [];
const isolatedElements = new Map<HTMLElement, OriginalAttributes>();

/**
 * Keeps the page still behind a dialog. Meanwhile the app scrolls in a box of its own, at the same position:
 * nothing looks different, but neither a drag on the dialog nor an iPhone centering a field can move it.
 */
function holdPage(hold: boolean) {
  const app = document.getElementById('app');
  if (!app) return;
  const top = hold ? window.scrollY : app.scrollTop;
  document.documentElement.toggleAttribute('data-held', hold);
  if (hold) {
    app.scrollTop = top;
    return;
  }
  window.scrollTo(0, top);
  // A page that changed meanwhile can be back at its top without having scrolled there.
  window.dispatchEvent(new Event('scroll'));
}

function isolate(isolation: ActiveIsolation) {
  if (!activeIsolations.length) holdPage(true);
  activeIsolations.push(isolation);
  for (const element of isolation.background) {
    if (isolatedElements.has(element)) continue;
    isolatedElements.set(element, {
      inert: element.hasAttribute('inert'),
      ariaHidden: element.getAttribute('aria-hidden'),
    });
    element.setAttribute('inert', '');
    element.setAttribute('aria-hidden', 'true');
  }
}

function release(isolation: ActiveIsolation) {
  activeIsolations.splice(activeIsolations.indexOf(isolation), 1);
  if (!activeIsolations.length) holdPage(false);
  for (const element of isolation.background) {
    if (activeIsolations.some((other) => other.background.includes(element))) continue;
    const original = isolatedElements.get(element);
    isolatedElements.delete(element);
    if (!original?.inert) element.removeAttribute('inert');
    if (original?.ariaHidden == null) element.removeAttribute('aria-hidden');
    else element.setAttribute('aria-hidden', original.ariaHidden);
  }
}

/**
 * Offer a system Back press to the top-most open dialog. Returns false when no
 * dialog is open, or when the top one has no Back action, so that the caller can
 * apply its own navigation.
 */
export function goBackInModal(): boolean {
  return activeIsolations[activeIsolations.length - 1]?.goBack() ?? false;
}

export function useModalIsolation(
  dialogRef: Ref<HTMLElement | null>,
  openRef: Readonly<Ref<boolean>>,
  options: ModalIsolationOptions = {}
) {
  let isolation: ActiveIsolation | null = null;
  let activationId = 0;

  function backgroundElements(dialog: HTMLElement): HTMLElement[] {
    if (options.backgroundRef?.value) return [options.backgroundRef.value];

    // Everything beside the dialog, at every level up to the body. A dialog that is
    // rendered in place shares its ancestors with the page it covers.
    const background: HTMLElement[] = [];
    for (
      let element = dialog;
      element.parentElement && element !== document.body;
      element = element.parentElement
    ) {
      for (const sibling of element.parentElement.children) {
        if (sibling !== element && sibling instanceof HTMLElement) background.push(sibling);
      }
    }
    return background;
  }

  function goBack(): boolean {
    const action = options.onBack ?? options.onEscape;
    if (!action) return false;
    // A dialog that is busy still owns Back; it must not reach the page behind it.
    if (options.canEscape?.() !== false) action();
    return true;
  }

  function handleKeydown(event: KeyboardEvent) {
    const dialog = dialogRef.value;
    const isTopMost = activeIsolations[activeIsolations.length - 1] === isolation;
    if (!openRef.value || !dialog || !isTopMost) return;

    if (event.key === 'Escape') {
      if (!options.onEscape || options.canEscape?.() === false) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      options.onEscape();
      return;
    }

    if (event.key !== 'Tab') return;
    const focusable = focusableElements(dialog);
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }

    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const outsideTabOrder = !(active instanceof HTMLElement) || !focusable.includes(active);
    if (event.shiftKey && (active === first || outsideTabOrder)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || outsideTabOrder)) {
      event.preventDefault();
      first.focus();
    }
  }

  function focusDialog(dialog: HTMLElement) {
    const focusTarget = options.initialFocus?.() ?? focusableElements(dialog)[0] ?? dialog;
    focusTarget.focus();
  }

  function focusedElement(): HTMLElement | null {
    if (lastControl?.isConnected) return lastControl;
    return document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }

  async function activate() {
    const currentActivation = ++activationId;
    const focusBeforeOpen = focusedElement();
    await nextTick();
    if (currentActivation !== activationId || !openRef.value || !dialogRef.value) return;

    const dialog = dialogRef.value;
    isolation = {
      dialog,
      background: backgroundElements(dialog),
      goBack,
      // An older dialog that closed in the meantime has already moved focus back.
      returnFocusTo: focusBeforeOpen?.isConnected ? focusBeforeOpen : focusedElement(),
      inheritedFocus: false,
    };
    isolate(isolation);
    document.addEventListener('keydown', handleKeydown, true);
    focusDialog(dialog);
  }

  async function focusChangedPhase() {
    const currentActivation = activationId;
    await nextTick();
    if (currentActivation !== activationId || !openRef.value || !dialogRef.value) return;
    focusDialog(dialogRef.value);
  }

  function deactivate({ restoreFocus = true } = {}) {
    activationId += 1;
    if (!isolation) return;
    const closing = isolation;
    isolation = null;
    document.removeEventListener('keydown', handleKeydown, true);
    const newer = activeIsolations[activeIsolations.indexOf(closing) + 1];
    release(closing);

    if (newer) {
      // Leave focus in the newer dialog. If it was opened from the closing one, its
      // way back is about to disappear, so it inherits this dialog's way back.
      const target = newer.returnFocusTo;
      if (restoreFocus && (!target?.isConnected || closing.dialog.contains(target))) {
        newer.returnFocusTo = closing.returnFocusTo;
        newer.inheritedFocus = true;
      }
      return;
    }
    if (!restoreFocus && !closing.inheritedFocus) return;
    const older = activeIsolations[activeIsolations.length - 1];
    const target = closing.returnFocusTo;
    if (!target?.isConnected) older?.dialog.focus();
    else if (target.matches(':disabled')) {
      // Vue may still be rendering the update that re-enables the trigger.
      void nextTick(() => {
        if (activeIsolations.at(-1) === older && target.isConnected) target.focus();
      });
    } else target.focus();
  }

  useDimmedPage(() => openRef.value && !!dialogRef.value?.closest('.flow-overlay'));
  watch(openRef, (open) => {
    if (open) void activate();
    else deactivate();
  });
  if (options.focusKey) {
    watch(options.focusKey, () => {
      if (openRef.value) void focusChangedPhase();
    });
  }

  // The watcher only sees changes, so cover a dialog that is open on first render.
  onMounted(() => {
    if (openRef.value) void activate();
  });

  onBeforeUnmount(() => deactivate({ restoreFocus: false }));
}

export type { ModalIsolationOptions };
