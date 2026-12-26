/** The ways to read a pulse, and what to tell the person before and during a reading. */
export const pulseSensors = [
  {
    value: 'camera' as const,
    label: 'Camera',
    description: 'Recommended. Rest a fingertip over the rear camera.',
    reminder: 'Keep your fingertip over the rear camera and stay still.',
    steps: [
      'Rest a fingertip over the rear camera lens.',
      'The flash turns on to light your finger. It can feel warm.',
      'Press lightly, without squeezing, and relax your hand.',
      'Stay still until the timer ends.',
    ],
  },
  {
    value: 'accelerometer' as const,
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
    value: 'dual' as const,
    label: 'Both',
    description: 'Phone on your chest, with a fingertip over the camera.',
    reminder: 'Keep the phone on your chest and your fingertip over the camera.',
    steps: [
      'Lie back and place the phone screen-down on your chest.',
      'Rest a fingertip over the rear camera lens.',
      'The flash turns on to light your finger. It can feel warm.',
      'Breathe normally and stay still until the timer ends.',
    ],
  },
];

export type PulseSensor = (typeof pulseSensors)[number]['value'];

/** Says which sensor is left when "Both" starts with only one of them. */
export function oneSensorNotice(missing: ('ppg' | 'scg')[]): string {
  const working = missing.includes('scg') ? 'the camera' : 'the chest sensor';
  return `One sensor is unavailable. Continuing with ${working} only.`;
}
