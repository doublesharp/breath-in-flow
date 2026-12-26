<template>
  <div>
    <!-- Fullscreen Session Modal -->
    <Teleport to="body">
      <!-- Stop Session Confirmation Modal -->
      <div
        v-if="showStopConfirmation"
        ref="stopConfirmationRef"
        data-testid="stop-confirmation"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="stop-session-title"
        aria-describedby="stop-session-description"
        class="flow-overlay z-[60]"
        @click.self="dismissStopConfirmation"
      >
        <div class="flow-confirm flow-paper animate-scale-in">
          <FlowIcon name="pause" class="confirm-icon text-sage" />
          <h3 id="stop-session-title">End this practice?</h3>
          <p id="stop-session-description" class="text-secondary">
            It’s paused. Save what you’ve done so far to your Journal, or discard it.
          </p>
          <div class="flow-actions stop-actions">
            <button @click="saveIncompleteSession" class="btn-primary">Save and finish</button>
            <button
              ref="cancelStopButtonRef"
              data-testid="cancel-stop"
              @click="dismissStopConfirmation"
              class="btn-secondary"
            >
              Keep practicing
            </button>
            <button @click="exitWithoutSavingSession" class="btn-ghost discard-action">Discard practice</button>
          </div>
        </div>
      </div>

      <div
        v-if="showNotification"
        ref="notificationRef"
        role="alert"
        class="flow-overlay z-[70]"
        @click.self="showNotification = false"
      >
        <div class="flow-confirm flow-paper animate-scale-in">
          <FlowIcon
            name="alert"
            :class="['confirm-icon', notificationTone === 'error' ? 'text-danger' : 'text-clay']"
          />
          <h3>{{ notificationMessage }}</h3>
          <div class="flow-actions"><button @click="showNotification = false" class="btn-primary">OK</button></div>
        </div>
      </div>

      <div class="toast-region" role="status">
        <span v-if="confirmation && !showConfigModal" class="toast"> <FlowIcon name="check" />{{ confirmation }} </span>
      </div>

      <!-- Overwrite Confirmation Modal -->
      <div
        v-if="showOverwriteConfirmation"
        ref="overwriteConfirmationRef"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="overwrite-preset-title"
        class="flow-overlay z-[70]"
        @click.self="showOverwriteConfirmation = false"
      >
        <div class="flow-confirm flow-paper animate-scale-in">
          <FlowIcon name="repeat-2" class="confirm-icon text-sage" />
          <h3 id="overwrite-preset-title" class="text-xl font-bold text-primary mb-2">Overwrite Preset?</h3>
          <p class="text-secondary mb-6">
            A preset named "{{ configName }}" already exists. Do you want to overwrite it?
          </p>
          <div class="flow-actions">
            <button @click="showOverwriteConfirmation = false" class="btn-secondary">Cancel</button>
            <button @click="confirmOverwrite" class="btn-primary">Overwrite</button>
          </div>
        </div>
      </div>

      <div
        v-if="isSessionVisible"
        ref="sessionDialogRef"
        data-testid="session-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-dialog-title"
        tabindex="-1"
        class="guided-session fixed inset-0 z-50 overflow-y-auto safe-area-top safe-area-bottom safe-area-x"
        :class="{
          'with-horizon': showHorizon,
          [`scene-${landscape}`]: showHorizon,
          'with-focus': focusMode,
          'is-summary': !inBreath,
        }"
      >
        <div class="session-frame">
          <header class="session-bar">
            <button v-if="!isComplete" data-testid="session-header-exit" title="Stop practice" @click="confirmExit">
              Stop
            </button>
            <h1 id="session-dialog-title" aria-label="Guided breathing session">{{ config.name }}</h1>
            <div v-if="inBreath" class="view-controls">
              <button
                v-if="ambience !== 'off'"
                :aria-pressed="!muted"
                aria-label="Soundscape"
                title="Soundscape"
                @click="muted = !muted"
              >
                <FlowIcon :name="muted ? 'volume-x' : 'waves'" />
              </button>
              <button
                :aria-pressed="horizon"
                aria-label="Horizon view"
                title="Horizon view"
                @click="horizon = !horizon"
              >
                <FlowIcon name="mountain" />
              </button>
              <button
                :aria-pressed="focusMode"
                aria-label="Hide countdown"
                title="Hide countdown"
                @click="focusMode = !focusMode"
              >
                <FlowIcon :name="focusMode ? 'shrink' : 'expand'" />
              </button>
            </div>
          </header>

          <BreathingVisualizer
            :phase="timer.phase.value"
            :paused-phase="timer.pausedPhase.value"
            :current-time="timer.currentTime.value"
            :total-time="timer.totalPhaseTime.value"
            :scale="timer.breathingScale.value"
            :is-running="timer.isRunning.value"
            :config="config"
            :horizon="showHorizon"
            :focus-mode="focusMode && inBreath"
          />

          <div class="session-actions">
            <p v-if="inBreath && !focusMode && !config.extendedHoldEnabled" class="next-cue">{{ nextCue }}</p>
            <div v-if="!isComplete" class="session-info">
              <span class="sr-only">{{ formatSessionPattern(config) }} × {{ config.repetitions }} reps</span>
              <div v-if="inBreath" class="session-counts">
                <span>Breath {{ timer.currentRepetition.value }} of {{ config.repetitions }}</span>
                <span v-if="config.targetSets !== 1">
                  Set {{ timer.currentSet.value }}{{ config.targetSets ? ` of ${config.targetSets}` : '' }}
                </span>
                <span v-if="remaining && !focusMode">{{ remaining }} left</span>
              </div>
              <p v-else data-testid="completed-set-count">
                {{ completedSets }}{{ config.targetSets ? ` of ${config.targetSets}` : '' }}
                {{ (config.targetSets || completedSets) === 1 ? 'set' : 'sets' }} complete
              </p>
              <div
                v-if="inBreath"
                class="breath-meter"
                aria-hidden="true"
                :style="{ '--reps': config.repetitions > 24 ? 1 : config.repetitions }"
              >
                <div :style="{ width: (100 * timer.currentRepetition.value) / config.repetitions + '%' }"></div>
              </div>
            </div>

            <div
              v-if="timer.phase.value === 'EXTENDED_INHALE_HOLD' || timer.phase.value === 'EXTENDED_EXHALE_HOLD'"
              class="release-controls"
            >
              <p>
                {{ isToleranceExtendedHold ? 'Hold as long as it’s comfortable' : 'Hold until the countdown ends' }}
              </p>
              <button
                @click="endExtendedHold"
                class="btn-warning btn-action"
                :aria-keyshortcuts="isToleranceExtendedHold ? 'Space Enter' : undefined"
              >
                <FlowIcon name="wind" />Release hold
              </button>
              <p v-if="isToleranceExtendedHold" class="key-hint" aria-hidden="true">or press Space</p>
            </div>

            <div v-if="isBetweenSets" class="set-break">
              <p v-if="timer.phase.value === 'SET_REST'">Set {{ timer.currentSet.value + 1 }} starts by itself.</p>
              <button @click="startNextSet" class="btn-success btn-action">
                <FlowIcon name="play" />Start set {{ timer.currentSet.value + 1 }}
              </button>
              <button @click="finishSession" class="btn-secondary btn-action">Finish practice</button>
            </div>

            <div v-if="completionSaveFailed" class="set-break">
              <p>Your practice has ended but could not be saved. Try again, or leave without saving it.</p>
              <button @click="finishSession" class="btn-primary btn-action">Try saving again</button>
              <button @click="exitWithoutSavingSession" class="btn-secondary btn-action">Leave without saving</button>
            </div>

            <div v-if="isComplete && !completionSaveFailed" class="session-summary">
              <h2 class="sr-only">Practice complete</h2>
              <template v-if="currentSession">
                <dl>
                  <div v-for="{ label, value } in sessionTotals(currentSession.sets, config)" :key="label">
                    <dt>{{ label }}</dt>
                    <dd>{{ value }}</dd>
                  </div>
                </dl>
                <p>Saved to your Journal</p>
                <!-- A note written in the check-in is enough; the Journal can add more later. -->
                <div v-if="!currentSession.checkIn?.comment" class="session-notes">
                  <label for="session-notes" class="form-label">Notes</label>
                  <textarea
                    id="session-notes"
                    v-model="sessionNotes"
                    rows="2"
                    :maxlength="MAX_SESSION_NOTES_LENGTH"
                    class="form-input resize-none w-full"
                    placeholder="Anything to remember?"
                    :aria-describedby="notesError ? 'session-notes-error' : undefined"
                  ></textarea>
                  <p v-if="notesError" id="session-notes-error" role="alert">{{ notesError }}</p>
                </div>
              </template>
              <button data-testid="back-to-practice" @click="resetExercise" class="btn-primary btn-action">Done</button>
            </div>

            <div v-if="timer.isRunning.value" class="transport" role="group" aria-label="Session audio">
              <button
                v-for="control in sessionAudioControls"
                :key="control.label"
                type="button"
                class="sound-key"
                :aria-label="control.label"
                :aria-pressed="control.enabled"
                @click="control.toggle"
              >
                <FlowIcon :name="control.icon" />
                {{ control.short }} <span class="sr-only">{{ control.enabled ? 'On' : 'Off' }}</span>
              </button>
              <button
                v-if="inBreath"
                class="play-key"
                aria-keyshortcuts="Space"
                @click="timer.isPaused.value ? resumeSession() : pauseSession()"
              >
                <FlowIcon :name="timer.isPaused.value ? 'play' : 'pause'" />
                <span class="sr-only">{{ timer.isPaused.value ? 'Resume' : 'Pause' }}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Configuration Modal -->
      <div
        v-if="showConfigModal"
        ref="configDialogRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="configure-practice-title"
        class="flow-overlay z-[60] settings-overlay"
        @click.self="showConfigModal = false"
      >
        <div
          class="card-solid flow-paper practice-settings grid max-h-full w-full max-w-4xl grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden !p-0 animate-scale-in sm:max-h-[90dvh]"
        >
          <!-- Modal Header -->
          <div
            data-testid="configure-practice-header"
            class="flex items-center justify-between gap-3 border-b border-line-subtle bg-surface-card px-4 py-2 sm:px-6 sm:py-3"
          >
            <div class="flex items-center gap-3">
              <div class="settings-icon w-10 h-10 shrink-0 rounded-xl flex items-center justify-center">
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  class="w-5 h-5"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                  />
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                  />
                </svg>
              </div>
              <div>
                <h2 id="configure-practice-title" class="text-xl font-bold text-primary">Configure Practice</h2>
                <p class="text-sm text-muted">Customize your breathing pattern</p>
              </div>
            </div>
            <button
              data-testid="close-practice-settings"
              @click="showConfigModal = false"
              aria-label="Close practice settings"
              class="min-h-11 min-w-11 shrink-0 p-2 rounded-lg hover:bg-surface-raised text-muted hover:text-primary transition-colors"
            >
              <svg
                xmlns="http://www.w3.org/2000/svg"
                class="w-6 h-6"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <!-- Configuration Content -->
          <div
            data-testid="configure-practice-body"
            class="min-h-0 overflow-y-auto overscroll-contain scroll-pb-24 px-4 pb-2 pt-4 sm:px-6 sm:pt-6"
          >
            <div class="settings-grid">
              <div class="timing-panel">
                <h3 class="flow-title">Your rhythm</h3>
                <RhythmCurve
                  :config="config"
                  @balance="
                    (inhale, exhale) => {
                      config.inhaleTime = inhale;
                      config.exhaleTime = exhale;
                    }
                  "
                />
                <div class="timing-steps">
                  <div v-for="field in timingFields" :key="field.id">
                    <label :for="field.id" class="form-label">{{ field.label }}</label>
                    <div class="step-control">
                      <button
                        type="button"
                        :aria-label="'Decrease ' + field.label"
                        :disabled="config[field.key] <= field.min"
                        @click="stepTime(field, -1)"
                      >
                        <FlowIcon name="minus" />
                      </button>
                      <input
                        :id="field.id"
                        v-model.number="config[field.key]"
                        type="number"
                        :min="field.min"
                        :max="field.max"
                        :step="field.key === 'repetitions' ? 1 : 'any'"
                        class="form-input"
                      />
                      <button
                        type="button"
                        :aria-label="'Increase ' + field.label"
                        :disabled="config[field.key] >= field.max"
                        @click="stepTime(field, 1)"
                      >
                        <FlowIcon name="plus" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div ref="audioPanel" class="audio-panel">
                <h3>Sound &amp; voice</h3>
                <div class="space-y-4">
                  <div class="flex items-center gap-3">
                    <button
                      type="button"
                      aria-label="Metronome"
                      :aria-pressed="config.soundEnabled"
                      @click="config.soundEnabled = !config.soundEnabled"
                      :class="['toggle', config.soundEnabled ? 'toggle-enabled' : 'toggle-disabled']"
                    >
                      <span
                        :class="['toggle-knob', config.soundEnabled ? 'toggle-knob-enabled' : 'toggle-knob-disabled']"
                      />
                    </button>
                    <span class="text-secondary">Metronome</span>
                  </div>

                  <div class="w-full">
                    <SoundThemeSelector :sound-enabled="config.soundEnabled" :previewing="previewing" />
                  </div>
                </div>

                <div class="mt-4 space-y-3">
                  <div class="flex items-center gap-3">
                    <button
                      type="button"
                      aria-label="Voice guidance (TTS)"
                      :aria-pressed="config.ttsEnabled"
                      @click="toggleVoiceGuidance"
                      :class="['toggle', config.ttsEnabled ? 'toggle-enabled' : 'toggle-disabled']"
                    >
                      <span
                        :class="['toggle-knob', config.ttsEnabled ? 'toggle-knob-enabled' : 'toggle-knob-disabled']"
                      />
                    </button>
                    <span class="text-secondary">Voice guidance (TTS)</span>
                    <span v-if="!isTtsAvailable" class="text-xs text-muted">(not available)</span>
                  </div>

                  <div v-if="config.ttsEnabled" class="grid grid-cols-1 gap-3">
                    <div>
                      <label for="guidance-voice" class="form-label">Voice</label>
                      <div class="relative">
                        <select
                          id="guidance-voice"
                          v-model="config.ttsVoice"
                          class="form-select"
                          :disabled="previewing || !isTtsAvailable || loadingVoices"
                        >
                          <option v-if="loadingVoices" value="">Loading voices...</option>
                          <option v-else v-for="voice in sortedVoices" :key="voice.voiceURI" :value="voice.voiceURI">
                            {{ formatVoiceLabel(voice) }}
                          </option>
                        </select>
                        <div v-if="loadingVoices" class="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none">
                          <svg
                            class="animate-spin h-4 w-4 text-muted"
                            xmlns="http://www.w3.org/2000/svg"
                            fill="none"
                            viewBox="0 0 24 24"
                          >
                            <circle
                              class="opacity-25"
                              cx="12"
                              cy="12"
                              r="10"
                              stroke="currentColor"
                              stroke-width="4"
                            ></circle>
                            <path
                              class="opacity-75"
                              fill="currentColor"
                              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                            ></path>
                          </svg>
                        </div>
                      </div>
                      <button
                        type="button"
                        class="btn-secondary mt-2"
                        :disabled="previewing || !isTtsAvailable || loadingVoices"
                        @click="ttsService.speak('Full Breath In')"
                      >
                        Preview voice
                      </button>
                      <p v-if="!isTtsAvailable && !loadingVoices" class="text-xs text-muted mt-2">
                        Voice list unavailable on this platform.
                      </p>
                    </div>
                  </div>
                </div>
                <div class="mt-4 space-y-2">
                  <label for="soundscape" class="form-label">Soundscape</label>
                  <select id="soundscape" class="form-select" v-model="ambience">
                    <option value="off">Off</option>
                    <option value="rain">Soft rain</option>
                    <option value="ocean">Ocean swell</option>
                    <option value="tones">Warm tones</option>
                  </select>
                  <label v-if="ambience !== 'off'" class="flex flex-wrap items-center justify-between gap-2 text-sm">
                    Volume · {{ volume }}%
                    <input
                      type="range"
                      aria-label="Soundscape volume"
                      v-model.number="volume"
                      min="0"
                      max="100"
                      class="min-w-0 flex-1"
                      :style="{ '--filled': `${volume}%` }"
                    />
                  </label>
                </div>
                <button
                  type="button"
                  class="preview-button"
                  :disabled="!canUseConfig"
                  @click="previewing = !previewing"
                >
                  <template v-if="previewing">
                    <BreathPreview :config="config" @phase="announcePhase" @finish="previewing = false" />
                    <span>Stop preview</span>
                  </template>
                  <template v-else><FlowIcon name="play" />Try one breath</template>
                </button>
              </div>
            </div>
            <div class="guide-settings">
              <label
                >Breathing guide
                <select v-model="guide" class="form-select mt-1" aria-label="Breathing guide">
                  <option value="silk">Silk</option>
                  <option value="dawn">Horizon · Sunrise</option>
                  <option value="moon">Moonlit lake</option>
                  <option value="coast">Coastal sunrise</option>
                  <option value="forest">Forest mist</option>
                </select>
              </label>
              <label><input type="checkbox" v-model="focusMode" /> Hide countdown</label>
              <label><input type="checkbox" v-model="prepare" /> Start with a 3-second countdown</label>
            </div>
            <div class="advanced-settings">
              <!-- Extended Hold & Sets -->
              <div class="space-y-5">
                <h3 class="font-semibold text-primary flex items-center gap-2">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    class="w-5 h-5 text-sand"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M13 10V3L4 14h7v7l9-11h-7z"
                    />
                  </svg>
                  Extended Hold
                </h3>

                <div class="flex items-center gap-3">
                  <button
                    type="button"
                    aria-label="Enable Extended Hold"
                    :aria-pressed="config.extendedHoldEnabled"
                    @click="config.extendedHoldEnabled = !config.extendedHoldEnabled"
                    :class="['toggle', config.extendedHoldEnabled ? 'toggle-enabled' : 'toggle-disabled']"
                  >
                    <span
                      :class="[
                        'toggle-knob',
                        config.extendedHoldEnabled ? 'toggle-knob-enabled' : 'toggle-knob-disabled',
                      ]"
                    />
                  </button>
                  <span class="text-secondary">Enable Extended Hold</span>
                </div>

                <template v-if="config.extendedHoldEnabled">
                  <div class="grid grid-cols-2 gap-4">
                    <div>
                      <label for="extended-hold-type" class="form-label">Hold Type</label>
                      <select id="extended-hold-type" v-model="config.extendedHoldType" class="form-select">
                        <option value="INHALE">Inhale Hold</option>
                        <option value="EXHALE">Exhale Hold</option>
                      </select>
                    </div>
                    <div>
                      <label for="extended-hold-mode" class="form-label">Mode</label>
                      <select id="extended-hold-mode" v-model="config.extendedHoldMode" class="form-select">
                        <option value="TOLERANCE">Tolerance</option>
                        <option value="TIMED">Timed</option>
                      </select>
                    </div>
                  </div>

                  <div v-if="config.extendedHoldMode === 'TIMED'">
                    <label for="extended-hold-duration" class="form-label">Hold Duration (sec)</label>
                    <input
                      id="extended-hold-duration"
                      v-model.number="config.extendedHoldDuration"
                      type="number"
                      min="1"
                      max="300"
                      class="form-input"
                    />
                  </div>

                  <!-- Second Extended Hold -->
                  <div class="pt-4 border-t border-line-subtle">
                    <div class="flex items-center gap-3 mb-3">
                      <button
                        type="button"
                        aria-label="Second Extended Hold"
                        :aria-pressed="config.secondExtendedHoldEnabled"
                        @click="config.secondExtendedHoldEnabled = !config.secondExtendedHoldEnabled"
                        :class="['toggle', config.secondExtendedHoldEnabled ? 'toggle-enabled' : 'toggle-disabled']"
                      >
                        <span
                          :class="[
                            'toggle-knob',
                            config.secondExtendedHoldEnabled ? 'toggle-knob-enabled' : 'toggle-knob-disabled',
                          ]"
                        />
                      </button>
                      <span class="text-secondary">Second Extended Hold</span>
                    </div>

                    <template v-if="config.secondExtendedHoldEnabled">
                      <div class="grid grid-cols-2 gap-4">
                        <div>
                          <label for="second-hold-type" class="form-label">Second Hold Type</label>
                          <select id="second-hold-type" v-model="config.secondExtendedHoldType" class="form-select">
                            <option value="INHALE">Inhale Hold</option>
                            <option value="EXHALE">Exhale Hold</option>
                          </select>
                        </div>
                        <div>
                          <label for="second-hold-mode" class="form-label">Second Hold Mode</label>
                          <select id="second-hold-mode" v-model="config.secondExtendedHoldMode" class="form-select">
                            <option value="TIMED">Timed</option>
                            <option value="TOLERANCE">Tolerance</option>
                          </select>
                        </div>
                      </div>
                      <div v-if="config.secondExtendedHoldMode === 'TIMED'" class="mt-4">
                        <label for="second-hold-duration" class="form-label">Second Hold Duration (sec)</label>
                        <input
                          id="second-hold-duration"
                          v-model.number="config.secondExtendedHoldDuration"
                          type="number"
                          min="1"
                          max="300"
                          class="form-input"
                        />
                      </div>
                    </template>
                  </div>
                </template>

                <div class="pt-4 border-t border-line-subtle">
                  <h3 class="font-semibold text-primary flex items-center gap-2 mb-4">
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      class="w-5 h-5 text-sage"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                    >
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
                      />
                    </svg>
                    Sets
                  </h3>
                  <div class="space-y-4">
                    <label for="target-sets" class="form-label">Target Sets (0 = unlimited)</label>
                    <input
                      id="target-sets"
                      v-model.number="config.targetSets"
                      type="number"
                      min="0"
                      max="20"
                      class="form-input"
                    />
                    <div>
                      <label class="form-label" for="rest-between-sets">Rest between sets (sec)</label>
                      <input
                        id="rest-between-sets"
                        v-model.number="config.restBetweenSetsSeconds"
                        name="restBetweenSetsSeconds"
                        type="number"
                        min="0"
                        max="600"
                        class="form-input"
                      />
                      <p class="mt-1 text-xs text-muted">0 waits for you to start the next set.</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div class="mt-6">
              <label
                class="selectable-row flex min-h-12 items-center gap-3 rounded-xl border border-line-subtle bg-surface-inset px-3 py-2 hover:border-sage/45"
              >
                <input
                  type="checkbox"
                  data-testid="show-session-checkins"
                  class="selectable-row-input"
                  aria-describedby="practice-checkin-description"
                  :checked="!skipEveryTime"
                  @change="setSkipEveryTime(!($event.target as HTMLInputElement).checked)"
                />
                <span
                  aria-hidden="true"
                  :class="[
                    'toggle pointer-events-none shrink-0',
                    !skipEveryTime ? 'toggle-enabled' : 'toggle-disabled',
                  ]"
                >
                  <span :class="['toggle-knob', !skipEveryTime ? 'toggle-knob-enabled' : 'toggle-knob-disabled']" />
                </span>
                <span class="font-semibold text-primary">Show session check-ins</span>
              </label>
              <p id="practice-checkin-description" class="mt-2 text-sm text-muted">
                Ask how you feel before and after each practice.
              </p>
              <p v-if="checkInPreferenceError" role="alert" class="mt-2 text-sm text-danger">
                {{ checkInPreferenceError }}
              </p>
            </div>

            <div v-if="canUseConfig" class="configuration-summary">
              <PatternSummary :config="config" compact />
            </div>
          </div>

          <div class="sticky bottom-0 border-t border-line-subtle bg-surface-card px-4 py-2 sm:px-6 sm:py-3">
            <div v-if="configSaveError" data-testid="config-save-error" role="alert" class="mb-4 text-sm text-sand">
              {{ configSaveError }}
              <button
                data-testid="retry-config-save"
                class="btn-secondary mt-2"
                @click="persistCurrentConfig"
                :disabled="!canUseConfig"
              >
                Retry saving settings
              </button>
            </div>
            <div
              v-if="configValidationError"
              data-testid="config-validation-error"
              role="status"
              class="mb-4 rounded-xl border border-clay/30 bg-clay/10 px-4 py-3 text-sm text-sand"
            >
              {{ configValidationError }}
            </div>

            <!-- Save Preset Section -->
            <div class="flex flex-wrap items-end gap-2">
              <div class="w-full sm:min-w-40 sm:flex-1">
                <div class="mb-1 flex justify-between gap-3 text-xs font-medium">
                  <label for="preset-name-input" class="text-muted">Preset name</label>
                  <span role="status" class="text-sage">{{ confirmation }}</span>
                </div>
                <input
                  id="preset-name-input"
                  v-model="configName"
                  aria-label="Preset name"
                  type="text"
                  :maxlength="MAX_PRESET_NAME_LENGTH"
                  class="form-input"
                />
              </div>
              <button
                @click="saveConfig"
                class="btn-secondary flex-1 px-2 sm:flex-none sm:px-4"
                :disabled="!canUseConfig"
              >
                <span class="flex items-center gap-2 justify-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    class="hidden size-5 shrink-0 sm:block"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4"
                    />
                  </svg>
                  Save Preset
                </span>
              </button>
              <button
                @click="applyConfigAndClose"
                class="btn-primary flex-[1.3] px-2 sm:flex-none sm:px-4"
                :disabled="!canUseConfig"
              >
                <span class="flex items-center gap-2 justify-center">
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    class="hidden size-5 shrink-0 sm:block"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="2"
                      d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"
                    />
                  </svg>
                  Use these settings
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <section v-if="!isRunning" data-testid="practice-panel" class="practice-landing" aria-labelledby="practice-title">
      <div class="lake-cover">
        <button class="audio-shortcut" aria-label="Sound and voice settings" @click="openAudio">
          <FlowIcon name="audio-lines" />
        </button>
      </div>
      <div class="practice-choice" data-testid="recommended-actions">
        <p class="flow-kicker">{{ usingRecommendation ? 'Recommended for you' : 'Your practice' }}</p>
        <h2 id="practice-title">
          <button aria-label="Choose a routine" @click="emit('switch-tab', 'configs')">
            {{ config.name }} <FlowIcon name="chevron-down" />
          </button>
        </h2>
        <PatternSummary v-if="canUseConfig" :config="config" />
        <p v-else data-testid="quick-config-validation-error" class="text-danger" role="alert">
          {{ configValidationError }}
        </p>
        <div v-if="lengths.length > 1" class="duration-strip" role="group" aria-label="Practice duration">
          <button
            v-for="length in lengths"
            :key="length.count"
            :aria-pressed="config.repetitions === length.count"
            @click="config.repetitions = length.count"
          >
            {{ length.label }}
          </button>
        </div>
        <button
          :data-testid="usingRecommendation ? 'start-recommended' : 'start-practice'"
          @click="startExercise"
          class="btn-success practice-start"
          :disabled="!canUseConfig"
        >
          <FlowIcon name="play" /> Start Practice
        </button>
        <div class="practice-extras">
          <button
            @click="showConfigModal = true"
            class="btn-ghost"
            title="Configure practice"
            aria-label="Configure practice"
          >
            <FlowIcon name="sliders-horizontal" />Adjust rhythm
          </button>
          <button
            v-if="lastSession"
            data-testid="repeat-last"
            class="btn-ghost"
            aria-label="Repeat last session"
            @click="requestSessionStart(lastSession.configSnapshot)"
          >
            <FlowIcon name="repeat-2" />Repeat last
          </button>
        </div>
        <aside v-if="backupDue" class="release-notice">
          <button class="btn-secondary" @click="emit('openBackup')">Back up journal</button>
          <button class="btn-ghost" @click="setReminder(true)">Next week</button>
        </aside>
        <aside v-if="showNotice" class="release-notice">
          <a :href="downloadsUrl" target="_blank" rel="noopener noreferrer">Version {{ latest }} is available</a>
          <button type="button" class="btn-ghost" aria-label="Dismiss update" @click="dismiss">Dismiss</button>
        </aside>
        <section v-if="pinnedRoutines.length" class="pinned-routines" aria-label="Pinned routines">
          <button
            v-for="{ id, routine } in pinnedRoutines"
            :key="id"
            :aria-label="'Start ' + routine.name"
            @click="requestSessionStart(routine)"
          >
            <FlowIcon name="star" />{{ routine.name }}
          </button>
        </section>
        <RecommendedActions
          v-if="goal"
          :goal="goal"
          :last-session="lastSession"
          :inline="usingRecommendation"
          in-practice
          @start="startRecommendedSession"
          @adjust="handleRecommendedAdjust"
          @repeat="requestSessionStart"
          @open-lab="handleOpenLab"
        />
        <div v-if="showLabCta && !labCtaDismissed && goal !== 'EXPLORE_PULSE_VARIABILITY'" class="pulse-invite">
          <button @click="handleOpenLab">Explore Pulse Variability <FlowIcon name="arrow-up-right" /></button>
          <button aria-label="Dismiss" @click="dismissLabCta">×</button>
        </div>
      </div>
    </section>
    <p v-else class="muted-copy text-center py-6">Session in progress...</p>

    <Teleport to="body">
      <!-- Optional pre-session comfort check-in -->
      <StartCountdown v-if="preparing" @finish="finishCountdown" />
      <FeelingCheckIn
        :open="showBeforeCheckIn"
        stage="before"
        :error-message="beforeCheckInError || checkInPreferenceError"
        :skip-every-time="skipEveryTime"
        @update:skip-every-time="setSkipEveryTime"
        @submit="submitBeforeCheckIn"
        @skip="continueSessionStart()"
        @cancel="cancelSessionStart"
      />

      <!-- Optional post-session comfort check-in -->
      <FeelingCheckIn
        :open="showAfterCheckIn"
        stage="after"
        :error-message="afterCheckInError || checkInPreferenceError"
        :skip-every-time="skipEveryTime"
        @update:skip-every-time="setSkipEveryTime"
        @submit="saveAfterCheckIn"
        @skip="skipAfterCheckIn"
        @cancel="skipAfterCheckIn"
      />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, watch, nextTick, inject, onMounted, onUnmounted, computed } from 'vue';
