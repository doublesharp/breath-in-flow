import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';

/**
 * Marks the page while a finger or a mouse is in use, for the focus styles in style.css.
 * Safari rings any control the app moves focus to, even after a tap. Only a keyboard needs that ring.
 *
 * After a tap, Return in a one-line field also closes the on-screen keyboard, as in other apps.
 */
export function trackPointerUse(page: Window = window): void {
  const root = page.document.documentElement;
  page.addEventListener(
    'pointerdown',
    ({ pointerType }) => root.setAttribute('data-pointer', pointerType),
    true
  );
  page.addEventListener(
    'keydown',
    ({ key, target, isComposing }) => {
      const field =
        target instanceof HTMLElement && target.matches('input, select, textarea') ? target : null;
      // An on-screen keyboard types into a field. Tab, or a key anywhere else, comes from a real one.
      if (key === 'Tab' || !field) return root.removeAttribute('data-pointer');
      if (key !== 'Enter' || isComposing || root.dataset.pointer !== 'touch') return;
      if (field.matches('input')) field.blur();
    },
    true
  );
}

/**
 * Tells the styles how much of an iPhone or iPad the keyboard covers, so the page and its dialogs end
 * above it. iOS would slide them up instead, under the clock. Android resizes the page by itself.
 */
export function makeRoomForKeyboard(): void {
  if (Capacitor.getPlatform() !== 'ios') return;
  const root = document.documentElement;
  const cover = (height: number) => {
    root.toggleAttribute('data-keyboard', height > 0);
    root.style.setProperty('--keyboard', `${height}px`);
    if (height) document.activeElement?.scrollIntoView({ block: 'nearest' });
  };
  // A number pad has no Return key, so this bar's check mark is the way to close it.
  void Keyboard.setAccessoryBarVisible({ isVisible: true });
  void Keyboard.addListener('keyboardWillShow', ({ keyboardHeight }) => cover(keyboardHeight));
  void Keyboard.addListener('keyboardWillHide', () => cover(0));
}
