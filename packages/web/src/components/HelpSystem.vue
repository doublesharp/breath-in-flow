<template>
  <div>
    <button class="help-trigger" aria-label="Open help" @click="showHelp = true">
      <FlowIcon name="circle-help" class="help-trigger-icon" />
      <span class="hidden sm:inline">Help</span>
    </button>

    <Teleport to="body">
      <Transition name="help-fade">
        <div v-if="showHelp" class="flow-overlay z-[100]" @click.self="showHelp = false">
          <div
            ref="helpDialogRef"
            data-testid="help-dialog"
            class="flow-paper help-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="help-dialog-title"
            tabindex="-1"
          >
            <header class="dialog-header">
              <h2 id="help-dialog-title" class="section-title">Help</h2>
              <button ref="closeButtonRef" class="dialog-close" aria-label="Close help" @click="showHelp = false">
                <FlowIcon name="x" />
              </button>
            </header>

            <!-- Topics -->
            <div class="help-tab-strip" :class="{ 'help-tab-strip-overflow': moreTabsToRight }">
              <div ref="tabsRef" class="help-tabs" @scroll.passive="updateTabOverflow">
                <button
                  v-for="tab in tabs"
                  :key="tab.id"
                  :class="['help-tab', { 'help-tab-active': activeSection === tab.id }]"
                  :aria-pressed="activeSection === tab.id"
                  @click="openTopic(tab.id, $event)"
                  @focus="revealTab"
                >
                  <FlowIcon :name="tab.icon" />
                  <span>{{ tab.label }}</span>
                </button>
              </div>
              <button
                ref="scrollTopicsRightRef"
                type="button"
                aria-label="Scroll help topics right"
                class="help-scroll-right min-h-[44px] min-w-[44px]"
                :class="{ invisible: !moreTabsToRight }"
                @click="scrollTopicsRight"
              >
                <FlowIcon name="chevron-right" />
              </button>
            </div>

            <!-- A new container per topic starts at the top. -->
            <div :key="activeSection" class="help-content">
              <div v-if="activeSection === 'start'" class="help-section">
                <h3 class="section-title">Getting started</h3>

                <div class="help-card">
                  <h4 class="help-card-title">Your first practice</h4>
                  <ol class="help-list">
                    <li>Open <strong>Practice</strong> and tap <strong>Start practice</strong>.</li>
                    <li>Get comfortable and breathe gently at your own pace.</li>
                    <li>
                      Follow the circle as it opens and closes, or tap the mountain to follow the sun in Horizon view.
                    </li>
                  </ol>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Find your way around</h4>
                  <ul class="help-list">
                    <li><strong>Practice:</strong> Follow a guided session and adjust its rhythm.</li>
                    <li><strong>Routines:</strong> Choose a breathing pattern, or save and edit your own.</li>
                    <li>
                      <strong>Journal:</strong> Look back on sessions, holds, check-ins, and notes. Tap
                      <strong>Analytics</strong> there for weekly sessions and breath-hold trends.
                    </li>
                    <li>
                      <strong>Pulse Variability:</strong> Take an optional pulse reading, or estimate a comfortable
                      breathing rate.
                    </li>
                  </ul>
                </div>
              </div>

              <div v-if="activeSection === 'practice'" class="help-section">
                <h3 class="section-title">During practice</h3>

                <div class="help-card">
                  <h4 class="help-card-title">Breathing phases</h4>
                  <ul class="space-y-2 text-sm text-secondary">
                    <li v-for="phase in phases" :key="phase.name" class="flex items-center gap-3">
                      <span class="size-3 shrink-0 rounded-full" :class="phase.dot" aria-hidden="true"></span>
                      <span
                        ><strong>{{ phase.name }}:</strong> {{ phase.text }}</span
                      >
                    </li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Controls</h4>
                  <ul class="help-list">
                    <li>
                      <strong>Adjust rhythm</strong> changes the timing. Drag the peak to keep the same breath length,
                      or set each phase separately.
                    </li>
                    <li>
                      <strong>Try one breath</strong>, under Sound &amp; voice, previews the cues without saving a
                      session.
                    </li>
                    <li>The mountain switches to Horizon view, and the arrows beside it hide the countdown.</li>
                    <li>
                      <strong>Pause</strong> holds the timer and sounds. <strong>Resume</strong> picks up where you left
                      off.
                    </li>
                    <li>
                      <strong>Beat</strong> and <strong>Voice</strong>, beside the pause button, turn each cue on or off
                      for that session.
                    </li>
                    <li>
                      <strong>Stop</strong> pauses while you decide to save the session, keep practicing, or discard it.
                    </li>
                    <li>
                      <strong>Release hold</strong> ends an extended hold. On a computer, you can also press Space or
                      Enter.
                    </li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">The guide</h4>
                  <p class="text-sm text-secondary">
                    The circle opens as you inhale and closes as you exhale, with the seconds left in each phase. On
                    iPhone and Android, a session pauses by itself if you switch apps.
                  </p>
                </div>
              </div>

              <div v-if="activeSection === 'config'" class="help-section">
                <h3 class="section-title">Practice settings</h3>

                <div class="help-card">
                  <h4 class="help-card-title">Your rhythm</h4>
                  <ul class="help-list">
                    <li><strong>Inhale</strong> and <strong>Exhale</strong> each last from 1 to 60 seconds.</li>
                    <li>
                      <strong>Inhale hold</strong> and <strong>Exhale hold</strong> are optional pauses of up to 60
                      seconds.
                    </li>
                    <li><strong>Breaths per set</strong> is how many breaths make one set.</li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Extended hold</h4>
                  <p class="mb-3 text-sm text-secondary">
                    A longer hold after the last breath of each set. Add a second one with its own type and length if
                    you like.
                  </p>
                  <ul class="help-list">
                    <li><strong>Hold type:</strong> Hold after an inhale or after an exhale.</li>
                    <li><strong>At your pace:</strong> The timer counts up until you tap Release hold.</li>
                    <li><strong>Timed:</strong> The hold ends after the seconds you choose.</li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Sets</h4>
                  <p class="text-sm text-secondary">
                    A set is your breaths plus any extended holds. Choose a <strong>Number of sets</strong>, or 0 to
                    decide after each one. <strong>Rest between sets</strong> starts the next set for you, and 0 waits
                    until you’re ready.
                  </p>
                </div>
              </div>

              <div v-if="activeSection === 'lab'" class="help-section">
                <h3 class="section-title">Pulse Variability</h3>

                <div class="help-card">
                  <h4 class="help-card-title">What the camera measures</h4>
                  <p class="text-sm text-secondary">
                    The camera estimates pulse timing from fingertip color changes and reports pulse-rate variability
                    (PRV). PRV is related to, but not interchangeable with, ECG-derived HRV; this is not an ECG or a
                    medical measurement. Compare trends only when posture, time of day, sensor placement, and protocol
                    are similar.
                  </p>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Sensor choices</h4>
                  <ul class="help-list">
                    <li><strong>Camera:</strong> Cover the rear lens lightly with one fingertip and stay still.</li>
                    <li>
                      <strong>Chest:</strong> Rest the phone flat on your chest and stay still so movement does not mask
                      pulse timing.
                    </li>
                    <li>
                      <strong>Both:</strong> Keep the phone steady on your chest with a fingertip over the rear lens so
                      both signals stay clean.
                    </li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Trends and saved results</h4>
                  <p class="text-sm text-secondary">
                    Tap or drag along a trend to read any point. Under <strong>Recent results</strong>, open a reading
                    to see its full analysis, edit its notes, or delete it.
                  </p>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Why length matters</h4>
                  <p class="text-sm text-secondary">
                    Short recordings support basic time-domain metrics once enough clean beats are detected.
                    Frequency-domain metrics require the full five minutes and stay hidden when a recording is too short
                    or noisy. Missing metrics are left blank instead of estimated.
                  </p>
                </div>

                <div class="help-tip warning">
                  <FlowIcon name="alert" class="text-sand" />
                  <p>
                    Use Pulse Variability results for wellness training and personal trends, not diagnosis. Stop the
                    measurement if you feel unwell and discuss health concerns with a qualified clinician.
                  </p>
                </div>
              </div>

              <div v-if="activeSection === 'techniques'" class="help-section">
                <h3 class="section-title">Breathing techniques</h3>

                <div v-for="technique in techniques" :key="technique.name" class="help-card">
                  <h4 class="help-card-title">{{ technique.name }}</h4>
                  <p class="mb-2 text-sm text-muted">{{ technique.summary }}</p>
                  <p class="help-pattern">
                    <span v-for="(step, index) in technique.steps" :key="index" :class="step.tone">
                      <span v-if="index" class="text-muted" aria-hidden="true">→ </span>{{ step.text }}
                    </span>
                    <span v-if="technique.repeat" class="text-muted">{{ technique.repeat }}</span>
                  </p>
                  <p class="mt-2 text-sm text-secondary">{{ technique.note }}</p>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Diaphragm Resistance Training</h4>
                  <p class="text-sm text-secondary">
                    Use the built-in starter routine with a purpose-designed inspiratory resistance trainer. Begin with
                    light resistance and controlled technique. Endurance work adds comfortable breaths or sets;
                    strengthening uses higher resistance only after technique is consistent.
                  </p>
                  <ul class="help-list mt-3">
                    <li>Do not substitute a blocked airway or improvised restriction.</li>
                    <li>Keep the shoulders and neck relaxed; do not strain or chase breathlessness.</li>
                    <li>Stop for dizziness, faintness, chest pain, unusual shortness of breath, or loss of control.</li>
                  </ul>
                </div>

                <div class="help-tip">
                  <FlowIcon name="leaf" class="text-sage" />
                  <p>Start with shorter hold times and work your way up. Never push to the point of discomfort.</p>
                </div>
              </div>

              <div v-if="activeSection === 'data'" class="help-section">
                <h3 class="section-title">Data and support</h3>
                <DataSupportSettings />
                <h3 class="section-title pt-2">Routines and Journal</h3>

                <div class="help-card">
                  <h4 class="help-card-title">Save a routine</h4>
                  <ol class="help-list">
                    <li>
                      Tap <strong>Adjust rhythm</strong> in Practice, or <strong>New routine</strong> in Routines.
                    </li>
                    <li>Set your rhythm and type a <strong>Routine name</strong>.</li>
                    <li>Tap <strong>Save routine</strong>. You’ll find it under Routines.</li>
                  </ol>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Use a routine</h4>
                  <ul class="help-list">
                    <li><strong>Use routine</strong> opens it in Practice, ready to start.</li>
                    <li>Tap the star to start a routine straight from Practice. Tap it again to unpin it.</li>
                    <li><strong>Edit</strong> changes a routine you saved, and the trash can deletes it.</li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Your Journal</h4>
                  <p class="text-sm text-secondary">
                    Sessions save to this device by themselves. Tap one in <strong>Journal</strong> to see its rhythm,
                    holds, check-ins, and notes, to practice it again, or to delete it.
                  </p>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Analytics</h4>
                  <p class="mb-2 text-sm text-secondary">
                    Choose <strong>Journal → Analytics</strong> to see trends across completed sessions.
                  </p>
                  <ul class="help-list">
                    <li><strong>Totals:</strong> Every session and set so far, with your average and longest hold.</li>
                    <li><strong>Sessions per week:</strong> How often you practice, over a month or up to a year.</li>
                    <li>
                      <strong>Breath holds:</strong> How your inhale and exhale holds change over the same period.
                    </li>
                  </ul>
                </div>
              </div>

              <div v-if="activeSection === 'tips'" class="help-section">
                <h3 class="section-title">Tips</h3>

                <div class="help-card">
                  <h4 class="help-card-title">Before you start</h4>
                  <ul class="help-list">
                    <li>Find a quiet, comfortable place to sit or lie down.</li>
                    <li>Loosen tight clothing around your chest or waist.</li>
                    <li>Keep your spine tall and your shoulders relaxed.</li>
                    <li>Close your eyes or soften your gaze.</li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">As you breathe</h4>
                  <ul class="help-list">
                    <li>Breathe through your nose when comfortable.</li>
                    <li>Let your belly and lower ribs expand gently on inhale.</li>
                    <li>Keep your jaw, neck, and shoulders soft.</li>
                    <li>Stop and breathe normally if you feel dizzy or strained.</li>
                    <li>Let the breath move smoothly without forcing volume or hold time.</li>
                  </ul>
                </div>

                <div class="help-card">
                  <h4 class="help-card-title">Building your practice</h4>
                  <ul class="help-list">
                    <li>Begin with short three-to-five-minute sessions.</li>
                    <li>Practice consistently, aiming for a few minutes most days.</li>
                    <li>Lengthen your holds gradually as comfort grows.</li>
                    <li>Review your weeks in Journal → Analytics.</li>
                    <li>Save the rhythms you like as routines.</li>
                  </ul>
                </div>

                <div class="help-tip warning">
                  <FlowIcon name="alert" class="text-sand" />
                  <div>
                    <p class="font-medium text-sand">Practice safely</p>
                    <p>
                      Consult a healthcare provider before starting breathwork if you have a respiratory or
                      cardiovascular condition, or if you are pregnant. Never practice breath holds in water or while
                      driving, and stop immediately if you feel unwell.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <footer class="help-footer">
              <p class="text-sm text-muted">{{ AppConfig.appName }} · {{ AppConfig.version }}</p>
            </footer>
          </div>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { AppConfig } from '@breath-in-flow/shared';