import BreathingVisualizer from './BreathingVisualizer.vue';
import RhythmCurve from './RhythmCurve.vue';
import StartCountdown from './StartCountdown.vue';
import BreathPreview from './BreathPreview.vue';
import FlowIcon from './FlowIcon.vue';
import { formatSessionPattern, practiceLengths, remainingPracticeTime, sessionTotals } from '@/utils/practiceSummary';
import { resolveRecommendation } from '@/services/recommendationService';
import { guidedPresets, presetConfig } from '@/data/guidedPresets';
import PatternSummary from './PatternSummary.vue';
import SoundThemeSelector from './SoundThemeSelector.vue';
import RecommendedActions from './RecommendedActions.vue';
import FeelingCheckIn from './FeelingCheckIn.vue';
import {
  LAB_CTA_DISMISSED_STORAGE_KEY,
  LAST_CONFIG_STORAGE_KEY,
  SKIP_CHECK_INS_STORAGE_KEY,
} from '@/constants/storageKeys';
import { useBreathingTimer, useStorage } from '../composables';
import { useReleaseUpdates, downloadsUrl } from '../composables/useReleaseUpdates';
import { usePreferences } from '../composables/usePreferences';
import { useModalIsolation } from '../composables/useModalIsolation';
import { useSurfaceTone } from '../composables/useSurfaceTone';
import { useBackupReminder } from '@/composables/useBackupReminder';
import { useAppLifecycle } from '../composables/useAppLifecycle';
import { useHrvStorage } from '../composables/useHrvStorage';
import {
  DEFAULT_BREATHING_CONFIG,
  MAX_PRESET_NAME_LENGTH,
  MAX_SESSION_NOTES_LENGTH,
  BreathingConfigSchema,
  CreateBreathingConfigSchema,
  type BreathingConfig,
  type FeelingScore,
  type Session,
  type SessionCheckIn,
  type SessionSet,
  type BreathingPhase,
  type TimerState,
  type UserGoal,
  type UserPreferences,
} from '@breath-in-flow/shared';
import { setScreenAwake } from '../services/screenWake';
import { soundService } from '../services/soundService';
import { ttsService } from '../services/ttsService';

