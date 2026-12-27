<template>
  <div
    class="app-shell min-h-screen relative pb-(--tab-bar) lg:pb-0"
    :class="{ 'flow-paper': pageTone === 'light', 'at-home': activeTab === 'practice' }"
  >
    <!-- Animated background -->
    <div class="animated-bg"></div>

    <GoalOnboarding
      :open="needsOnboarding && !helpOpen && !settingsOpen"
      :save-error="saveError"
      @select="handleGoalSelect"
    />

    <header
      :class="[
        'app-header sticky top-0 z-50 safe-area-top transition-transform duration-300 border-b border-line-subtle',
        headerHidden ? '-translate-y-full' : 'translate-y-0',
      ]"
      style="background: var(--surface-page)"
      @focusin="headerHidden = false"
    >
      <div
        data-testid="app-header-content"
        class="app-header-content mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-[16px] gap-y-[8px] safe-area-x [--gutter-x:1rem] py-[10px] sm:[--gutter-x:1.5rem] sm:py-[12px]"
      >
        <h1 class="app-brand min-w-0 flex items-center gap-3">
          <img
            :src="brandMark"
            class="size-[2.15em] max-h-[44px] max-w-[44px] shrink-0"
            alt=""
            aria-hidden="true"
            width="36"
            height="36"
          />
          <span>{{ AppConfig.appName }}</span>
        </h1>

        <div class="ml-auto flex min-w-0 max-w-full items-center gap-[8px]">
          <nav
            data-testid="desktop-navigation"
            aria-label="Main"
            class="desktop-nav hidden min-w-0 flex-wrap gap-[4px] rounded-xl p-[4px] lg:flex"
          >
            <button
              v-for="tab in tabs"
              :key="tab.id"
              class="nav-link flex items-center gap-2 rounded-lg"
              :aria-current="isCurrent(tab.id) ? 'page' : undefined"
              @click="activeTab = tab.id"
            >
              <FlowIcon :name="tab.icon" />{{ tab.name }}
            </button>
          </nav>
          <div class="header-actions">
            <HeaderDialog v-model:open="settingsOpen" name="Settings" icon="settings"><AppSettings /></HeaderDialog>
            <HelpSystem v-model:open="helpOpen" />
          </div>
        </div>
      </div>
    </header>

    <main class="max-w-5xl mx-auto app-main safe-area-x [--gutter-x:1rem] sm:[--gutter-x:1.5rem] py-4 sm:py-6">
      <button v-if="activeTab === 'analytics'" class="btn-ghost back-link" @click="activeTab = 'history'">
        <FlowIcon name="arrow-left" /> Journal
      </button>
      <transition :key="practiceResetVersion" name="fade" mode="out-in" @after-leave="showTabFromTop">
        <BreathingPractice
          v-if="activeTab === 'practice'"
          key="practice"
          :goal="selectedGoal ?? undefined"
          :shortcut="needsOnboarding || helpOpen || settingsOpen ? undefined : shortcut"
          @shortcut-handled="shortcut = undefined"
          @open-backup="settingsOpen = true"
          :open-settings="openPracticeSettings"
          :editing-preset-id="editingPresetId"
          @settings-opened="clearSettingsRequest"
          @switch-tab="(tab: string) => (activeTab = tab as 'practice' | 'lab' | 'history' | 'configs' | 'analytics')"
        />
        <LabTab v-else-if="activeTab === 'lab'" key="lab" />
        <SessionHistory
          v-else-if="activeTab === 'history'"
          key="history"
          @repeat="loadConfig"
          @analytics="activeTab = 'analytics'"
          @practice="activeTab = 'practice'"
        />
        <PracticePresets
          v-else-if="activeTab === 'configs'"
          key="configs"
          @load-config="loadConfig"
          @edit-config="editConfig"
          @create-config="createPreset"
        />
        <AnalyticsDashboard v-else-if="activeTab === 'analytics'" key="analytics" @practice="activeTab = 'practice'" />
      </transition>
    </main>

    <nav
      data-testid="mobile-navigation"
      aria-label="Main"
      class="mobile-nav lg:hidden fixed bottom-0 left-0 right-0 z-50 border-t border-line-subtle"
    >
      <div class="flex items-stretch gap-1 pt-1 safe-area-bottom safe-area-x [--gutter-x:0.5rem]">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          class="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-muted"
          :aria-current="isCurrent(tab.id) ? 'page' : undefined"
          @click="activeTab = tab.id"
        >
          <FlowIcon :name="tab.icon" />
          <span class="text-xs font-medium" v-if="tab.id === 'lab'"
            >Pulse<span class="hidden sm:inline"> Variability</span></span
          >
          <span class="text-xs font-medium" v-else>{{ tab.name }}</span>
        </button>
      </div>
    </nav>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, ref, provide, onMounted, onUnmounted, type AsyncComponentLoader } from 'vue';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import AppSettings from './components/AppSettings.vue';
