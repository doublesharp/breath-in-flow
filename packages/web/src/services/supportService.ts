import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Device } from '@capacitor/device';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { AppConfig } from '@breath-in-flow/shared';
import { v4 as uuid } from 'uuid';

// User-initiated support only: this module reads no stored practice/HRV data. A
// support message is assembled purely from App/Device info plus a static prompt,
// so it can never leak sessions, measurements, check-ins, or camera data.
const SUPPORT_EMAIL = 'hello@breathinflow.app';
const SUPPORT_TITLE = 'Breath in Flow feedback';
const BACKUP_TITLE = 'Breath in Flow backup';
const BACKUP_CACHE_FILE = /^breath-in-flow-backup(?:-[^/]+)?\.json$/;
const SHARE_RETENTION_MS = 24 * 60 * 60 * 1000;
const DOWNLOAD_GRACE_MS = 60_000;
const WRITE_LENGTH = 1_000_000;

export type SupportSendMethod = 'share' | 'email' | 'clipboard' | 'cancel';

export interface SupportSendResult {
  method: SupportSendMethod;
  message: string;
}

export type BackupShareMethod = 'share' | 'download' | 'cancel';

export interface BackupShareResult {
  method: BackupShareMethod;
}

// A user dismissing the share sheet is not a failure and must NOT fall through
// to a fallback (email/clipboard/download) or an error — it is a quiet no-op.
// @capacitor/share@8 makes cancellation distinguishable:
//   - iOS   (ios/Sources/SharePlugin/SharePlugin.swift):   call.reject("Share canceled")
//   - Android(android/.../share/SharePlugin.java):          call.reject("Share canceled")
//   - Web   (delegates to navigator.share):                 rejects with a
//            DOMException whose name is "AbortError" on cancel.
// Both native platforms use the exact string "Share canceled" (American spelling,
// single "l"), so a genuine failure with a different message still falls back.
function isShareCancel(error: unknown): boolean {
  if ((error as { name?: unknown } | null)?.name === 'AbortError') return true;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.toLowerCase() === 'share canceled';
}

// Gathers device/app context lazily, only when invoked (never on import/mount).
// Each native call is tolerated independently so a missing plugin still yields a
// usable message rather than throwing.
export async function createSupportMessage(): Promise<string> {
  const lines: string[] = [];
  const [appResult, deviceResult] = await Promise.allSettled([App.getInfo(), Device.getInfo()]);

  if (appResult.status === 'fulfilled') {
    const app = appResult.value;
    lines.push(`App: ${app.name} ${app.version} (${app.build})`);
  } else {
    // The web and desktop apps have no native app info.
    lines.push(`App: ${AppConfig.appName} ${AppConfig.version}`);
  }
  if (deviceResult.status === 'fulfilled') {
    const device = deviceResult.value;
    lines.push(`Platform: ${device.platform}`);
    lines.push(`OS: ${device.operatingSystem} ${device.osVersion}`);
    lines.push(`Device: ${device.model}`);
  }

  lines.push('', 'Feedback:');
  return lines.join('\n');
}

export async function sendSupportMessage(): Promise<SupportSendResult> {
  const message = await createSupportMessage();

  try {
    await Share.share({ title: SUPPORT_TITLE, text: message, dialogTitle: SUPPORT_TITLE });
    return { method: 'share', message };
  } catch (error) {
    if (isShareCancel(error)) return { method: 'cancel', message };
  }

  try {
    const mailto = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(
      SUPPORT_TITLE
    )}&body=${encodeURIComponent(message)}`;
    window.open(mailto, '_self');
    // Neither null nor a Window proves a mail app opened. Keep the exact draft available to copy.
    return { method: 'email', message };
  } catch {
    await navigator.clipboard.writeText(message);
    return { method: 'clipboard', message };
  }
}

// Every call to native code copies its text several times over, so a long backup crosses about
// a megabyte at a time.
async function writeToCache(path: string, parts: string[]): Promise<string> {
  const file = { path, directory: Directory.Cache, encoding: Encoding.UTF8 };
  const { uri } = await Filesystem.writeFile({ ...file, data: '' });
  let data = '';
  for (const part of parts) {
    data += part;
    while (data.length > WRITE_LENGTH) {
      // An emoji takes two places in a string. Keep both in one write.
      const splitsPair = /[\uD800-\uDBFF]/.test(data[WRITE_LENGTH - 1]);
      const end = splitsPair ? WRITE_LENGTH + 1 : WRITE_LENGTH;
      await Filesystem.appendFile({ ...file, data: data.slice(0, end) });
      data = data.slice(end);
    }
  }
  if (data) await Filesystem.appendFile({ ...file, data });
  return uri;
}

async function removeCachedBackups(cutoff?: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const { files } = await Filesystem.readdir({ path: '', directory: Directory.Cache });
  const backups = files.filter(
    ({ name, type, mtime }) =>
      type !== 'directory' &&
      BACKUP_CACHE_FILE.test(name) &&
      (cutoff === undefined || (mtime > 0 && mtime <= cutoff))
  );
  const results = await Promise.allSettled(
    backups.map(({ name }) => Filesystem.deleteFile({ path: name, directory: Directory.Cache }))
  );
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
}

export function clearCachedBackups(): Promise<void> {
  return removeCachedBackups();
}

// Android receivers can still be reading the shared URI long after the chooser returns.
export function pruneCachedBackups(): Promise<void> {
  return removeCachedBackups(Date.now() - SHARE_RETENTION_MS).catch(() => {});
}

async function shareBackupFileNative(
  parts: string[],
  filename: string
): Promise<BackupShareResult> {
  await pruneCachedBackups();
  const path = filename.replace(/\.json$/, `-${uuid()}.json`);
  let keepForAsyncAndroidShare = false;
  try {
    const url = await writeToCache(path, parts);
    await Share.share({ title: BACKUP_TITLE, url, dialogTitle: 'Share your backup' });
    keepForAsyncAndroidShare = Capacitor.getPlatform() === 'android';
    return { method: 'share' };
  } catch (error) {
    if (isShareCancel(error)) return { method: 'cancel' };
    throw error;
  } finally {
    if (!keepForAsyncAndroidShare) {
      await Filesystem.deleteFile({ path, directory: Directory.Cache }).catch(() => {});
    }
  }
}

async function shareBackupFileWeb(parts: string[], filename: string): Promise<BackupShareResult> {
  const file = new File(parts, filename, { type: 'application/json' });
  if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] }) !== false) {
    try {
      await navigator.share({ files: [file], title: BACKUP_TITLE });
      return { method: 'share' };
    } catch (error) {
      if (isShareCancel(error)) return { method: 'cancel' };
    }
  }

  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Some browsers read the file only after the click returns, and cancel the
  // download if it is already gone.
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_GRACE_MS);
  return { method: 'download' };
}

// Shares a backup file made of the given parts. On native it round-trips through a temporary
// cache file (required by the share sheet's URI contract); on web it prefers the
// Web Share API and otherwise triggers a download.
export async function shareBackupFile(
  parts: string[],
  filename: string
): Promise<BackupShareResult> {
  if (Capacitor.isNativePlatform()) {
    return shareBackupFileNative(parts, filename);
  }
  return shareBackupFileWeb(parts, filename);
}