function readPreference(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch (error) {
    console.warn('Unable to read practice preferences:', error);
    return null;
  }
}

const storage = useStorage();
const { backupDue, setReminder } = useBackupReminder();
const { showNotice, latest, check, dismiss } = useReleaseUpdates();
onMounted(() => {
  void check(true);
});
const { preferences, pinnedIds, updatePractice } = usePreferences();
const pinnedRoutines = computed(() => {
  if (!pinnedIds.value.size) return [];
  const saved = new Map(storage.getAllConfigs().map((item) => [item.id, item]));
  return [...pinnedIds.value].flatMap((id) => {
    const own = saved.get(id);
    if (own) return [{ id, routine: own }];
    // Built-in routines follow the current Beat and Voice choices; saved presets keep their own.
    const builtIn = guidedPresets.find((item) => item.id === id);
    return builtIn ? [{ id, routine: withCurrentAudio(builtIn.config) }] : [];
  });
});
const initialPracticeResetVersion = storage.practiceResetVersion.value;
// Provide safe defaults for injected values to avoid test warnings when not provided
const selectedConfig = inject<{ value: BreathingConfig | null } | null>('selectedConfig', null);
// Provide a safe no-op default so tests that don't provide this injection won't warn
const clearSelectedConfig = inject('clearSelectedConfig', () => {}) as () => void;