import BreathingPractice from './components/BreathingPractice.vue';
import FlowIcon from './components/FlowIcon.vue';
import GoalOnboarding from './components/GoalOnboarding.vue';
import HeaderDialog from './components/HeaderDialog.vue';
import HelpSystem from './components/HelpSystem.vue';
import TabLoadError from './components/TabLoadError.vue';
import { usePreferences, useStorage } from './composables';
import { goBackInModal } from './composables/useModalIsolation';
import { useSurfaceTone } from './composables/useSurfaceTone';
import { AppConfig, type BreathingConfig, type UserGoal } from '@breath-in-flow/shared';
import brandMark from '../assets/icon.svg';

const { selectedGoal, needsOnboarding, saveError, setGoal } = usePreferences();
const { practiceResetVersion } = useStorage();
const helpOpen = ref(false);
const settingsOpen = ref(false);

function handleGoalSelect(goal: UserGoal) {
  setGoal(goal);
}

const loadTab = (loader: AsyncComponentLoader) => defineAsyncComponent({ loader, errorComponent: TabLoadError });
const AnalyticsDashboard = loadTab(() => import('./components/AnalyticsDashboard.vue'));
const LabTab = loadTab(() => import('./components/LabTab.vue'));
const PracticePresets = loadTab(() => import('./components/PracticePresets.vue'));
const SessionHistory = loadTab(() => import('./components/SessionHistory.vue'));

const tabs = [
  { id: 'practice', name: 'Practice', icon: 'sunrise' },
  { id: 'configs', name: 'Routines', icon: 'library' },
  { id: 'history', name: 'Journal', icon: 'book-open' },
  { id: 'lab', name: 'Pulse Variability', icon: 'activity' },
] as const;
function isCurrent(id: string) {
  return id === activeTab.value || (id === 'history' && activeTab.value === 'analytics');
}
const activeTab = ref<'practice' | 'lab' | 'history' | 'configs' | 'analytics'>('practice');
const pageTone = computed(() => (activeTab.value === 'lab' ? 'dark' : 'light'));
useSurfaceTone(pageTone);
const selectedConfig = ref<BreathingConfig | null>(null);
const openPracticeSettings = ref(false);
const editingPresetId = ref<string>();
let backButtonListener: PluginListenerHandle | null = null;

const shortcut = ref<'three' | 'favorite'>();
let shortcutListener: PluginListenerHandle | undefined;
let disposed = false;

function openShortcut(action?: string | null) {
  if (disposed || (action !== 'three' && action !== 'favorite')) return;
  if (
    helpOpen.value ||
    settingsOpen.value ||
    activeTab.value === 'lab' ||
    (!needsOnboarding.value && document.querySelector('[aria-modal="true"]'))
  )
    return;
  activeTab.value = 'practice';
  shortcut.value = action;
}

function nativeShortcut(url?: string) {
  if (url === 'breathinflow://practice/three') openShortcut('three');
  if (url === 'breathinflow://practice/favorite') openShortcut('favorite');
}

