<template>
  <HeaderDialog v-model:open="open" name="Help" icon="circle-help">
    <div class="help-topics" role="group" aria-label="Help topics">
      <button
        v-for="{ id, label } in topics"
        :key="id"
        type="button"
        class="choice-chip"
        :aria-pressed="topic === id"
        @click="topic = id"
      >
        {{ label }}
      </button>
    </div>

    <!-- A new container per topic starts at the top. -->
    <div :key="topic" class="help-content">
      <template v-if="topic === 'start'">
        <h3 class="section-title">Getting started</h3>

        <div class="help-card">
          <h4 class="help-card-title">Your first practice</h4>
          <ol class="help-list">
            <li>Open <strong>Practice</strong> and tap <strong>Start practice</strong>.</li>
            <li>Get comfortable and breathe gently at your own pace.</li>
            <li>Follow the circle as it opens and closes, or tap the mountain to follow the sun in Horizon view.</li>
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
              <strong>Pulse Variability:</strong> Take an optional pulse reading, or estimate a comfortable breathing
              rate.
            </li>
            <li>
              <strong>Settings:</strong> Back up your Journal, set reminders, or change your goal. Tap the gear at the
              top.
            </li>
          </ul>
        </div>
      </template>

      <template v-else-if="topic === 'practice'">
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
              <strong>Adjust rhythm</strong> changes the timing. Drag the peak to keep the same breath length, or set
              each phase separately.
            </li>
            <li>
              <strong>Try one breath</strong>, under Sound &amp; voice, previews the cues without saving a session.
            </li>
            <li>The mountain switches to Horizon view, and the timer beside it hides the countdown.</li>
            <li>
              <strong>Pause</strong> holds the timer and sounds. <strong>Resume</strong> picks up where you left off.
            </li>
            <li>
              <strong>Beat</strong> and <strong>Voice</strong>, beside the pause button, turn each cue on or off for
              that session.
            </li>
            <li><strong>Stop</strong> pauses while you decide to save the session, keep practicing, or discard it.</li>
            <li>
              <strong>Release hold</strong> ends an extended hold. On a computer, you can also press Space or Enter.
            </li>
          </ul>
        </div>

        <div class="help-card">
          <h4 class="help-card-title">The guide</h4>
          <p class="text-sm text-secondary">
            The circle opens as you inhale and closes as you exhale, with the seconds left in each phase. On iPhone and
            Android, a session pauses by itself if you switch apps.
          </p>
        </div>
      </template>

      <template v-else-if="topic === 'rhythm'">
        <h3 class="section-title">Practice settings</h3>

        <div class="help-card">
          <h4 class="help-card-title">Your rhythm</h4>
          <ul class="help-list">
            <li><strong>Inhale</strong> and <strong>Exhale</strong> each last from 1 to 60 seconds.</li>
            <li>
              <strong>Inhale hold</strong> and <strong>Exhale hold</strong> are optional pauses of up to 60 seconds.
            </li>
            <li><strong>Breaths per set</strong> is how many breaths make one set.</li>
          </ul>
        </div>

        <div class="help-card">
          <h4 class="help-card-title">Extended hold</h4>
          <p class="mb-3 text-sm text-secondary">
            A longer hold after the last breath of each set. Add a second one with its own type and length if you like.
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
            A set is your breaths plus any extended holds. Choose a <strong>Number of sets</strong>, or 0 to decide
            after each one. <strong>Rest between sets</strong> starts the next set for you, and 0 waits until you’re
            ready.
          </p>
        </div>
      </template>

      <template v-else-if="topic === 'routines'">
        <h3 class="section-title">Routines</h3>

        <div class="help-card">
          <h4 class="help-card-title">Save a routine</h4>
          <ol class="help-list">
            <li>Tap <strong>Adjust rhythm</strong> in Practice, or <strong>New routine</strong> in Routines.</li>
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
      </template>

      <template v-else-if="topic === 'journal'">
        <h3 class="section-title">Journal</h3>

        <div class="help-card">
          <h4 class="help-card-title">Your Journal</h4>
          <p class="text-sm text-secondary">
            Sessions save to this device by themselves. Tap one in <strong>Journal</strong> to see its rhythm, holds,
            check-ins, and notes, to practice it again, or to delete it.
          </p>
        </div>

        <div class="help-card">
          <h4 class="help-card-title">Keep it safe</h4>
          <p class="text-sm text-secondary">
            Your Journal is only on this device, so it goes when you delete the app. Open <strong>Settings</strong> to
            export a backup, and to restore it on a new phone.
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
            <li><strong>Breath holds:</strong> How your inhale and exhale holds change over the same period.</li>
          </ul>
        </div>
      </template>

      <template v-else-if="topic === 'pulse'">
        <h3 class="section-title">Pulse Variability</h3>

        <div class="help-card">
          <h4 class="help-card-title">What the camera measures</h4>
          <p class="text-sm text-secondary">
            The camera estimates pulse timing from fingertip color changes and reports pulse-rate variability (PRV). PRV
            is related to, but not interchangeable with, ECG-derived HRV; this is not an ECG or a medical measurement.
            Compare trends only when posture, time of day, sensor placement, and protocol are similar.
          </p>
        </div>

        <div class="help-card">
          <h4 class="help-card-title">Sensor choices</h4>
          <ul class="help-list">
            <li><strong>Camera:</strong> Cover the rear lens lightly with one fingertip and stay still.</li>
            <li>
              <strong>Chest:</strong> Rest the phone flat on your chest and stay still so movement does not mask pulse
              timing.
            </li>
            <li>
              <strong>Both:</strong> Keep the phone steady on your chest with a fingertip over the rear lens so both
              signals stay clean.
            </li>
          </ul>
        </div>

        <div class="help-card">
          <h4 class="help-card-title">Trends and saved results</h4>
          <p class="text-sm text-secondary">
            Tap or drag along a trend to read any point. Under <strong>Recent results</strong>, open a reading to see
            its full analysis, edit its notes, or delete it.
          </p>
        </div>

        <div class="help-card">
          <h4 class="help-card-title">Why length matters</h4>
          <p class="text-sm text-secondary">
            Short recordings support basic time-domain metrics once enough clean beats are detected. Frequency-domain
            metrics require the full five minutes and stay hidden when a recording is too short or noisy. Missing
            metrics are left blank instead of estimated.
          </p>
        </div>

        <div class="help-tip warning">
          <FlowIcon name="alert" class="text-sand" />
          <p>
            Use Pulse Variability results for wellness training and personal trends, not diagnosis. Stop the measurement
            if you feel unwell and discuss health concerns with a qualified clinician.
          </p>
        </div>
      </template>

      <template v-else-if="topic === 'techniques'">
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
            Use the built-in starter routine with a purpose-designed inspiratory resistance trainer. Begin with light
            resistance and controlled technique. Endurance work adds comfortable breaths or sets; strengthening uses
            higher resistance only after technique is consistent.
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
      </template>

      <template v-else-if="topic === 'tips'">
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
              Consult a healthcare provider before starting breathwork if you have a respiratory or cardiovascular
              condition, or if you are pregnant. Never practice breath holds in water or while driving, and stop
              immediately if you feel unwell.
            </p>
          </div>
        </div>
      </template>
    </div>
  </HeaderDialog>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import FlowIcon from './FlowIcon.vue';
import HeaderDialog from './HeaderDialog.vue';

const open = defineModel<boolean>('open', { default: false });
const topic = ref('start');

const topics = [
  { id: 'start', label: 'Start' },
  { id: 'practice', label: 'Practice' },
  { id: 'rhythm', label: 'Rhythm' },
  { id: 'routines', label: 'Routines' },
  { id: 'journal', label: 'Journal' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'techniques', label: 'Techniques' },
  { id: 'tips', label: 'Tips' },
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
</script>

<style scoped>
@reference "../style.css";

.help-topics {
  @apply flex shrink-0 flex-wrap gap-1.5 border-b border-line-subtle bg-surface-card px-3 pb-3 sm:px-6 sm:pb-4;
}

.help-topics .choice-chip {
  padding-inline: 0.85rem;
}

/* The same height for every topic, so the topics above it stay put. */
.help-content {
  @apply min-h-0 shrink grow basis-[100rem] space-y-4 overflow-y-auto overscroll-contain p-4 sm:basis-[36rem] sm:p-6;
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
</style>