// UI state
const showConfigModal = ref(false);
const showStopConfirmation = ref(false);
let resumeAfterStopConfirmation = false;
const showNotification = ref(false);
const notificationMessage = ref('');
type NotificationTone = 'error' | 'warning';
const notificationTone = ref<NotificationTone>('error');

function notify(message: string, tone: NotificationTone) {
  notificationMessage.value = message;
  notificationTone.value = tone;
  showNotification.value = true;
}

// A short confirmation that closes by itself and never takes focus.
const confirmation = ref('');
let confirmationTimeout: ReturnType<typeof setTimeout> | undefined;

function confirmSaved(message: string) {
  clearTimeout(confirmationTimeout);
  confirmation.value = message;
  confirmationTimeout = setTimeout(() => {
    confirmation.value = '';
  }, 4000);
}
const showOverwriteConfirmation = ref(false);
const loadingVoices = ref(false);
const sessionDialogRef = ref<HTMLElement | null>(null);
const cancelStopButtonRef = ref<HTMLButtonElement | null>(null);
const configDialogRef = ref<HTMLElement | null>(null);
const stopConfirmationRef = ref<HTMLElement | null>(null);
const overwriteConfirmationRef = ref<HTMLElement | null>(null);
const notificationRef = ref<HTMLElement | null>(null);

useModalIsolation(configDialogRef, showConfigModal, {
  onEscape: () => {
    showConfigModal.value = false;
  },
});
useModalIsolation(stopConfirmationRef, showStopConfirmation, {
  initialFocus: () => cancelStopButtonRef.value,
  onEscape: dismissStopConfirmation,
});
useModalIsolation(overwriteConfirmationRef, showOverwriteConfirmation, {
  onEscape: () => {
    showOverwriteConfirmation.value = false;
  },
});
useModalIsolation(notificationRef, showNotification, {
  onEscape: () => {
    showNotification.value = false;
  },
});

// Lab CTA state
const showLabCta = ref(false);
const labCtaDismissed = ref(readPreference(LAB_CTA_DISMISSED_STORAGE_KEY) === 'true');

const props = defineProps<{
  shortcut?: 'three' | 'favorite';
  goal?: UserGoal;
  openSettings?: boolean;
  editingPresetId?: string;
}>();
const editingPresetId = ref(props.editingPresetId);
watch(showConfigModal, (open) => {
  if (!open) editingPresetId.value = undefined;
});

const emit = defineEmits<{
  'switch-tab': [tab: string];
  settingsOpened: [];
  shortcutHandled: [];
  openBackup: [];
}>();

onMounted(() => {
  if (props.openSettings) {
    showConfigModal.value = true;
    emit('settingsOpened');
  }
});

// The newest completed session, used to offer a one-tap repeat. Storage keeps
// sessions newest-first, so the first COMPLETED entry is the most recent one.
const lastSession = computed<Session | null>(
  () => storage.sessions.value.find((session) => session.status === 'COMPLETED') ?? null
);

function dismissLabCta() {
  showLabCta.value = false;
  labCtaDismissed.value = true;
  try {
    localStorage.setItem(LAB_CTA_DISMISSED_STORAGE_KEY, 'true');
  } catch (error) {
    console.warn('Unable to save the dismissed Lab suggestion:', error);
  }
}