import { ref, watch } from 'vue';
import { useModalIsolation } from '../composables/useModalIsolation';
import DataSupportSettings from './DataSupportSettings.vue';
import FlowIcon from './FlowIcon.vue';

const showHelp = defineModel<boolean>('open', { default: false });
const activeSection = ref('start');
const helpDialogRef = ref<HTMLElement | null>(null);
const closeButtonRef = ref<HTMLElement | null>(null);
const tabsRef = ref<HTMLElement | null>(null);
const scrollTopicsRightRef = ref<HTMLButtonElement | null>(null);
const moreTabsToRight = ref(false);

function updateTabOverflow() {
  const strip = tabsRef.value;
  moreTabsToRight.value = !!strip && strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1;
  if (!moreTabsToRight.value && scrollTopicsRightRef.value === document.activeElement) {
    (strip?.lastElementChild as HTMLButtonElement | null)?.focus({ preventScroll: true });
  }
}

function scrollTopicsRight() {
  const strip = tabsRef.value;
  if (strip) strip.scrollBy({ left: Math.max(44, strip.clientWidth - 60) });
}

// Centered, so the topics on either side stay within reach.
function openTopic(id: string, event: MouseEvent) {
  activeSection.value = id;
  (event.currentTarget as HTMLElement).scrollIntoView({ inline: 'center', block: 'nearest' });
}

