/**
 * Permission handling for camera and motion sensors.
 * On Android Capacitor, we need to ensure permissions are granted before
 * getUserMedia or DeviceMotion will work in the WebView.
 */

import { Capacitor } from '@capacitor/core';

export type PermissionStatus = 'granted' | 'denied' | 'prompt' | 'unknown';

/**
 * Check and request camera permission.
 * Returns 'granted' if permission is available.
 */
async function requestCameraPermission(): Promise<PermissionStatus> {
  if (!navigator.mediaDevices?.getUserMedia) return 'unknown';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // Permission was acquired; track teardown remains best effort.
      }
    }
    return 'granted';
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unknown';
  }
}

/** Return the iOS 13+ DeviceMotion permission requester when the browser exposes one. */
export function getIosMotionPermissionRequester(): (() => Promise<string>) | null {
  if (typeof DeviceMotionEvent === 'undefined') return null;
  const requester = (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> })
    .requestPermission;
  return typeof requester === 'function' ? () => requester.call(DeviceMotionEvent) : null;
}

// The installed Capacitor Motion plugin also listens for browser events.
async function requestMotionPermission(): Promise<PermissionStatus> {
  if (typeof DeviceMotionEvent === 'undefined') return 'unknown';
  const request = getIosMotionPermissionRequester();
  if (!request) return 'granted';
  try {
    return (await request()) === 'granted' ? 'granted' : 'denied';
  } catch {
    return 'denied';
  }
}

/**
 * Request all permissions needed for sensor mode.
 * Returns an object with the status of each permission.
 */
export async function requestSensorPermissions(
  mode: 'camera' | 'accelerometer' | 'dual',
  signal?: AbortSignal
): Promise<{ camera: PermissionStatus; motion: PermissionStatus }> {
  const cancelled = { camera: 'unknown', motion: 'unknown' } as const;
  if (signal?.aborted) return cancelled;

  // Start gesture-gated motion access before yielding to any camera permission
  // promise. In dual mode this keeps both checks in the same user-activation turn.
  const motionPermission =
    mode === 'accelerometer' || mode === 'dual'
      ? requestMotionPermission()
      : Promise.resolve<PermissionStatus>('unknown');
  const cameraPermission =
    mode === 'camera' || mode === 'dual'
      ? requestCameraPermission()
      : Promise.resolve<PermissionStatus>('unknown');

  const permissions = Promise.all([cameraPermission, motionPermission]).then(
    ([camera, motion]) => ({ camera, motion })
  );
  if (!signal) return permissions;
  // Browser prompts cannot be cancelled. Release the caller now and let the
  // request above dispose of any camera stream that arrives later.
  let abort!: () => void;
  const interruption = new Promise<typeof cancelled>((resolve) => {
    abort = () => resolve(cancelled);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
  try {
    return await Promise.race([permissions, interruption]);
  } finally {
    signal.removeEventListener('abort', abort);
  }
}

/** Explain which access is off and how to turn it on for this platform. */
export function getPermissionDeniedMessage(perms: {
  camera: PermissionStatus;
  motion: PermissionStatus;
}): string | null {
  const camera = perms.camera === 'denied';
  const motion = perms.motion === 'denied';
  if (!camera && !motion) return null;

  const off =
    camera && motion
      ? 'Camera and motion access are off.'
      : `${camera ? 'Camera' : 'Motion'} access is off.`;
  switch (Capacitor.getPlatform()) {
    case 'ios':
      // Settings lists the camera. WebKit asks about motion again after a restart.
      return [
        off,
        camera && 'In the Settings app, find Breath in Flow and turn on Camera.',
        motion && 'Close and reopen the app, then allow motion when asked.',
      ]
        .filter(Boolean)
        .join(' ');
    case 'android':
      return `${off} In the Settings app, open Apps, Breath in Flow, then Permissions.`;
    default:
      return navigator.userAgent.includes('Electron/')
        ? `${off} Allow it for Breath in Flow in your computer's privacy settings, then try again.`
        : `${off} Reload the page and allow access when asked, or check the permissions for this site in your browser.`;
  }
}