// Configuration - start with defaults, will be overwritten by saved config
const config = reactive<BreathingConfig>({
  ...DEFAULT_BREATHING_CONFIG,
  name: 'Quick Practice',
});
const configName = ref('');

// Restore persisted defaults before applying an explicit preset selection.
const savedConfig = readPreference(LAST_CONFIG_STORAGE_KEY);
if (savedConfig) {
  try {
    const parsed = JSON.parse(savedConfig, (key, value) =>
      (key === 'createdAt' || key === 'updatedAt') && typeof value === 'string' ? new Date(value) : value
    );
    // Validate config with Zod schema before applying
    const validatedConfig = BreathingConfigSchema.parse({ ...DEFAULT_BREATHING_CONFIG, ...parsed });
    Object.assign(config, validatedConfig);
    configName.value = validatedConfig.name || '';
  } catch (error) {
    // Invalid saved config, use defaults and log error
    console.warn('Invalid saved config in localStorage, using defaults:', error);
  }
}

// Built-in routines have no id or dates. Remove the previous preset's, or sessions
// started from the new settings would be linked to that preset.
function replaceConfig(next: BreathingConfig) {
  for (const key of ['id', 'createdAt', 'updatedAt'] as const) {
    if (!(key in next)) delete config[key];
  }
  Object.assign(config, next);
}

const configFieldLabels: Record<string, string> = {
  inhaleTime: 'Inhale time',
  inhaleHoldTime: 'Inhale hold time',
  exhaleTime: 'Exhale time',
  exhaleHoldTime: 'Exhale hold time',
  repetitions: 'Repetitions',
  extendedHoldDuration: 'Extended hold duration',
  secondExtendedHoldDuration: 'Second extended hold duration',
  targetSets: 'Target sets',
  restBetweenSetsSeconds: 'Rest between sets',
};

// The sound theme has its own saved preference, shared with the Lab and other tabs.
// Reading it here keeps a theme change from rewriting the rest of these settings.
function parseCurrentConfig() {
  return BreathingConfigSchema.safeParse({
    ...DEFAULT_BREATHING_CONFIG,
    ...config,
    soundTheme: storage.soundTheme.value,
  });
}

const configValidationError = computed(() => {
  const result = parseCurrentConfig();
  if (result.success) return '';

  const issue = result.error.issues[0];
  const label = configFieldLabels[String(issue.path[0])] ?? 'Practice settings';
  return `${label}: ${describeConfigIssue(issue)}`;
});

type ConfigIssue = NonNullable<ReturnType<typeof parseCurrentConfig>['error']>['issues'][number];

function describeConfigIssue(issue: ConfigIssue): string {
  if (issue.code === 'invalid_type') {
    return issue.expected === 'int' ? 'Enter a whole number' : 'Enter a number';
  }
  if (issue.code === 'too_small') return `Use at least ${issue.minimum}`;
  if (issue.code === 'too_big') return `Use ${issue.maximum} or less`;
  // The schema's only custom rules reject a timed hold without a duration.
  return issue.code === 'custom' ? 'A timed hold needs at least 1 second' : issue.message;
}

const canUseConfig = computed(() => configValidationError.value === '');

function getValidatedConfig(): BreathingConfig | null {
  const result = parseCurrentConfig();
  return result.success ? result.data : null;
}

const lengths = computed(() => (canUseConfig.value ? practiceLengths(config) : []));
const suggested = computed(() => {
  const choice = props.goal && resolveRecommendation(props.goal);
  return choice?.kind === 'practice' ? guidedPresets.find((p) => p.id === choice.presetId) : undefined;
});
const usingRecommendation = computed(() => {
  const preset = suggested.value?.config;
  return (
    !config.id &&
    preset?.name === config.name &&
    preset.inhaleTime === config.inhaleTime &&
    preset.exhaleTime === config.exhaleTime &&
    preset.inhaleHoldTime === config.inhaleHoldTime &&
    preset.exhaleHoldTime === config.exhaleHoldTime &&
    preset.extendedHoldEnabled === config.extendedHoldEnabled &&
    preset.targetSets === config.targetSets
  );
});
// Onboarding may finish after mount. An explicit choice or saved setup always wins.
if (!savedConfig && !selectedConfig?.value && !props.openSettings) {
  watch(
    suggested,
    (preset) => {
      if (!preset || config.name !== 'Quick Practice') return;
      replaceConfig({
        ...presetConfig(preset),
        soundEnabled: config.soundEnabled,
        ttsEnabled: config.ttsEnabled,
        ttsVoice: config.ttsVoice,
      });
      configName.value = config.name;
    },
    { immediate: true }
  );
}

const timingFields = [
  { id: 'practice-inhale', key: 'inhaleTime', label: 'Inhale (sec)', min: 1, max: 60 },
  { id: 'practice-inhale-hold', key: 'inhaleHoldTime', label: 'Inhale Hold (sec)', min: 0, max: 60 },
  { id: 'practice-exhale', key: 'exhaleTime', label: 'Exhale (sec)', min: 1, max: 60 },
  { id: 'practice-exhale-hold', key: 'exhaleHoldTime', label: 'Exhale Hold (sec)', min: 0, max: 60 },
  { id: 'practice-repetitions', key: 'repetitions', label: 'Repetitions per Set', min: 1, max: 100 },
] as const;
function stepTime(field: (typeof timingFields)[number], delta: number) {
  const value = config[field.key];
  config[field.key] = Number.isFinite(value)
    ? Math.min(field.max, Math.max(field.min, Number((value + delta).toFixed(6))))
    : field.min;
}

const previewing = ref(false);
watch([config, storage.soundTheme, showConfigModal], () => {
  previewing.value = false;
});

const audioPanel = ref<HTMLElement | null>(null);
async function openAudio() {
  showConfigModal.value = true;
  await nextTick();
  audioPanel.value?.scrollIntoView?.({ block: 'start' });
  audioPanel.value?.querySelector('button')?.focus({ preventScroll: true });
}
const ttsVoices = ref<SpeechSynthesisVoice[]>([]);
const isTtsAvailable = computed(() => ttsVoices.value.length > 0 || ttsService.hasNativeSupport());
const userLang = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'en';
const userLangBase = userLang.split('-')[0];
const sortedVoices = computed(() => {
  const voices = [...ttsVoices.value];
  const score = (voice: SpeechSynthesisVoice) => {
    const lang = voice.lang?.toLowerCase() ?? '';
    const base = lang.split('-')[0];
    const exactMatch = lang === userLang ? 0 : 1;
    const baseMatch = base === userLangBase ? 0 : 1;
    const isEnglish = base === 'en' ? 0 : 1;
    const isDefault = voice.default ? 0 : 1;
    return [exactMatch, baseMatch, isEnglish, isDefault, voice.name?.toLowerCase() ?? '', lang];
  };

  return voices.sort((a, b) => {
    const kokoroFirst = Number(b.voiceURI.startsWith('kokoro:')) - Number(a.voiceURI.startsWith('kokoro:'));
    if (kokoroFirst) return kokoroFirst;
    const sa = score(a);
    const sb = score(b);
    for (let i = 0; i < sa.length; i += 1) {
      if (sa[i] < sb[i]) return -1;
      if (sa[i] > sb[i]) return 1;
    }
    return 0;
  });
});

// Session state
const currentSession = ref<Session | null>(null);
const sessionMetronomeEnabled = ref(config.soundEnabled);
const sessionVoiceEnabled = ref(config.ttsEnabled);
const voiceGuidanceEnabled = computed(() => (currentSession.value ? sessionVoiceEnabled.value : config.ttsEnabled));
const sessionAudioControls = computed(() => [
  {
    label: 'Metronome',
    icon: 'audio-lines',
    short: 'Beat',
    enabled: sessionMetronomeEnabled.value,
    toggle: toggleSessionMetronome,
  },
  {
    label: 'Voice guidance',
    icon: 'speech',
    short: 'Voice',
    enabled: sessionVoiceEnabled.value,
    toggle: toggleSessionVoice,
  },
]);
const currentSetData = ref<SessionSet | null>(null);
const pendingCompletedSets = new Map<number, SessionSet>();
const completedSets = computed(() => currentSession.value?.completedSets ?? 0);

// Notes save themselves shortly after typing stops, and at once when leaving.
const sessionNotes = ref('');
const notesError = ref('');
let saveNotesTimeout: ReturnType<typeof setTimeout> | undefined;
watch(sessionNotes, () => {
  clearTimeout(saveNotesTimeout);
  saveNotesTimeout = setTimeout(persistSessionNotes, 600);
});

const skipEveryTime = ref(false);
const checkInPreferenceError = ref('');
try {
  skipEveryTime.value = localStorage.getItem(SKIP_CHECK_INS_STORAGE_KEY) === 'true';
} catch {
  // Keep optional prompts available when preferences cannot be read.
}

function setSkipEveryTime(value: boolean) {
  try {
    localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, String(value));
    skipEveryTime.value = value;
    checkInPreferenceError.value = '';
  } catch {
    checkInPreferenceError.value = 'Your preference could not be saved. Please try again.';
  }
}

// Optional check-in state. The pre-session prompt holds the pending config until
// the user continues or skips; the post-session prompt keeps the completed
// session id so its response can be saved after completion is already persisted.
const showBeforeCheckIn = ref(false);
const pendingStartConfig = ref<BreathingConfig | null>(null);
const beforeCheckInError = ref('');
const showAfterCheckIn = ref(false);
const completedSessionId = ref<string | null>(null);
const completionSaveFailed = ref(false);
const afterCheckInError = ref('');