function revealTab(event: FocusEvent) {
  const tab = event.currentTarget as HTMLElement;
  // Pressing with a mouse also focuses the tab, which must not move from under the pointer.
  if (tab.matches(':focus-visible')) tab.scrollIntoView({ inline: 'nearest', block: 'nearest' });
}

// Reveal the current section once when the panel opens. Re-running on overflow
// changes would pull focus and touch scrolling back to the previous selection.
watch(
  tabsRef,
  (strip, _, onCleanup) => {
    if (!strip) return;
    strip.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
    updateTabOverflow();

    const observer = new ResizeObserver(updateTabOverflow);
    observer.observe(strip);
    for (const tab of strip.children) observer.observe(tab);
    onCleanup(() => observer.disconnect());
  },
  { flush: 'post' }
);

useModalIsolation(helpDialogRef, showHelp, {
  initialFocus: () => closeButtonRef.value,
  onEscape: () => {
    showHelp.value = false;
  },
});

const tabs = [
  { id: 'start', label: 'Start', icon: 'sunrise' },
  { id: 'practice', label: 'Practice', icon: 'wind' },
  { id: 'config', label: 'Settings', icon: 'sliders-horizontal' },
  { id: 'lab', label: 'Pulse Variability', icon: 'activity' },
  { id: 'techniques', label: 'Techniques', icon: 'waves' },
  { id: 'data', label: 'Data', icon: 'library' },
  { id: 'tips', label: 'Tips', icon: 'leaf' },
];

