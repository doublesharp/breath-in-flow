import { computed, ref } from 'vue';
import { Capacitor } from '@capacitor/core';
import { AppConfig } from '@breath-in-flow/shared';
import { assertDataWritable } from '@/services/dataReplacement';
import { UPDATE_CACHE_KEY, UPDATE_SETTINGS_KEY } from '@/constants/storageKeys';

// App Store and Google Play copies update through their store. Builds made for a
// store set VITE_DISTRIBUTION, which also drops the GitHub code from the bundle.
export const selfDistributed =
  import.meta.env.VITE_DISTRIBUTION !== 'store' && Capacitor.getPlatform() !== 'ios';

export const downloadsUrl = selfDistributed
  ? 'https://github.com/doublesharp/breath-in-flow/releases/latest'
  : '';
const releasesApi = 'https://api.github.com/repos/doublesharp/breath-in-flow/releases/latest';
const day = 86_400_000;

function readRecord(key: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

// Consent belongs to this installation. A damaged cache must not change it.
function load() {
  const data = readRecord(UPDATE_SETTINGS_KEY);
  if (data?.enabled !== true) return null;
  // Older installations kept the last check alongside consent.
  const cache = readRecord(UPDATE_CACHE_KEY) ?? data;
  return {
    checked: Number.isFinite(cache.checked) ? Number(cache.checked) : 0,
    attempted: Number.isFinite(cache.attempted) ? Number(cache.attempted) : 0,
    latest: parseVersion(cache.latest),
    dismissed: parseVersion(cache.dismissed),
  };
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

let attempted = stored?.attempted ?? 0;

function resetChecks() {
  request?.abort();
  request = undefined;
  checking.value = false;
  enabled.value = false;
  checked = attempted = 0;
  latest.value = dismissed.value = error.value = '';
}

function syncSettings() {
  const saved = load();
  if (!saved) {
    if (enabled.value) resetChecks();
    return false;
  }
  enabled.value = true;
  checked = saved.checked;
  attempted = saved.attempted;
  latest.value = saved.latest;
  dismissed.value = saved.dismissed;
  return true;
}

if (selfDistributed) {
  window.addEventListener('storage', ({ key }) => {
    if (key === null || key === UPDATE_SETTINGS_KEY || key === UPDATE_CACHE_KEY) syncSettings();
  });
}

// Only an explicit opt-in may write consent. Late responses write cache
// data only and therefore cannot silently turn checks back on.
function saveCache() {
  if (!load()) {
    resetChecks();
    return false;
  }
  try {
    assertDataWritable();
    localStorage.setItem(
      UPDATE_CACHE_KEY,
      JSON.stringify({ checked, attempted, latest: latest.value, dismissed: dismissed.value })
    );
    return true;
  } catch {
    return false;
  }
}

export function clearUpdateSettings() {
  localStorage.removeItem(UPDATE_SETTINGS_KEY);
  resetChecks();
  localStorage.removeItem(UPDATE_CACHE_KEY);
}

function setEnabled(value: boolean) {
  error.value = '';
  try {
    assertDataWritable();
    if (!value) clearUpdateSettings();
    else {
      localStorage.setItem(UPDATE_SETTINGS_KEY, JSON.stringify({ enabled: true }));
      enabled.value = true;
      void check();
    }
    return true;
  } catch {
    error.value = 'Could not save your update preference on this device.';
    return false;
  }
}

function reserveDailyCheck() {
  if (!syncSettings() || navigator.onLine === false || checking.value) return false;
  const now = Date.now();
  if ([attempted, checked].some((last) => last && now >= last && now - last < day)) return false;
  attempted = now;
  return saveCache();
}

async function check(automatic = false) {
  if (!selfDistributed) return;
  if (automatic) {
    try {
      const allowed = navigator.locks
        ? await navigator.locks.request(UPDATE_CACHE_KEY, reserveDailyCheck)
        : reserveDailyCheck();
      if (!allowed || !enabled.value || !load()) return;
    } catch {
      // A denied lock skips this automatic check. Manual checks need no reservation.
      return;
    }
  }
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
        saveCache();
      }
    }
  }
}

function dismiss() {
  dismissed.value = latest.value;
  if (!saveCache() && enabled.value)
    error.value = 'Could not save your update preference on this device.';
}

export function useReleaseUpdates() {
  return { enabled, setEnabled, checking, check, error, available, latest, showNotice, dismiss };
}