// Register browser lifecycle and refresh voice availability on mount
onMounted(async () => {
  window.addEventListener('keydown', handleKeydown);

  refreshVoices();

  // Check if Lab CTA should be shown
  if (!labCtaDismissed.value) {
    try {
      const hrvStorageInstance = useHrvStorage();
      const hasData = await hrvStorageInstance.hasAnyMeasurements();
      showLabCta.value = !hasData;
    } catch {
      // IndexedDB may not be available
    }
  }
});

// Save config to localStorage whenever it changes (debounced to avoid excessive writes)
let saveConfigTimeout: ReturnType<typeof setTimeout> | null = null;
const configSaveError = ref('');

function persistCurrentConfig() {
  if (saveConfigTimeout !== null) clearTimeout(saveConfigTimeout);
  saveConfigTimeout = null;
  if (storage.practiceResetVersion.value !== initialPracticeResetVersion) return;
  const validConfig = getValidatedConfig();
  if (!validConfig) return;
  try {
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(validConfig));
    configSaveError.value = '';
  } catch {
    configSaveError.value = 'Your settings could not be saved. Free some device storage and try again.';
  }
}

watch(
  config,
  () => {
    if (saveConfigTimeout !== null) {
      clearTimeout(saveConfigTimeout);
    }
    saveConfigTimeout = setTimeout(persistCurrentConfig, 300);
  },
  { deep: true }
);

// Track TTS watchers for cleanup
const ttsWatchStopHandles: (() => void)[] = [];

ttsWatchStopHandles.push(
  watch(
    voiceGuidanceEnabled,
    (enabled) => {
      ttsService.setEnabled(enabled);
    },
    { immediate: true, flush: 'sync' }
  )
);

ttsWatchStopHandles.push(
  watch(
    () => config.ttsVoice,
    (voiceUri) => {
      ttsService.setVoiceByUri(voiceUri);
    },
    { immediate: true, flush: 'sync' }
  )
);

// Timer
const timer = useBreathingTimer(config, {
  onPhaseChange: (phase, state) => {
    if (
      phase === 'INHALE' &&
      state.currentRepetition === 1 &&
      currentSession.value &&
      currentSetData.value?.setNumber !== state.currentSet
    ) {
      currentSetData.value = {
        setNumber: state.currentSet,
        completedRepetitions: 0,
        extendedHolds: [],
        startedAt: new Date(),
      };
    }
    announcePhase(phase, state);
  },
  onRepetitionComplete: (rep, _state) => {
    if (currentSetData.value) {
      currentSetData.value.completedRepetitions = rep;
    }
  },
  onSetComplete: (_set, _state) => {
    if (currentSession.value && currentSetData.value) {
      currentSetData.value.completedAt = new Date();
      pendingCompletedSets.set(currentSetData.value.setNumber, {
        ...currentSetData.value,
        extendedHolds: [...currentSetData.value.extendedHolds],
      });
      try {
        persistCompletedSets(currentSession.value.id!);
      } catch (error) {
        notify(
          error instanceof Error ? error.message : 'This set could not be saved. Finish the session to retry.',
          'error'
        );
      }
    }
  },
  onExtendedHoldStart: (_type, _state) => {
    // Extended hold started
  },
  onExtendedHoldEnd: (duration, type, _state) => {
    if (currentSession.value && currentSetData.value) {
      const isFirst = timer.isFirstExtendedHold.value;
      const mode = isFirst ? config.extendedHoldMode : config.secondExtendedHoldMode;
      const targetDuration =
        mode === 'TIMED' ? (isFirst ? config.extendedHoldDuration : config.secondExtendedHoldDuration) : undefined;

      currentSetData.value.extendedHolds.push({
        type,
        mode,
        targetDuration,
        actualDuration: duration,
        completedAt: new Date(),
      });
    }
  },
  onSessionComplete: (_state) => {
    if (currentSession.value) {
      finalizeCompletedSession(currentSession.value.id!);
    }
  },
});

const isBetweenSets = computed(() => timer.phase.value === 'SET_REST' || timer.phase.value === 'SET_COMPLETE');
const isComplete = computed(() => timer.phase.value === 'SESSION_COMPLETE');
const inBreath = computed(() => !isBetweenSets.value && !isComplete.value);

// Keep the guide usable for this session even if persistence is unavailable.
const horizon = ref(preferences.value?.horizon ?? false);
const focusMode = ref(preferences.value?.hideCountdown ?? false);
const landscape = ref<NonNullable<UserPreferences['landscape']>>(preferences.value?.landscape ?? 'dawn');
const guide = computed({
  get: () => (horizon.value ? landscape.value : 'silk'),
  set: (value: 'silk' | typeof landscape.value) => {
    if (value !== 'silk') landscape.value = value;
    horizon.value = value !== 'silk';
  },
});
const prepare = ref(preferences.value?.prepare ?? false);
const ambience = ref<NonNullable<UserPreferences['soundscape']>>(preferences.value?.soundscape ?? 'off');
const volume = ref(preferences.value?.ambienceVolume ?? 35);
watch(
  [horizon, focusMode, landscape, prepare, ambience, volume],
  ([horizon, hideCountdown, landscape, prepare, soundscape, ambienceVolume]) => {
    updatePractice({ horizon, hideCountdown, landscape, prepare, soundscape, ambienceVolume });
  }
);
const muted = ref(false);
watch(
  () => timer.isRunning.value,
  (running) => {
    if (!running) muted.value = false;
  }
);
let music: ReturnType<typeof soundService.startAmbience>;
watch(
  () =>
    previewing.value ||
    (timer.isRunning.value && !muted.value && !timer.isPaused.value && !showStopConfirmation.value && !isComplete.value)
      ? ambience.value
      : 'off',
  (kind, _, onCleanup) => {
    if (kind === 'off') return;
    music = soundService.startAmbience(kind, volume.value);
    onCleanup(() => {
      music?.stop();
      music = undefined;
    });
  }
);
watch(volume, (value) => music?.setVolume(value));
const showHorizon = computed(() => horizon.value && inBreath.value);
const nextCue = computed(() => {
  if (!inBreath.value || timer.isPaused.value || config.extendedHoldEnabled) return '';
  const phase = timer.phase.value;
  if (phase === 'INHALE' && config.inhaleHoldTime) return 'Next · Hold for ' + config.inhaleHoldTime + 's';
  if (phase === 'INHALE' || phase === 'INHALE_HOLD') return 'Next · Exhale for ' + config.exhaleTime + 's';
  if (phase === 'EXHALE' && config.exhaleHoldTime) return 'Next · Hold for ' + config.exhaleHoldTime + 's';
  return timer.currentRepetition.value < config.repetitions ? 'Next · Inhale for ' + config.inhaleTime + 's' : '';
});
const remaining = computed(() =>
  remainingPracticeTime(
    config,
    timer.pausedPhase.value ?? timer.phase.value,
    timer.currentRepetition.value,
    timer.currentTime.value
  )
);

const isToleranceExtendedHold = computed(() => {
  const phase = timer.phase.value;
  if (phase !== 'EXTENDED_INHALE_HOLD' && phase !== 'EXTENDED_EXHALE_HOLD') return false;

  const mode = timer.isFirstExtendedHold.value ? config.extendedHoldMode : config.secondExtendedHoldMode;
  return mode === 'TOLERANCE';
});

watch(
  () => ({ running: timer.isRunning.value, paused: timer.isPaused.value }),
  ({ running, paused }) => {
    void setScreenAwake(running && !paused);
    if (!running || paused) ttsService.stop();
  },
  { immediate: true }
);

useAppLifecycle({
  nativeOnly: true,
  onInactive: () => {
    previewing.value = false;
    resumeAfterStopConfirmation = false;
    persistSessionNotes();
    if (timer.isRunning.value && !timer.isPaused.value) {
      pauseSession();
    }
  },
  onActive: () => {},
});

// Cleanup watchers and services on unmount
onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown);
  clearTimeout(confirmationTimeout);
  persistSessionNotes();
  document.body.style.overflow = bodyOverflowBeforeSession;
  void setScreenAwake(false);
  // Stop all TTS watchers
  ttsWatchStopHandles.forEach((stop) => stop());
  soundService.setEnabled(false);
  // Reset TTS service
  ttsService.setEnabled(false);
  // Persist the final valid edit even when navigation beats the debounce.
  if (saveConfigTimeout !== null) persistCurrentConfig();
});

watch(storage.soundTheme, (theme) => soundService.setTheme(theme), { immediate: true, flush: 'sync' });

// Watch for config changes from parent (when loading presets)
watch(
  () => selectedConfig?.value,
  (newConfig: BreathingConfig | null | undefined) => {
    if (newConfig) {
      replaceConfig({
        ...DEFAULT_BREATHING_CONFIG,
        ...newConfig,
        ttsVoice: newConfig.ttsVoice ?? config.ttsVoice,
      });
      configName.value = newConfig.name;
      try {
        if (newConfig.soundTheme) storage.setSoundTheme(newConfig.soundTheme);
      } catch {
        notify('The preset’s sound theme could not be saved. Please try again.', 'error');
      }
      // Clear the selected config so it doesn't persist if user navigates away and back
      clearSelectedConfig?.();
    }
  },
  { immediate: true }
);