onMounted(async () => {
  if (!Capacitor.isNativePlatform()) {
    const url = new URL(window.location.href);
    if (url.searchParams.has('practice')) {
      openShortcut(url.searchParams.get('practice'));
      url.searchParams.delete('practice');
      history.replaceState(history.state, '', url.href);
    }
    return;
  }
  let opened = false;
  shortcutListener = await NativeApp.addListener('appUrlOpen', ({ url }) => {
    opened = true;
    nativeShortcut(url);
  });
  if (disposed) return void shortcutListener.remove();
  // Capacitor retains the original launch URL across a WebView reload. Only a
  // fresh launch should use it. The listener still accepts new shortcuts.
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  if (navigation?.type === 'reload') return;
  // The privacy policy and its Back link navigate within the same WebView.
  // Its session storage survives those navigations, unlike this component.
  const launchKey = 'breath-in-flow:launch-checked';
  try {
    if (sessionStorage.getItem(launchKey)) return;
    sessionStorage.setItem(launchKey, '1');
  } catch {
    // Without a way to remember the launch, avoid replaying it on return.
    if (document.referrer || navigation?.type === 'back_forward') return;
  }
  const launch = await NativeApp.getLaunchUrl();
  if (!opened) nativeShortcut(launch?.url);
});

// Auto-hide header on scroll down, show on scroll up
const headerHidden = ref(false);
let lastScrollY = 0;
const SCROLL_THRESHOLD = 10;

function onScroll() {
  // The page only seems to be at its top while a dialog holds it. See useModalIsolation.
  if (document.documentElement.hasAttribute('data-held')) return;
  const currentY = window.scrollY;
  if (currentY < 50) {
    // Always show near top of page
    headerHidden.value = false;
  } else if (currentY - lastScrollY > SCROLL_THRESHOLD) {
    // Scrolling down
    headerHidden.value = true;
  } else if (lastScrollY - currentY > SCROLL_THRESHOLD) {
    // Scrolling up
    headerHidden.value = false;
  }
  lastScrollY = currentY;
}

// The page itself scrolls, so a new tab would otherwise open part-way down.
function showTabFromTop() {
  window.scrollTo(0, 0);
  // This is what scrolls while a dialog is open.
  document.getElementById('app')?.scrollTo(0, 0);
  // It opens with its header, also behind a dialog that opens at the same time.
  headerHidden.value = false;
}

onMounted(async () => {
  lastScrollY = window.scrollY;
  window.addEventListener('scroll', onScroll, { passive: true });
  if (Capacitor.isNativePlatform()) {
    backButtonListener = await NativeApp.addListener('backButton', () => {
      // An open dialog or running session owns Back before navigation does.
      if (goBackInModal()) return;
      if (activeTab.value !== 'practice') {
        activeTab.value = activeTab.value === 'analytics' ? 'history' : 'practice';
        return;
      }
      void NativeApp.exitApp();
    });
    if (disposed) void backButtonListener.remove();
  }
});
onUnmounted(() => {
  disposed = true;
  void shortcutListener?.remove();
  window.removeEventListener('scroll', onScroll);
  void backButtonListener?.remove();
  backButtonListener = null;
});

function loadConfig(config: BreathingConfig) {
  selectedConfig.value = config;
  activeTab.value = 'practice';
}

function createPreset() {
  openPracticeSettings.value = true;
  activeTab.value = 'practice';
}

function editConfig(config: BreathingConfig) {
  editingPresetId.value = config.id;
  openPracticeSettings.value = true;
  loadConfig(config);
}

function clearSettingsRequest() {
  openPracticeSettings.value = false;
  editingPresetId.value = undefined;
}

function clearSelectedConfig() {
  selectedConfig.value = null;
}

provide('selectedConfig', selectedConfig);
provide('clearSelectedConfig', clearSelectedConfig);
</script>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.fade-leave-active {
  transition-duration: 0.08s;
}

.fade-enter-from {
  opacity: 0;
  transform: translateY(4px);
}

.fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
</style>
