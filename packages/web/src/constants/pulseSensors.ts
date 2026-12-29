import { Capacitor } from '@capacitor/core';

export type PulseSensor = 'camera' | 'accelerometer' | 'dual';

/** A way to read a pulse, and what to tell the person before and during a reading. */
interface PulseSensorOption {
  value: PulseSensor;
  label: string;
  description: string;
  reminder: string;
  steps: string[];
}

const phoneSensors: PulseSensorOption[] = [
  {
    value: 'camera',
    label: 'Camera',
    description: 'Recommended. Rest a fingertip over the rear camera.',
    reminder: 'Keep your fingertip over the rear camera and stay still.',
    steps: [
      'Rest a fingertip over the rear camera lens.',
      'If you use the flash, your finger may feel warm.',
      'Press lightly, without squeezing, and relax your hand.',
      'Stay still until the timer ends.',
    ],
  },
  {
    value: 'accelerometer',
    label: 'Chest',
    description: 'Lie back with the phone flat on your chest.',
    reminder: 'Keep the phone flat on your chest and breathe normally.',
    steps: [
      'Lie down or recline comfortably.',
      'Place the phone flat on the middle of your chest.',
      'Breathe normally and stay still until the timer ends.',
    ],
  },
  {
    value: 'dual',
    label: 'Both',
    description: 'Phone on your chest, with a fingertip over the camera.',
    reminder: 'Keep the phone on your chest and your fingertip over the camera.',
    steps: [
      'Lie back and place the phone screen-down on your chest.',
      'Rest a fingertip over the rear camera lens.',
      'If you use the flash, your finger may feel warm.',
      'Breathe normally and stay still until the timer ends.',
    ],
  },
];

// A computer has no flash to light a finger, and can't lie on a chest.
const computerSensors: PulseSensorOption[] = [
  {
    value: 'camera',
    label: 'Camera',
    description:
      'Readings are steadiest on a phone, which has a flash. Here, cover the camera with a fingertip in bright light.',
    reminder: 'Keep your fingertip over the camera and stay still.',
    steps: [
      'Sit beside a bright window or lamp.',
      'Rest a fingertip over the camera lens, so that light shines through it.',
      'Press lightly, without squeezing, and relax your hand.',
      'Stay still until the timer ends.',
    ],
  },
];

/** The installed apps know. In a browser, a mouse or trackpad means a computer, and touch a phone or tablet. */
export function isComputer(): boolean {
  if (Capacitor.isNativePlatform()) return false;
  return navigator.userAgent.includes('Electron/') || window.matchMedia('(pointer: fine)').matches;
}

/** The ways this device can read a pulse. */
export const getPulseSensors = (): PulseSensorOption[] =>
  isComputer() ? computerSensors : phoneSensors;

/** Says which sensor is left when "Both" starts with only one of them. */
export function oneSensorNotice(missing: ('ppg' | 'scg')[]): string {
  const working = missing.includes('scg') ? 'the camera' : 'the chest sensor';
  return `One sensor is unavailable. Continuing with ${working} only.`;
}

/** Resolves the active sensor mode when dual sensing degrades to a single working source. */
export function resolveEffectiveSensor<T extends PulseSensor | 'none'>(
  selected: T,
  degradedSources: readonly ('ppg' | 'scg')[]
): T extends 'dual' ? PulseSensor : T;
export function resolveEffectiveSensor(
  selected: PulseSensor | 'none',
  degradedSources: readonly ('ppg' | 'scg')[]
): PulseSensor | 'none' {
  if (selected !== 'dual') return selected;
  if (degradedSources.includes('ppg') && !degradedSources.includes('scg')) {
    return 'accelerometer';
  }
  if (degradedSources.includes('scg') && !degradedSources.includes('ppg')) {
    return 'camera';
  }
  return selected;
}
