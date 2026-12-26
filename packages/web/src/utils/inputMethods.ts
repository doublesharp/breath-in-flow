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
 * Tells the styles that an on-screen keyboard is open, and keeps the field above it.
 *
 * Android makes the page smaller by itself. An iPhone or iPad would slide it up instead, under the
 * clock, so there the styles also learn how much the keyboard covers and end the page above it.
 */
export function makeRoomForKeyboard(): void {
  const platform = Capacitor.getPlatform();
  if (platform === 'web') return;
  const root = document.documentElement;
  const showField = () => {
    if (!root.hasAttribute('data-keyboard')) return;
    document.activeElement?.scrollIntoView({ block: 'nearest' });
  };
  const cover = (height: number) => {
    root.toggleAttribute('data-keyboard', height > 0);
    if (platform === 'ios') root.style.setProperty('--keyboard', `${height}px`);
    showField();
  };
  if (platform === 'ios') {
    // A number pad has no Return key, so this bar's check mark is the way to close it.
    void Keyboard.setAccessoryBarVisible({ isVisible: true });
  } else {
    window.addEventListener('resize', showField);
  }
  void Keyboard.addListener('keyboardWillShow', ({ keyboardHeight }) => cover(keyboardHeight));
  void Keyboard.addListener('keyboardWillHide', () => cover(0));
}
