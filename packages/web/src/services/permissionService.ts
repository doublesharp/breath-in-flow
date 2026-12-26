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

/**
 * Check if DeviceMotion is available and permitted.
 * iOS 13+ requires explicit permission request.
 * Android Capacitor WebView may not have DeviceMotionEvent — use @capacitor/motion instead.
 */
async function requestMotionPermission(): Promise<PermissionStatus> {
  // iOS 13+ requires explicit permission
  if (
    typeof window !== 'undefined' &&
    'DeviceMotionEvent' in window &&
    typeof (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> })
      .requestPermission === 'function'
  ) {
    try {
      const permission = await (
        DeviceMotionEvent as unknown as { requestPermission: () => Promise<string> }
      ).requestPermission();
      return permission === 'granted' ? 'granted' : 'denied';
    } catch {
      return 'denied';
    }
  }

  // On native Capacitor, @capacitor/motion handles this — always available
  if (Capacitor.isNativePlatform()) {
    return 'granted';
  }

  // Desktop/web — check if DeviceMotionEvent exists
  if (typeof window !== 'undefined' && 'DeviceMotionEvent' in window) {
    return 'granted';
  }

  return 'unknown';
}

/**
 * Request all permissions needed for sensor mode.
 * Returns an object with the status of each permission.
 */
export async function requestSensorPermissions(
  mode: 'camera' | 'accelerometer' | 'dual'
): Promise<{ camera: PermissionStatus; motion: PermissionStatus }> {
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

  const [camera, motion] = await Promise.all([cameraPermission, motionPermission]);
  return { camera, motion };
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
