import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfig, DEFAULT_BREATHING_CONFIG, SessionSchema } from '@breath-in-flow/shared';
import { SESSIONS_STORAGE_KEY } from '@/constants/storageKeys';

const mocks = vi.hoisted(() => ({
  appGetInfo: vi.fn(),
  deviceGetInfo: vi.fn(),
  share: vi.fn(),
  isNativePlatform: vi.fn(() => false),
  getPlatform: vi.fn(() => 'ios'),
  writeFile: vi.fn(),
  appendFile: vi.fn(),
  deleteFile: vi.fn(),
  readdir: vi.fn(),
}));

vi.mock('@capacitor/app', () => ({ App: { getInfo: mocks.appGetInfo } }));
vi.mock('@capacitor/device', () => ({ Device: { getInfo: mocks.deviceGetInfo } }));
vi.mock('@capacitor/share', () => ({ Share: { share: mocks.share } }));
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: mocks.isNativePlatform,
    getPlatform: mocks.getPlatform,
  },
}));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: mocks.writeFile,
    appendFile: mocks.appendFile,
    deleteFile: mocks.deleteFile,
    readdir: mocks.readdir,
  },
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
}));

import {
  clearCachedBackups,
  pruneCachedBackups,
  createSupportMessage,
  sendSupportMessage,
  shareBackupFile,
} from '../../src/services/supportService';

const APP_INFO = {
  name: 'Breath in Flow',
  id: 'com.breathinflow.app',
  build: '42',
  version: '1.0.0',
};
const DEVICE_INFO = {
  platform: 'ios',
  operatingSystem: 'iOS',
  osVersion: '17.2',
  model: 'iPhone15,2',
};

const DRAFT = [
  'App: Breath in Flow 1.0.0 (42)',
  'Platform: ios',
  'OS: iOS 17.2',
  'Device: iPhone15,2',
  '',
  'Feedback:',
].join('\n');

function stubClipboard() {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  return writeText;
}

