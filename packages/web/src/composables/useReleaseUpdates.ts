import { computed, ref } from 'vue';
import { Capacitor } from '@capacitor/core';
import { AppConfig } from '@breath-in-flow/shared';
import { UPDATE_SETTINGS_KEY } from '@/constants/storageKeys';

// App Store and Google Play copies update through their store. Builds made for a
// store set VITE_DISTRIBUTION, which also drops the GitHub code from the bundle.
export const selfDistributed =
  import.meta.env.VITE_DISTRIBUTION !== 'store' && Capacitor.getPlatform() !== 'ios';

export const downloadsUrl = selfDistributed
  ? 'https://github.com/doublesharp/breath-in-flow/releases/latest'
  : '';
const releasesApi = 'https://api.github.com/repos/doublesharp/breath-in-flow/releases/latest';
const day = 86_400_000;

// Consent belongs to this installation. Restoring someone else's backup must
// never opt this device into network requests.
function load() {
  try {
    const data = JSON.parse(localStorage.getItem(UPDATE_SETTINGS_KEY) || 'null');
    if (data?.enabled === true) {
      return {
        checked: Number.isFinite(data.checked) ? Number(data.checked) : 0,
        latest: parseVersion(data.latest),
        dismissed: parseVersion(data.dismissed),
      };
    }
  } catch {
    // Offline-only is the safe default for corrupt or unavailable storage.
  }
  return null;
}

function parseVersion(value: unknown): string {
  if (typeof value !== 'string' || !/^v?\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(value)) return '';
  return value.replace(/^v/, '');
}

function newer(version: string) {
  const local = AppConfig.version.split('.').map(Number);
  const remote = version.split('.').map(Number);
  const first = remote.findIndex((n, i) => n !== local[i]);
  return first !== -1 && remote[first] > local[first];
}

const stored = load();
const enabled = ref(!!stored);
const latest = ref(stored?.latest || '');
const dismissed = ref(stored?.dismissed || '');
const checking = ref(false);
const error = ref('');
const available = computed(() => !!latest.value && newer(latest.value));
const showNotice = computed(
  () => selfDistributed && enabled.value && available.value && latest.value !== dismissed.value
);
let checked = stored?.checked ?? 0;
let request: AbortController | undefined;

function persist(reportError = true) {
  try {
    if (enabled.value) {
      localStorage.setItem(
        UPDATE_SETTINGS_KEY,
        JSON.stringify({
          enabled: true,
          checked,
          latest: latest.value,
          dismissed: dismissed.value,
        })
      );
    } else {
      localStorage.removeItem(UPDATE_SETTINGS_KEY);
    }
    return true;
  } catch {
    if (reportError) {
      error.value = 'Could not save your update preference on this device.';
    }
    return false;
  }
}

export function clearUpdateSettings() {
  request?.abort();
  request = undefined;
  checking.value = false;
  enabled.value = false;
  checked = 0;
  latest.value = dismissed.value = error.value = '';
  localStorage.removeItem(UPDATE_SETTINGS_KEY);
}

function setEnabled(value: boolean) {
  const previous = enabled.value;
  error.value = '';
  enabled.value = value;
  if (!persist()) {
    enabled.value = previous;
    return false;
  }
  if (!value) {
    request?.abort();
    request = undefined;
    checking.value = false;
    checked = 0;
    dismissed.value = latest.value = '';
  } else {
    void check();
  }
  return true;
}

async function check(automatic = false) {
  if (!selfDistributed) return;
  const elapsed = Date.now() - checked;
  if (automatic && (!enabled.value || (checked && elapsed >= 0 && elapsed < day))) return;
  if (automatic && typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (checking.value) return;
  checking.value = true;
  if (!automatic) error.value = '';
  const controller = new AbortController();
  request = controller;
  const timeout = setTimeout(() => controller.abort(), 8000);
  let succeeded = false;
  try {
    const response = await fetch(releasesApi, {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error();
    const data = await response.json();
    const version = parseVersion(data.tag_name);
    if (!version || data.draft || data.prerelease) throw new Error();
    if (request === controller && !controller.signal.aborted) {
      latest.value = version;
      error.value = '';
      succeeded = true;
    }
  } catch {
    if (request === controller && !automatic) {
      error.value = 'Could not check GitHub. Try again when you’re online.';
    }
  } finally {
    clearTimeout(timeout);
    if (request === controller) {
      request = undefined;
      checking.value = false;
      if (succeeded && enabled.value) {
        checked = Date.now();
        persist(false);
      }
    }
  }
}

function dismiss() {
  dismissed.value = latest.value;
  persist();
}

export function useReleaseUpdates() {
  return { enabled, setEnabled, checking, check, error, available, latest, showNotice, dismiss };
}
