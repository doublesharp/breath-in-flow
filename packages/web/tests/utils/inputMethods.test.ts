import { Capacitor } from '@capacitor/core';
import { afterEach, expect, it, vi } from 'vitest';
import { makeRoomForKeyboard, trackPointerUse } from '@/utils/inputMethods';

const keyboard = vi.hoisted(() => ({
  listeners: {} as Record<string, (info?: { keyboardHeight: number }) => void>,
  setAccessoryBarVisible: vi.fn(),
}));
vi.mock('@capacitor/keyboard', () => ({
  Keyboard: {
    setAccessoryBarVisible: keyboard.setAccessoryBarVisible,
    addListener: (name: string, listener: () => void) => {
      keyboard.listeners[name] = listener;
    },
  },
}));

const root = document.documentElement;
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

it('shows focus rings only to a keyboard, and closes an on-screen one with Return', () => {
  trackPointerUse();
  const field = document.body.appendChild(document.createElement('input'));
  const button = document.body.appendChild(document.createElement('button'));
  const press = (target: HTMLElement, key: string) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  const tap = (pointerType = 'touch') =>
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
  expect(root.hasAttribute('data-pointer')).toBe(false);

  // Return closes an on-screen keyboard. It leaves a field alone when the keyboard is a real one.
  tap();
  field.focus();
  press(field, 'a');
  expect(document.activeElement).toBe(field);
  press(field, 'Enter');
  expect(document.activeElement).not.toBe(field);
  tap('mouse');
  field.focus();
  press(field, 'Enter');
  expect(document.activeElement).toBe(field);
  expect(root.hasAttribute('data-pointer')).toBe(true);
  press(field, 'Tab');
  expect(root.hasAttribute('data-pointer')).toBe(false);

  tap();
  expect(root.hasAttribute('data-pointer')).toBe(true);
  press(button, 'Enter');
  expect(root.hasAttribute('data-pointer')).toBe(false);
});

it('makes room for an on-screen keyboard, with the field in view', () => {
  const open = () => keyboard.listeners.keyboardWillShow?.({ keyboardHeight: 386 });
  const platform = vi.spyOn(Capacitor, 'getPlatform');
  const field = document.body.appendChild(document.createElement('textarea'));
  const reveal = vi.spyOn(field, 'scrollIntoView');
  field.focus();
  makeRoomForKeyboard();
  expect(keyboard.listeners).toEqual({});

  // An iPhone needs to know how much the keyboard covers.
  platform.mockReturnValue('ios');
  makeRoomForKeyboard();
  expect(keyboard.setAccessoryBarVisible).toHaveBeenCalledWith({ isVisible: true });
  open();
  expect(root.style.getPropertyValue('--keyboard')).toBe('386px');
  expect(root.hasAttribute('data-keyboard')).toBe(true);
  expect(reveal).toHaveBeenCalledWith({ block: 'nearest' });
  keyboard.listeners.keyboardWillHide?.();
  expect(root.style.getPropertyValue('--keyboard')).toBe('0px');
  expect(root.hasAttribute('data-keyboard')).toBe(false);
  expect(reveal).toHaveBeenCalledOnce();

  // Android makes the page smaller by itself, also when the phone turns with the keyboard open.
  platform.mockReturnValue('android');
  makeRoomForKeyboard();
  window.dispatchEvent(new Event('resize'));
  expect(reveal).toHaveBeenCalledOnce();
  open();
  expect(root.hasAttribute('data-keyboard')).toBe(true);
  expect(root.style.getPropertyValue('--keyboard')).toBe('0px');
  window.dispatchEvent(new Event('resize'));
  expect(reveal).toHaveBeenCalledTimes(3);
  keyboard.listeners.keyboardWillHide?.();
  expect(root.hasAttribute('data-keyboard')).toBe(false);
  expect(keyboard.setAccessoryBarVisible).toHaveBeenCalledOnce();
});