// Check if practice is running
const isRunning = ref(false);
watch(
  () => timer.isRunning.value,
  (running: boolean) => {
    isRunning.value = running;
  },
  { immediate: true }
);

const isSessionVisible = computed(() => isRunning.value || isComplete.value);
useSurfaceTone(() => {
  if (!isSessionVisible.value) return undefined;
  return showHorizon.value && landscape.value !== 'moon' ? 'light' : 'dark';
});
useModalIsolation(sessionDialogRef, isSessionVisible, {
  initialFocus: () => sessionDialogRef.value,
  onEscape: handleSessionEscape,
  onBack: handleSystemBack,
});

let bodyOverflowBeforeSession = '';
watch(
  isSessionVisible,
  (visible) => {
    if (visible) {
      bodyOverflowBeforeSession = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = bodyOverflowBeforeSession;
    }
  },
  { immediate: true }
);

// Escape must not drop the notes field on the completion screen.
function handleSessionEscape() {
  if (!isComplete.value) confirmExit();
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (showBeforeCheckIn.value || showAfterCheckIn.value) return;
    if (
      showOverwriteConfirmation.value ||
      showNotification.value ||
      showConfigModal.value ||
      showStopConfirmation.value
    ) {
      handleSystemBack();
    } else if (isSessionVisible.value) {
      handleSessionEscape();
    }
    return;
  }

  // Space or Enter releases a hold that has no countdown. Otherwise Space pauses and resumes.
  if (event.defaultPrevented || event.repeat || (event.key !== ' ' && event.key !== 'Enter')) return;
  const releasesHold = isToleranceExtendedHold.value;
  if (!isRunning.value || !(releasesHold || (event.key === ' ' && inBreath.value))) return;
  if (
    showStopConfirmation.value ||
    showOverwriteConfirmation.value ||
    showConfigModal.value ||
    showNotification.value ||
    showBeforeCheckIn.value ||
    showAfterCheckIn.value
  )
    return;

  const target = event.target instanceof Element ? event.target : document.activeElement;
  if (target?.closest('input, textarea, select, button, a[href], [role="button"], [contenteditable="true"]')) return;

  event.preventDefault();
  if (releasesHold) endExtendedHold();
  else if (timer.isPaused.value) resumeSession();
  else pauseSession();
}

function handleSystemBack(): boolean {
  if (preparing.value) {
    finishCountdown(false);
    return true;
  }
  if (showStopConfirmation.value) {
    dismissStopConfirmation();
    return true;
  }
  if (showOverwriteConfirmation.value) {
    showOverwriteConfirmation.value = false;
    return true;
  }
  if (showNotification.value) {
    showNotification.value = false;
    return true;
  }
  if (showConfigModal.value) {
    showConfigModal.value = false;
    return true;
  }
  if (showAfterCheckIn.value) {
    skipAfterCheckIn();
    return true;
  }
  if (showBeforeCheckIn.value) {
    cancelSessionStart();
    return true;
  }
  if (isComplete.value) {
    resetExercise();
    return true;
  }
  if (isSessionVisible.value) {
    confirmExit();
    return true;
  }
  return false;
}

function startValidatedExercise(candidate: BreathingConfig, before?: FeelingScore): boolean {
  if (candidate.name !== config.name) configName.value = candidate.name;
  replaceConfig(candidate);

  // Create the session first; a rejected start leaves no session, so a submitted
  // pre-session score is never persisted as an orphan check-in.
  let session: Session | undefined;
  try {
    session = storage.createSession(candidate, before === undefined ? undefined : { before });
  } catch (error) {
    beforeCheckInError.value =
      error instanceof Error
        ? error.message
        : 'This session could not be saved. Please free some storage and try again.';
    return false;
  }
  if (!session?.id) {
    beforeCheckInError.value = 'This session could not be saved. Please try again.';
    return false;
  }
  sessionMetronomeEnabled.value = candidate.soundEnabled;
  sessionVoiceEnabled.value = candidate.ttsEnabled;
  currentSession.value = session;
  completionSaveFailed.value = false;
  pendingCompletedSets.clear();

  sessionNotes.value = '';

  // Create first set
  currentSetData.value = {
    setNumber: 1,
    completedRepetitions: 0,
    extendedHolds: [],
    startedAt: new Date(),
  };

  timer.start();
  return true;
}

// Single seam for beginning a session. A start request opens the optional
// pre-session check-in; the session itself begins only once the check-in is
// continued or skipped. Callers (start, repeat, Start Practice) stay the same.
function requestSessionStart(candidate: BreathingConfig) {
  pendingStartConfig.value = BreathingConfigSchema.parse({
    ...candidate,
    soundTheme: storage.soundTheme.value,
    ttsVoice: candidate.ttsVoice ?? config.ttsVoice,
  });
  beforeCheckInError.value = '';
  if (skipEveryTime.value) {
    continueSessionStart();
    return;
  }
  showBeforeCheckIn.value = true;
}

const preparing = ref(false);
let countdownScore: FeelingScore | undefined;
function continueSessionStart(before?: FeelingScore) {
  // Audio must be unlocked in the tap itself; a countdown outlasts the browser's permission.
  if (pendingStartConfig.value?.soundEnabled || ambience.value !== 'off') soundService.unlock();
  if (prepare.value && pendingStartConfig.value) {
    countdownScore = before;
    showBeforeCheckIn.value = false;
    preparing.value = true;
    return;
  }
  beginPractice(before);
}

function finishCountdown(start: boolean) {
  if (!preparing.value) return;
  preparing.value = false;
  if (start) beginPractice(countdownScore);
  else cancelSessionStart();
  countdownScore = undefined;
}

function beginPractice(before?: FeelingScore) {
  const candidate = pendingStartConfig.value;
  if (!candidate) return;
  if (!startValidatedExercise(candidate, before)) {
    // A skipped check-in must not hide a failed start or its retry controls.
    showBeforeCheckIn.value = true;
    return;
  }
  showBeforeCheckIn.value = false;
  pendingStartConfig.value = null;
  beforeCheckInError.value = '';
}

function cancelSessionStart() {
  showBeforeCheckIn.value = false;
  pendingStartConfig.value = null;
}

function submitBeforeCheckIn(payload: { score: FeelingScore }) {
  continueSessionStart(payload.score);
}

function refreshCurrentSession(id: string) {
  const saved = storage.getSession(id);
  if (saved && saved.id === currentSession.value?.id) currentSession.value = saved;
}

function persistSetProgress(id: string, set: SessionSet) {
  const session = storage.getSession(id);
  const snapshot = { ...set, extendedHolds: [...set.extendedHolds] };
  try {
    if (session?.sets.some((saved) => saved.setNumber === set.setNumber)) {
      // A failed cancellation may already have saved this set's partial progress.
      const sets = session.sets.map((saved) => (saved.setNumber === set.setNumber ? snapshot : saved));
      storage.updateSession(id, {
        sets,
        completedSets: sets.filter((saved) => saved.completedAt).length,
      });
    } else {
      storage.addSetToSession(id, snapshot);
    }
  } finally {
    // Writes and rollbacks can both replace the repository's session object.
    refreshCurrentSession(id);
  }
}

function persistCompletedSets(id: string) {
  for (const [setNumber, set] of pendingCompletedSets) {
    persistSetProgress(id, set);
    pendingCompletedSets.delete(setNumber);
  }
}

// Completion is persisted before the post-session prompt appears, and the
// completed session id is retained so a submitted response can be saved without
// completing the session a second time.
function finalizeCompletedSession(id: string): boolean {
  try {
    persistCompletedSets(id);
    storage.completeSession(id);
  } catch (error) {
    completionSaveFailed.value = true;
    notify(
      error instanceof Error ? error.message : 'The completed session could not be saved. Please try again.',
      'error'
    );
    return false;
  } finally {
    refreshCurrentSession(id);
  }
  completionSaveFailed.value = false;
  if (skipEveryTime.value) return true;
  completedSessionId.value = id;
  afterCheckInError.value = '';
  showAfterCheckIn.value = true;
  return true;
}

function saveAfterCheckIn(payload: { score: FeelingScore; comment?: string }) {
  const id = completedSessionId.value;
  if (!id) return;
  const updates: Partial<SessionCheckIn> = { after: payload.score };
  if (payload.comment) updates.comment = payload.comment;
  try {
    const saved = storage.setSessionCheckIn(id, updates);
    if (!saved) throw new Error('Your check-in could not be saved. Please try again.');
  } catch (error) {
    afterCheckInError.value =
      error instanceof Error ? error.message : 'Your check-in could not be saved. Please try again.';
    return;
  }
  refreshCurrentSession(id);
  showAfterCheckIn.value = false;
  completedSessionId.value = null;
  afterCheckInError.value = '';
}

function skipAfterCheckIn() {
  showAfterCheckIn.value = false;
  completedSessionId.value = null;
  afterCheckInError.value = '';
}

function startExercise() {
  const validatedConfig = getValidatedConfig();
  if (!validatedConfig) return;
  requestSessionStart(validatedConfig);
}

function consumeShortcut() {
  const action = props.shortcut;
  if (!action) return;
  emit('shortcutHandled');
  if (showConfigModal.value || isSessionVisible.value || pendingStartConfig.value || preparing.value) return;
  const pinned = action === 'favorite' && pinnedRoutines.value[0]?.routine;
  if (pinned) return requestSessionStart(pinned);
  const even = guidedPresets.find((item) => item.id === 'coherent-breathing');
  if (even) startRecommendedSession({ ...presetConfig(even), repetitions: 18 });
}
onMounted(consumeShortcut);
watch(() => props.shortcut, consumeShortcut, { flush: 'post' });