const inhale = (seconds: number) => ({ text: `${seconds}s inhale`, tone: 'text-sage' });
const hold = (seconds: number) => ({ text: `${seconds}s hold`, tone: 'text-clay' });
const exhale = (seconds: number) => ({ text: `${seconds}s exhale`, tone: 'text-sand' });
const techniques = [
  {
    name: 'Box Breathing (4-4-4-4)',
    summary: 'Equal four-second phases for steady pacing',
    steps: [inhale(4), hold(4), exhale(4), hold(4)],
    note: 'Useful for focus, grounding, and stress relief.',
  },
  {
    name: '4-7-8 Relaxation',
    summary: 'Extended exhale pattern for winding down',
    steps: [inhale(4), hold(7), exhale(8)],
    note: 'Useful before sleep or during an evening reset.',
  },
  {
    name: 'Coherent Breathing (5-5)',
    summary: 'Even five-second breaths with no holds',
    steps: [inhale(5), exhale(5)],
    note: 'Useful for daily practice and calm, steady pacing.',
  },
  {
    name: 'Cyclic Hyperventilation Method',
    summary: 'Fast-paced breathing followed by recovery holds',
    steps: [inhale(2), exhale(2)],
    repeat: '× 30 breaths',
    note: 'Followed by an extended exhale hold and a timed recovery inhale hold. Always practice seated or lying down, never in water or while driving.',
  },
];