describe('supportService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isNativePlatform.mockReturnValue(false);
    mocks.getPlatform.mockReturnValue('ios');
    mocks.appGetInfo.mockResolvedValue(APP_INFO);
    mocks.deviceGetInfo.mockResolvedValue(DEVICE_INFO);
    mocks.deleteFile.mockResolvedValue(undefined);
    mocks.readdir.mockResolvedValue({ files: [] });
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe('createSupportMessage', () => {
    it('names the app version on web and desktop, where native app info is unavailable', async () => {
      mocks.appGetInfo.mockRejectedValue(new Error('Not implemented on web.'));
      expect(await createSupportMessage()).toContain(
        `App: ${AppConfig.appName} ${AppConfig.version}`
      );
    });

    it('gathers native info only when called, never on import', async () => {
      vi.resetModules();
      const fresh = await import('../../src/services/supportService');
      expect(mocks.appGetInfo).not.toHaveBeenCalled();
      expect(mocks.deviceGetInfo).not.toHaveBeenCalled();
      expect(await fresh.createSupportMessage()).toBe(DRAFT);
      expect(mocks.appGetInfo).toHaveBeenCalledOnce();
      expect(mocks.deviceGetInfo).toHaveBeenCalledOnce();
    });

    it('shares only the device draft without reading practice or pulse storage', async () => {
      const session = SessionSchema.parse({
        id: crypto.randomUUID(),
        configSnapshot: { ...DEFAULT_BREATHING_CONFIG, name: 'Morning Ritual Secret' },
        startedAt: new Date(),
        checkIn: { before: 2, comment: 'Private notes' },
      });
      localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify([session]));
      const read = vi.spyOn(localStorage, 'getItem');
      const open = vi.fn();
      vi.stubGlobal('indexedDB', { open });
      mocks.share.mockResolvedValue(undefined);
      await expect(sendSupportMessage()).resolves.toEqual({ method: 'share', message: DRAFT });
      expect(mocks.share).toHaveBeenCalledExactlyOnceWith({
        title: 'Breath in Flow feedback',
        dialogTitle: 'Breath in Flow feedback',
        text: DRAFT,
      });
      expect(read).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
    });

    it('still returns a usable message when native info is unavailable', async () => {
      mocks.appGetInfo.mockRejectedValue(new Error('no app plugin'));
      mocks.deviceGetInfo.mockRejectedValue(new Error('no device plugin'));

      const message = await createSupportMessage();

      expect(message).toContain('Feedback:');
      expect(message).not.toContain('undefined');
    });
  });

  describe('sendSupportMessage fallback order', () => {
    it.each([null, window])(
      'returns a copyable draft after a mailto attempt (%#)',
      async (handle) => {
        mocks.share.mockRejectedValue(new Error('no share'));
        const open = vi.spyOn(window, 'open').mockReturnValue(handle);
        const writeText = stubClipboard();
        await expect(sendSupportMessage()).resolves.toEqual({ method: 'email', message: DRAFT });
        expect(open).toHaveBeenCalledExactlyOnceWith(expect.any(String), '_self');
        const url = new URL(String(open.mock.calls[0][0]));
        expect(url.protocol).toBe('mailto:');
        expect(url.pathname).toBe('hello@breathinflow.app');
        expect([...url.searchParams]).toEqual([
          ['subject', 'Breath in Flow feedback'],
          ['body', DRAFT],
        ]);
        expect(writeText).not.toHaveBeenCalled();
      }
    );

    it('falls back to the clipboard when share and email both fail', async () => {
      mocks.share.mockRejectedValue(new Error('no share'));
      vi.spyOn(window, 'open').mockImplementation(() => {
        throw new Error('blocked');
      });
      const writeText = stubClipboard();

      const result = await sendSupportMessage();

      expect(result.method).toBe('clipboard');
      expect(writeText).toHaveBeenCalledExactlyOnceWith(DRAFT);
    });

    it.each([new Error('Share canceled'), new DOMException('aborted', 'AbortError')])(
      'stops after cancellation (%#)',
      async (error) => {
        mocks.share.mockRejectedValue(error);
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const writeText = stubClipboard();
        expect((await sendSupportMessage()).method).toBe('cancel');
        expect(open).not.toHaveBeenCalled();
        expect(writeText).not.toHaveBeenCalled();
      }
    );
  });

  describe('shareBackupFile', () => {
    const JSON_PAYLOAD = ['{"formatVersion":1', '}'];
    const FILENAME = 'breath-in-flow-backup-2026-07-01.json';

    it('leaves the browser filesystem alone when erasing or pruning', async () => {
      await clearCachedBackups();
      await pruneCachedBackups();
      expect(mocks.readdir).not.toHaveBeenCalled();
    });

    describe('native', () => {
      beforeEach(() => {
        mocks.isNativePlatform.mockReturnValue(true);
        mocks.writeFile.mockImplementation(async ({ path }) => ({ uri: 'file:///cache/' + path }));
        mocks.appendFile.mockReset().mockResolvedValue(undefined);
        mocks.share.mockResolvedValue(undefined);
      });

      it('shares a cached URI and deletes the file when iOS finishes', async () => {
        expect((await shareBackupFile(JSON_PAYLOAD, FILENAME)).method).toBe('share');
        const { path } = mocks.writeFile.mock.calls[0][0];
        const file = { path, directory: 'CACHE', encoding: 'utf8' };
        expect(mocks.writeFile).toHaveBeenCalledExactlyOnceWith({ ...file, data: '' });
        expect(mocks.appendFile).toHaveBeenCalledExactlyOnceWith({
          ...file,
          data: JSON_PAYLOAD.join(''),
        });
        expect(mocks.share).toHaveBeenCalledExactlyOnceWith({
          title: 'Breath in Flow backup',
          dialogTitle: 'Share your backup',
          url: 'file:///cache/' + path,
        });
        expect(mocks.deleteFile).toHaveBeenCalledExactlyOnceWith({ path, directory: 'CACHE' });
      });

      it('preserves same-day Android handoffs and prunes only day-old backups before writing', async () => {
        mocks.getPlatform.mockReturnValue('android');
        vi.useFakeTimers({ toFake: ['Date'] });
        await shareBackupFile(JSON_PAYLOAD, FILENAME);
        const first = mocks.writeFile.mock.calls[0][0].path;
        expect(first).toMatch(/^breath-in-flow-backup-2026-07-01-.+\.json$/);
        const mtime = Date.now() - 86_400_000;
        const files = [
          { name: first, mtime: mtime + 1 },
          { name: FILENAME, mtime },
          { name: 'other.json', mtime },
          { name: 'breath-in-flow-backup-old.txt', mtime },
          { name: 'breath-in-flow-backup-folder.json', type: 'directory', mtime },
          { name: 'breath-in-flow-backup-unknown.json' },
        ];
        mocks.readdir.mockResolvedValue({ files });
        await pruneCachedBackups();
        expect(mocks.deleteFile).toHaveBeenCalledExactlyOnceWith({
          path: FILENAME,
          directory: 'CACHE',
        });
        mocks.deleteFile.mockClear();
        await shareBackupFile(['new'], FILENAME);
        const second = mocks.writeFile.mock.calls[1][0].path;
        expect(first).not.toBe(second);
        expect(mocks.share.mock.calls.map(([{ url }]) => url)).toEqual([
          'file:///cache/' + first,
          'file:///cache/' + second,
        ]);
        expect(mocks.deleteFile).toHaveBeenCalledExactlyOnceWith({
          path: FILENAME,
          directory: 'CACHE',
        });
        expect(mocks.deleteFile.mock.invocationCallOrder[0]).toBeLessThan(
          mocks.writeFile.mock.invocationCallOrder[1]
        );

        mocks.deleteFile.mockClear();
        await clearCachedBackups();
        expect(mocks.deleteFile.mock.calls.map(([{ path }]) => path)).toEqual([
          first,
          FILENAME,
          'breath-in-flow-backup-unknown.json',
        ]);
      });

      it('reports listing failures on erase but still permits launch and export', async () => {
        mocks.readdir.mockRejectedValue(new Error('cache unavailable'));
        await expect(clearCachedBackups()).rejects.toThrow('cache unavailable');
        await expect(pruneCachedBackups()).resolves.toBeUndefined();
        await expect(shareBackupFile(JSON_PAYLOAD, FILENAME)).resolves.toEqual({ method: 'share' });
      });

      it('attempts every deletion and propagates failures only on explicit erase', async () => {
        mocks.readdir.mockResolvedValue({
          files: [
            { name: FILENAME, mtime: 1 },
            { name: 'breath-in-flow-backup.json', mtime: 1 },
          ],
        });
        mocks.deleteFile.mockRejectedValue(new Error('delete failed'));
        await expect(clearCachedBackups()).rejects.toThrow('delete failed');
        expect(mocks.deleteFile).toHaveBeenCalledTimes(2);
        await expect(pruneCachedBackups()).resolves.toBeUndefined();
        expect(mocks.deleteFile).toHaveBeenCalledTimes(4);
      });

      it('hands a long backup to native code in parts, and deletes it if one cannot be written', async () => {
        // The third part alone is longer than one write, and an emoji sits where it has to be split.
        const parts = [
          'a'.repeat(600_000),
          'b'.repeat(600_000),
          `${'c'.repeat(799_999)}🌅${'d'.repeat(900_000)}`,
        ];

        await shareBackupFile(parts, FILENAME);
        const writes = mocks.appendFile.mock.calls.map(([{ data }]) => data);
        expect(writes.map((data) => data.length)).toEqual([1_000_000, 1_000_001, 900_000]);
        expect(writes.join('')).toBe(parts.join(''));
        expect(writes[1].endsWith('🌅')).toBe(true);

        mocks.share.mockClear();
        mocks.deleteFile.mockClear();
        mocks.appendFile.mockRejectedValue(new Error('No space left'));
        await expect(shareBackupFile(parts, FILENAME)).rejects.toThrow('No space left');
        expect(mocks.share).not.toHaveBeenCalled();
        expect(mocks.deleteFile).toHaveBeenCalledOnce();
      });

      it('deletes the temp file even when the native share fails', async () => {
        // A genuine failure (not the "Share canceled" cancel string) still throws.
        mocks.share.mockRejectedValue(new Error('user cancelled'));

        await expect(shareBackupFile(JSON_PAYLOAD, FILENAME)).rejects.toThrow('user cancelled');
        expect(mocks.deleteFile).toHaveBeenCalledWith({
          path: mocks.writeFile.mock.calls[0][0].path,
          directory: 'CACHE',
        });
      });

      it.each(['ios', 'android'])('deletes the canceled share on %s', async (platform) => {
        mocks.getPlatform.mockReturnValue(platform);
        mocks.share.mockRejectedValue(new Error('Share canceled'));

        const result = await shareBackupFile(JSON_PAYLOAD, FILENAME);

        expect(result.method).toBe('cancel');
        expect(mocks.deleteFile).toHaveBeenCalledWith({
          path: mocks.writeFile.mock.calls[0][0].path,
          directory: 'CACHE',
        });
      });
    });

    function setupBrowser(share?: ReturnType<typeof vi.fn>) {
      vi.useFakeTimers();
      vi.stubGlobal('navigator', { share, canShare: () => true });
      const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
      const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
      const click = vi.fn();
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement
      ) {
        click(this.href, this.download);
      });
      return { create, revoke, click };
    }

    async function expectBackup(file: File) {
      expect(file.name).toBe(FILENAME);
      expect(file.type).toBe('application/json');
      expect(await file.text()).toBe(JSON_PAYLOAD.join(''));
    }

    it('stops on a web share cancellation without downloading', async () => {
      const share = vi.fn().mockRejectedValue(new DOMException('aborted', 'AbortError'));
      const { create, click } = setupBrowser(share);
      expect((await shareBackupFile(JSON_PAYLOAD, FILENAME)).method).toBe('cancel');
      expect(create).not.toHaveBeenCalled();
      expect(click).not.toHaveBeenCalled();
    });

    it('prefers navigator.share with files on the web', async () => {
      const share = vi.fn().mockResolvedValue(undefined);
      const { create } = setupBrowser(share);
      expect((await shareBackupFile(JSON_PAYLOAD, FILENAME)).method).toBe('share');
      expect(share).toHaveBeenCalledExactlyOnceWith({
        title: 'Breath in Flow backup',
        files: [expect.any(File)],
      });
      await expectBackup(share.mock.calls[0][0].files[0]);
      expect(create).not.toHaveBeenCalled();
    });

    it.each(['unavailable', 'rejected'])('downloads when web sharing is %s', async (reason) => {
      const share =
        reason === 'rejected'
          ? vi.fn().mockRejectedValue(new Error('permission denied'))
          : undefined;
      const { create, revoke, click } = setupBrowser(share);
      expect((await shareBackupFile(JSON_PAYLOAD, FILENAME)).method).toBe('download');
      if (share) expect(share).toHaveBeenCalledOnce();
      expect(create).toHaveBeenCalledOnce();
      await expectBackup(create.mock.calls[0][0] as File);
      expect(click).toHaveBeenCalledExactlyOnceWith('blob:mock', FILENAME);
      vi.advanceTimersByTime(59_999);
      expect(revoke).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:mock');
    });
  });
});