function withCurrentAudio(routine: BreathingConfig): BreathingConfig {
  return { ...routine, soundEnabled: config.soundEnabled, ttsEnabled: config.ttsEnabled };
}

function startRecommendedSession(sessionConfig: BreathingConfig) {
  requestSessionStart(withCurrentAudio(sessionConfig));
}

function handleRecommendedAdjust(sessionConfig: BreathingConfig) {
  replaceConfig({
    ...sessionConfig,
    soundEnabled: config.soundEnabled,
    ttsEnabled: config.ttsEnabled,
    ttsVoice: sessionConfig.ttsVoice ?? config.ttsVoice,
  });
  configName.value = sessionConfig.name;
  showConfigModal.value = true;
}

function handleOpenLab() {
  emit('switch-tab', 'lab');
}

function stopExercise() {
  soundService.setEnabled(false);
  timer.stop();
  currentSession.value = null;
  currentSetData.value = null;
  sessionNotes.value = '';
  pendingCompletedSets.clear();
}

function pauseSession() {
  soundService.setEnabled(false);
  timer.pause();
}

function resumeSession() {
  soundService.setEnabled(sessionMetronomeEnabled.value);
  if (!sessionMetronomeEnabled.value && ambience.value !== 'off' && !muted.value) soundService.unlock();
  timer.resume();
}

function toggleSessionMetronome() {
  sessionMetronomeEnabled.value = !sessionMetronomeEnabled.value;
  if (!timer.isPaused.value) soundService.setEnabled(sessionMetronomeEnabled.value);
}

function toggleSessionVoice() {
  sessionVoiceEnabled.value = !sessionVoiceEnabled.value;
}

function confirmExit() {
  resumeAfterStopConfirmation = timer.isRunning.value && !timer.isPaused.value && timer.phase.value !== 'SET_COMPLETE';
  if (resumeAfterStopConfirmation) pauseSession();
  showStopConfirmation.value = true;
}

function dismissStopConfirmation() {
  showStopConfirmation.value = false;
  if (resumeAfterStopConfirmation) resumeSession();
  resumeAfterStopConfirmation = false;
}

function persistPartialSetProgress() {
  if (!currentSession.value || !currentSetData.value) return;
  persistSetProgress(currentSession.value.id!, currentSetData.value);
}

function exitWithoutSavingSession() {
  resumeAfterStopConfirmation = false;
  showStopConfirmation.value = false;

  if (currentSession.value?.id) {
    try {
      storage.deleteSession(currentSession.value.id);
    } catch {
      notify('This session could not be deleted. Please try again.', 'error');
      return;
    }
  }

  stopExercise();
}

function saveIncompleteSession() {
  resumeAfterStopConfirmation = false;
  showStopConfirmation.value = false;

  if (currentSession.value?.id) {
    const id = currentSession.value.id;
    try {
      persistCompletedSets(id);
      persistPartialSetProgress();
      storage.cancelSession(id);
    } catch (error) {
      notify(error instanceof Error ? error.message : 'This session could not be saved. Please try again.', 'error');
      return;
    } finally {
      refreshCurrentSession(id);
    }

    confirmSaved('Saved to your Journal');
  }

  stopExercise();
}

function endExtendedHold() {
  timer.endExtendedHold();
}

function startNextSet() {
  // Create new set data
  currentSetData.value = {
    setNumber: timer.currentSet.value + 1,
    completedRepetitions: 0,
    extendedHolds: [],
    startedAt: new Date(),
  };

  timer.nextSet();
}

// Ends an open or unfinished routine between sets, or retries a completion that could not be saved.
function finishSession() {
  const id = currentSession.value?.id;
  if (id && completionSaveFailed.value) finalizeCompletedSession(id);
  else timer.finish();
}

function resetExercise() {
  if (completionSaveFailed.value) {
    finishSession();
    return;
  }
  if (!persistSessionNotes()) return;
  timer.stop();
  currentSession.value = null;
  currentSetData.value = null;
  sessionNotes.value = '';
}

function applyConfigAndClose() {
  const validatedConfig = getValidatedConfig();
  if (!validatedConfig) return;
  Object.assign(config, validatedConfig);
  showConfigModal.value = false;
}

function saveConfig() {
  const validatedConfig = getValidatedConfig();
  if (!validatedConfig) return;

  if (!configName.value.trim()) {
    notify('Please enter a preset name.', 'warning');
    return;
  }

  // Check if a saved preset with this name already exists
  const existingConfigs = storage.getAllConfigs();
  const existingConfig = existingConfigs?.find((c) => c.name.toLowerCase() === configName.value.trim().toLowerCase());

  if (editingPresetId.value) {
    if (existingConfig && existingConfig.id !== editingPresetId.value) {
      notify('Another preset already uses this name. Choose a different name.', 'warning');
      return;
    }
    savePreset(validatedConfig, editingPresetId.value);
    return;
  }

  if (existingConfig) {
    // Show confirmation modal to overwrite
    showOverwriteConfirmation.value = true;
    return;
  }

  savePreset(validatedConfig);
}

function confirmOverwrite() {
  showOverwriteConfirmation.value = false;

  const validatedConfig = getValidatedConfig();
  if (!validatedConfig) return;

  // Guard against undefined configName
  if (!configName.value) {
    return;
  }

  // Preserve the preset identity so historical sessions keep their config link.
  const existingConfigs = storage.getAllConfigs();
  const existingConfig = existingConfigs?.find((c) => c.name.toLowerCase() === configName.value.trim().toLowerCase());
  savePreset(validatedConfig, existingConfig?.id);
}

function savePreset(validatedConfig: BreathingConfig, existingId?: string) {
  const input = {
    ...CreateBreathingConfigSchema.parse(validatedConfig),
    name: configName.value.trim(),
  };
  try {
    const saved = existingId ? storage.updateConfig(existingId, input) : storage.createConfig(input);
    if (existingId && !saved) {
      notify('This preset no longer exists.', 'error');
      return;
    }
    // Sessions from here on belong to the preset that now holds these settings.
    if (saved) {
      const { id, name, createdAt, updatedAt } = saved;
      Object.assign(config, { id, name, createdAt, updatedAt });
    }
    confirmSaved('Saved to Routines');
  } catch {
    notify('Your preset could not be saved. Please try again.', 'error');
  }
}

// Shows a failed write next to the notes and returns false, so the typed text stays on screen.
function persistSessionNotes(): boolean {
  clearTimeout(saveNotesTimeout);
  notesError.value = '';
  const id = currentSession.value?.id;
  if (!id || sessionNotes.value === (storage.getSession(id)?.notes ?? '')) return true;
  try {
    storage.updateSession(id, { notes: sessionNotes.value });
    return true;
  } catch {
    notesError.value = 'Your notes could not be saved. Try again, or clear them to leave without saving.';
    return false;
  }
}

async function refreshVoices() {
  loadingVoices.value = true;
  try {
    const voices = await ttsService.loadVoices();
    ttsVoices.value = voices;
    const hasVoices = voices.length > 0;
    const hasDeviceVoices = voices.some((voice) => !voice.voiceURI.startsWith('kokoro:'));
    if (config.ttsVoice && hasDeviceVoices && !voices.some((v) => v.voiceURI === config.ttsVoice)) {
      config.ttsVoice = undefined;
    }
    selectDefaultVoice();
    if (config.ttsVoice) {
      ttsService.setVoiceByUri(config.ttsVoice);
    } else if (!hasVoices) {
      ttsService.setVoiceByUri(null);
    }
  } finally {
    loadingVoices.value = false;
  }
}

function selectDefaultVoice() {
  if (!config.ttsEnabled || config.ttsVoice) return;
  const voices = ttsVoices.value;
  config.ttsVoice = (voices.find((voice) => voice.lang?.toLowerCase().startsWith('en')) ?? voices[0])?.voiceURI;
}

function toggleVoiceGuidance() {
  config.ttsEnabled = !config.ttsEnabled;
  selectDefaultVoice();
}

function formatVoiceLabel(voice: SpeechSynthesisVoice): string {
  const parts: string[] = [];
  if (voice.name) parts.push(voice.name);
  if (voice.lang) parts.push(voice.lang);
  if (voice.default) parts.push('default');
  if (voice.localService === false) parts.push('online');
  return parts.join(' • ') || 'Voice';
}

function announcePhase(phase: BreathingPhase, state: TimerState) {
  if (!voiceGuidanceEnabled.value) return;

  const durationSeconds = state.totalPhaseTime > 0 ? state.currentTime : undefined;
  const phrases: Partial<Record<BreathingPhase, string>> = {
    INHALE: 'Full Breath In',
    EXHALE: 'Full Breath Out',
    INHALE_HOLD: 'Hold',
    EXHALE_HOLD: 'Hold',
    EXTENDED_INHALE_HOLD: 'Hold',
    EXTENDED_EXHALE_HOLD: 'Hold',
  };
  const phrase = phrases[phase];
  if (phrase) {
    ttsService.speak(phrase, { targetDurationSeconds: durationSeconds });
  } else {
    ttsService.stop();
  }
}
</script>