const phases = [
  { name: 'Inhale', text: 'Breathe in slowly through your nose.', dot: 'bg-(--color-inhale)' },
  { name: 'Inhale hold', text: 'Hold comfortably with lungs full.', dot: 'bg-(--color-inhale-hold)' },
  { name: 'Exhale', text: 'Breathe out slowly and evenly.', dot: 'bg-(--color-exhale)' },
  { name: 'Exhale hold', text: 'Pause comfortably with lungs empty.', dot: 'bg-(--color-exhale-hold)' },
];

// Expose for parent component to open help
function openBackup() {
  activeSection.value = 'data';
  showHelp.value = true;
}
defineExpose({ showHelp, openBackup });
</script>

<style scoped>
@reference "../style.css";

.help-trigger {
  @apply flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-lg px-[12px] py-[4px] text-muted hover:text-primary hover:bg-surface-raised transition-colors;
}

.help-modal {
  @apply w-full min-w-0 max-w-2xl md:max-w-3xl flex flex-col overflow-hidden rounded-3xl border border-line-subtle shadow-2xl;
  /* One height for every topic, so the tabs stay put. */
  @apply h-full max-h-full sm:h-[46rem];
}

.help-trigger-icon {
  width: 1.2em;
  height: 1.2em;
}

.help-tab-strip {
  @apply relative flex shrink-0 items-center border-b border-line-subtle bg-surface-inset;
}

.help-tab-strip-overflow::after {
  content: '';
  @apply pointer-events-none absolute inset-y-0 right-0 w-10 max-sm:right-[48px] max-sm:w-[48px];
  background: linear-gradient(to right, transparent, var(--surface-inset) 92%);
}

.help-tabs {
  @apply flex min-w-0 flex-1 flex-nowrap gap-1 overflow-x-auto p-2 sm:px-3;
  /* Clear of the fade that hints at more topics. */
  scroll-padding-inline: 0.5rem 3.25rem;
}

.help-scroll-right {
  @apply relative z-10 mr-[4px] grid shrink-0 place-items-center rounded-lg border border-line-strong bg-surface-raised text-sage hover:border-sage/60 hover:text-primary sm:hidden;
}

@media (prefers-reduced-motion: no-preference) {
  .help-tabs {
    scroll-behavior: smooth;
  }
}

.help-tab {
  @apply flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 lg:px-3 py-2 text-sm font-medium text-muted hover:text-primary hover:bg-surface-raised transition-colors;
  outline-offset: -2px;
}

.help-tab .flow-icon,
.help-scroll-right .flow-icon {
  width: 1.05rem;
  height: 1.05rem;
}

.help-tab-active {
  @apply bg-sage text-surface-page hover:bg-sage/90 hover:text-surface-page;
}

.help-content {
  @apply min-h-0 flex-1 overflow-y-auto p-4 sm:p-6;
}

.help-section {
  @apply space-y-4;
}

.help-list {
  @apply list-disc space-y-2 pl-5 text-sm text-secondary;
}

.help-list li::marker {
  color: var(--text-muted);
}

ol.help-list {
  list-style-type: decimal;
}

ol.help-list li::marker {
  color: var(--accent-sage);
  font-weight: 600;
}

.help-pattern {
  @apply flex flex-wrap items-center gap-1 text-sm font-medium;
}

.help-tip {
  @apply flex gap-3 p-4 bg-sage/8 border border-sage/20 rounded-xl text-sm text-secondary;
}

.help-tip.warning {
  @apply bg-clay/10 border-clay/25;
}

.help-footer {
  @apply p-3 border-t border-line-subtle text-center shrink-0;
}

@media (max-height: 31rem) {
  .help-footer {
    display: none;
  }
}
</style>

<style>
/* Global transition styles for Teleported modal */
.help-fade-enter-active,
.help-fade-leave-active {
  transition: opacity 0.3s ease;
}

.help-fade-enter-active .help-modal,
.help-fade-leave-active .help-modal {
  transition:
    transform 0.3s ease,
    opacity 0.3s ease;
}

.help-fade-enter-from,
.help-fade-leave-to {
  opacity: 0 !important;
}

.help-fade-enter-from .help-modal,
.help-fade-leave-to .help-modal {
  transform: scale(0.95) translateY(10px) !important;
  opacity: 0 !important;
}
</style>
