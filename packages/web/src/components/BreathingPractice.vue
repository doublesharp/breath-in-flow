<template>
  <div>
    <Teleport to="body">
      <!-- A shortcut can start a different routine from the one described on the landing screen. -->
      <div
        v-if="showCaution && pendingStartConfig"
        ref="cautionDialogRef"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="caution-title"
        aria-describedby="caution-text"
        class="flow-overlay z-[60]"
        @click.self="cancelSessionStart"
      >
        <div class="flow-confirm flow-paper animate-scale-in">
          <h3 id="caution-title">{{ pendingStartConfig.name }}</h3>
          <p id="caution-text" class="text-secondary">{{ practiceCaution(pendingStartConfig) }}</p>
          <div class="flow-actions">
            <button class="btn-secondary" @click="cancelSessionStart">Cancel</button>
            <button class="btn-primary" @click="openCheckIn">Continue</button>
          </div>
        </div>
      </div>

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
            :class="['confirm-icon', notificationKind === 'warning' ? 'text-clay' : 'text-danger']"
          />
          <h3>{{ notificationMessage }}</h3>
          <div class="flow-actions">
            <button @click="showNotification = false" class="btn-primary">OK</button>
            <button v-if="notificationKind === 'discard-failed'" @click="leavePartialSession" class="btn-secondary">
              Leave without saving
            </button>
          </div>
        </div>
      </div>

      <div class="toast-region" role="status">
        <span v-if="confirmation && !showConfigModal" class="toast"> <FlowIcon name="check" />{{ confirmation }} </span>
      </div>

      <div
        v-if="overwrite"
        ref="overwriteConfirmationRef"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="overwrite-preset-title"
        class="flow-overlay z-[70]"
        @click.self="overwrite = null"
      >
        <div class="flow-confirm flow-paper animate-scale-in">
          <FlowIcon name="repeat-2" class="confirm-icon text-sage" />
          <h3 id="overwrite-preset-title">Replace “{{ overwrite.draft.name }}”?</h3>
          <p class="text-secondary">
            You already have a routine with this name. Saving gives it these settings instead.
          </p>
          <div class="flow-actions">
            <button @click="overwrite = null" class="btn-secondary">Cancel</button>
            <button @click="confirmOverwrite" class="btn-primary">Replace</button>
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
          'is-summary': !inBreath,
        }"
      >
        <div class="session-frame">
          <header class="session-bar">
            <button v-if="!isComplete" data-testid="session-header-exit" title="Stop practice" @click="confirmExit">
              Stop
            </button>
            <h1 id="session-dialog-title"><span class="sr-only">Guided breathing session: </span>{{ config.name }}</h1>
            <div v-if="inBreath" class="view-controls">
              <button
                v-if="ambience !== 'off'"
                :aria-pressed="!muted"
                aria-label="Soundscape"
                title="Soundscape"
                @click="muted = !muted"
              >
                <FlowIcon :name="muted ? 'volume-x' : 'waves'" /><span class="view-label">Soundscape</span>
              </button>
              <button
                :aria-pressed="horizon"
                aria-label="Horizon view"
                title="Horizon view"
                @click="horizon = !horizon"
              >
                <FlowIcon name="mountain" /><span class="view-label">Horizon view</span>
              </button>
              <button
                :aria-pressed="focusMode"
                aria-label="Hide countdown"
                title="Hide countdown"
                @click="focusMode = !focusMode"
              >
                <FlowIcon name="timer-off" /><span class="view-label">Hide countdown</span>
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
            <div v-if="unsavedChoices.size" role="alert" class="text-sm">
              Could not save this view.
              <button class="btn-secondary" @click="retryChoices">Retry saving choices</button>
            </div>
            <p v-if="inBreath && !focusMode && !config.extendedHoldEnabled" class="next-cue">{{ nextCue }}</p>
            <div v-if="!isComplete" class="session-info">
              <span class="sr-only">{{ sessionDescription }}</span>
              <div v-if="inBreath" class="session-counts">
                <span>Breath {{ timer.currentRepetition.value }} of {{ config.repetitions }}</span>
                <span v-if="config.targetSets !== 1">
                  Set {{ timer.currentSet.value }}{{ config.targetSets ? ` of ${config.targetSets}` : '' }}
                </span>
                <span v-if="!focusMode && remaining">{{ remaining }} left</span>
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

            <!-- It keeps its place while paused, so the ring doesn't change size. -->
            <div
              v-if="extendedHoldMode"
              class="release-controls"
              :class="{ invisible: timer.phase.value === 'PAUSED' }"
            >
              <p>
                {{
                  extendedHoldMode === 'TOLERANCE'
                    ? 'Hold as long as it’s comfortable'
                    : 'Hold until the countdown ends'
                }}
              </p>
              <button
                @click="timer.endExtendedHold"
                class="btn-warning btn-action"
                :aria-keyshortcuts="extendedHoldMode === 'TOLERANCE' ? 'Space Enter' : undefined"
              >
                <FlowIcon name="wind" />Release hold
              </button>
              <p v-if="extendedHoldMode === 'TOLERANCE'" class="key-hint" aria-hidden="true">or press Space</p>
            </div>

            <div v-if="isBetweenSets" class="set-break">
              <p v-if="activePhase === 'SET_REST'">
                {{
                  timer.isPaused.value
                    ? `Rest paused before set ${timer.currentSet.value + 1}.`
                    : `Set ${timer.currentSet.value + 1} starts by itself.`
                }}
              </p>
              <button v-if="pendingSet" @click="retrySet" class="btn-primary btn-action">Try saving again</button>
              <button v-else @click="startNextSet" class="btn-success btn-action">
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
                <SessionTotals :sets="currentSession.sets" :config="config" />
                <p v-if="notesError">Practice saved without your latest note</p>
                <p v-else-if="sessionNotes.trim() !== savedNotes">Saving notes…</p>
                <p v-else>Saved to your Journal</p>
                <div class="session-notes">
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
              <button v-if="notesError" @click="leaveWithoutSavingNotes" class="btn-secondary btn-action">
                Leave without saving
              </button>
              <button data-testid="back-to-practice" @click="resetExercise" class="btn-primary btn-action">
                {{ notesError ? 'Try again' : 'Done' }}
              </button>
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
                {{ control.short }}
              </button>
              <button
                v-if="inBreath || (isBetweenSets && timer.isPaused.value)"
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
          <header data-testid="configure-practice-header" class="dialog-header border-b border-line-subtle">
            <h2 id="configure-practice-title" class="section-title">Practice settings</h2>
            <button
              data-testid="close-practice-settings"
              aria-label="Close practice settings"
              class="dialog-close"
              @click="showConfigModal = false"
            >
              <FlowIcon name="x" />
            </button>
          </header>

          <div
            data-testid="configure-practice-body"
            class="min-h-0 overflow-y-auto overscroll-contain scroll-pb-24 px-4 pb-2 pt-4 sm:px-6 sm:pt-6"
          >
            <div class="settings-grid">
              <div class="timing-panel">
                <h3 class="section-title">Your rhythm</h3>
                <RhythmCurve
                  :config="config"
                  @balance="
                    (inhale, exhale) => {
                      config.inhaleTime = inhale;
                      config.exhaleTime = exhale;
                    }
                  "
                />
                <div class="field-grid timing-steps">
                  <StepField
                    v-for="field in timingFields"
                    :id="field.id"
                    :key="field.id"
                    v-model="config[field.key]"
                    :label="field.label"
                    :min="field.min"
                    :max="field.max"
                    :fractions="field.key !== 'repetitions'"
                  />
                </div>
              </div>

              <div ref="audioPanel" class="audio-panel">
                <h3>Sound &amp; voice</h3>
                <SwitchRow v-model="config.soundEnabled">Beat</SwitchRow>
                <SoundThemeSelector :sound-enabled="config.soundEnabled" :previewing="previewing" />

                <SwitchRow
                  v-model="config.ttsEnabled"
                  :hint="isTtsAvailable || loadingVoices ? undefined : 'This device has no voices to choose from.'"
                >
                  Voice guidance
                </SwitchRow>
                <div v-if="config.ttsEnabled">
                  <label for="guidance-voice" class="form-label">Voice</label>
                  <div class="try-row">
                    <select
                      id="guidance-voice"
                      v-model="config.ttsVoice"
                      class="form-select"
                      :disabled="previewing || !isTtsAvailable || loadingVoices"
                    >
                      <option v-if="loadingVoices" value="">Loading voices…</option>
                      <option v-for="voice in sortedVoices" v-else :key="voice.voiceURI" :value="voice.voiceURI">
                        {{ formatVoiceLabel(voice) }}
                      </option>
                    </select>
                    <button
                      type="button"
                      aria-label="Test voice"
                      class="btn-secondary"
                      :disabled="previewing || !isTtsAvailable || loadingVoices"
                      @click="ttsService.speak('Full Breath In')"
                    >
                      <FlowIcon name="volume-2" />Test
                    </button>
                  </div>
                </div>

                <div>
                  <label for="soundscape" class="form-label">Soundscape</label>
                  <select id="soundscape" v-model="ambience" class="form-select">
                    <option value="off">Off</option>
                    <option value="rain">Soft rain</option>
                    <option value="ocean">Ocean swell</option>
                    <option value="tones">Warm tones</option>
                  </select>
                  <label
                    v-if="ambience !== 'off'"
                    class="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    Volume · {{ volume }}%
                    <input
                      v-model.number="volume"
                      type="range"
                      aria-label="Soundscape volume"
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

            <div class="settings-grid settings-section" :class="{ 'holds-open': config.extendedHoldEnabled }">
              <section aria-labelledby="extended-hold-title">
                <h3 id="extended-hold-title" class="section-title">Extended hold</h3>
                <template v-for="hold in holds" :key="hold.id">
                  <SwitchRow v-model="config[hold.enabled]">{{ hold.title }}</SwitchRow>
                  <div v-if="config[hold.enabled]" class="field-grid">
                    <div>
                      <label :for="`${hold.id}-type`" class="form-label">{{ hold.name }} type</label>
                      <select :id="`${hold.id}-type`" v-model="config[hold.type]" class="form-select">
                        <option value="INHALE">Inhale hold</option>
                        <option value="EXHALE">Exhale hold</option>
                      </select>
                    </div>
                    <div>
                      <label :for="`${hold.id}-mode`" class="form-label">{{ hold.name }} length</label>
                      <select :id="`${hold.id}-mode`" v-model="config[hold.mode]" class="form-select">
                        <option value="TOLERANCE">At your pace</option>
                        <option value="TIMED">Timed</option>
                      </select>
                    </div>
                    <StepField
                      v-if="config[hold.mode] === 'TIMED'"
                      :id="`${hold.id}-duration`"
                      v-model="config[hold.duration]"
                      :label="`${hold.name} time (sec)`"
                      :min="1"
                      :max="300"
                      :by="5"
                      fractions
                    />
                  </div>
                </template>
              </section>

              <section aria-labelledby="sets-title">
                <h3 id="sets-title" class="section-title">Sets</h3>
                <div class="field-grid">
                  <StepField
                    id="target-sets"
                    v-model="config.targetSets"
                    label="Number of sets"
                    :min="0"
                    :max="20"
                    hint="0 keeps going until you finish."
                  />
                  <StepField
                    id="rest-between-sets"
                    v-model="config.restBetweenSetsSeconds"
                    label="Rest between sets (sec)"
                    :min="0"
                    :max="600"
                    :by="5"
                    hint="0 waits for you to start the next set."
                  />
                </div>
              </section>

              <div v-if="canUseConfig" class="configuration-summary">
                <PatternSummary :config="config" compact />
              </div>
            </div>

            <section class="settings-grid settings-section" aria-labelledby="during-practice-title">
              <div>
                <h3 id="during-practice-title" class="section-title">During practice</h3>
                <p class="settings-note">The same for every routine.</p>
                <label for="breathing-guide" class="form-label">Breathing guide</label>
                <select id="breathing-guide" v-model="guide" class="form-select">
                  <option value="silk">Silk</option>
                  <option value="dawn">Horizon · Sunrise</option>
                  <option value="moon">Moonlit lake</option>
                  <option value="coast">Coastal sunrise</option>
                  <option value="forest">Forest mist</option>
                </select>
              </div>
              <div>
                <SwitchRow v-model="focusMode">Hide countdown</SwitchRow>
                <SwitchRow v-model="prepare">Start with a 3-second countdown</SwitchRow>
                <SwitchRow
                  data-testid="show-session-checkins"
                  :model-value="!skipEveryTime"
                  hint="Ask how you feel before and after each practice."
                  @update:model-value="setSkipEveryTime(!$event)"
                >
                  Check-ins
                </SwitchRow>
                <p v-if="checkInPreferenceError" role="alert" class="text-sm text-danger">
                  {{ checkInPreferenceError }}
                </p>
              </div>
            </section>
          </div>

          <div class="practice-settings-footer border-t border-line-subtle bg-surface-card px-4 py-2 sm:px-6 sm:py-3">
            <div v-if="unsavedChoices.size" role="alert" class="mb-4 text-sm text-danger">
              Your guide choices are active here but could not be saved.
              <button class="btn-secondary mt-2" @click="retryChoices">Retry saving choices</button>
            </div>
            <div v-if="configSaveError" data-testid="config-save-error" role="alert" class="mb-4 text-sm text-sand">
              {{ configSaveError }}
              <button
                data-testid="retry-config-save"
                class="btn-secondary mt-2"
                :disabled="!canUseConfig"
                @click="persistCurrentConfig()"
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

            <div class="flex flex-wrap items-end gap-2">
              <div class="routine-name w-full sm:min-w-40 sm:flex-1">
                <div class="mb-1 flex justify-between gap-3 text-xs font-medium">
                  <label for="routine-name" class="text-muted">Routine name</label>
                  <span role="status" class="text-sage">{{ confirmation }}</span>
                </div>
                <input
                  id="routine-name"
                  v-model="configName"
                  type="text"
                  enterkeyhint="done"
                  :maxlength="MAX_PRESET_NAME_LENGTH"
                  class="form-input"
                />
              </div>
              <button
                class="btn-secondary flex-1 px-2 sm:flex-none sm:px-4"
                :disabled="!canUseConfig"
                @click="saveConfig"
              >
                Save routine
              </button>
              <button
                class="btn-primary flex-[1.3] px-2 sm:flex-none sm:px-4"
                :disabled="!canUseConfig"
                @click="applyConfigAndClose"
              >
                Use these settings
              </button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <section v-if="!isRunning" data-testid="practice-panel" class="practice-landing" aria-labelledby="practice-title">
      <div class="lake-cover"></div>
      <div class="practice-choice" data-testid="recommended-actions">
        <p class="flow-kicker">{{ usingRecommendation ? 'Recommended for you' : 'Your practice' }}</p>
        <h2 id="practice-title">
          <button :aria-label="`${config.name}. Choose a routine`" @click="emit('switch-tab', 'configs')">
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
          <FlowIcon name="play" />Start practice
        </button>
        <div class="practice-extras">
          <button data-testid="open-practice-settings" class="btn-ghost" @click="showConfigModal = true">
            <FlowIcon name="sliders-horizontal" />Adjust rhythm
          </button>
          <button class="btn-ghost" aria-label="Sound and voice settings" @click="openAudio">
            <FlowIcon name="volume-2" />Sound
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
          v-if="goal && !usingRecommendation"
          :routine="suggested"
          @start="startRecommendedSession"
          @adjust="handleRecommendedAdjust"
          @open-lab="handleOpenLab"
        />
        <div v-if="showLabCta && !labCtaDismissed && goal !== 'EXPLORE_PULSE_VARIABILITY'" class="pulse-invite">
          <button @click="handleOpenLab">Explore Pulse Variability <FlowIcon name="arrow-up-right" /></button>
          <button aria-label="Dismiss" @click="dismissLabCta"><FlowIcon name="x" /></button>
        </div>
      </div>
    </section>
    <p v-else class="text-muted text-center py-6">Session in progress…</p>

    <Teleport to="body">
      <StartCountdown v-if="preparing" @finish="finishCountdown" />
      <FeelingCheckIn
        :open="showBeforeCheckIn"
        stage="before"
        :error-message="beforeCheckInError || checkInPreferenceError"
        :start-failed="!!beforeCheckInError"
        :initial-score="pendingScore"
        :skip-every-time="skipEveryTime"
        @update:skip-every-time="setSkipEveryTime"
        @submit="continueSessionStart"
        @skip="continueSessionStart()"
        @cancel="cancelSessionStart"
      />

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
import { ref, reactive, shallowRef, watch, nextTick, inject, onMounted, onUnmounted, computed, type Ref } from 'vue';
import BreathingVisualizer from './BreathingVisualizer.vue';
import RhythmCurve from './RhythmCurve.vue';
import StartCountdown from './StartCountdown.vue';
import BreathPreview from './BreathPreview.vue';
import FlowIcon from './FlowIcon.vue';
import {
  formatSessionPattern,
  getPracticeSummary,
  practiceCaution,
  practiceLengths,
  remainingPracticeTime,
} from '@/utils/practiceSummary';
import { recommendedRoutine } from '@/services/recommendationService';
import { guidedPresets, presetConfig } from '@/data/guidedPresets';
import PatternSummary from './PatternSummary.vue';
import SessionTotals from './SessionTotals.vue';
import StepField from './StepField.vue';
import SwitchRow from './SwitchRow.vue';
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
  type SessionSet,
  type BreathingPhase,
  type TimerState,
  type UserGoal,
  type UserPreferences,
} from '@breath-in-flow/shared';
import { assertDataWritable } from '@/services/dataReplacement';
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
const selectedConfig = inject<{ value: BreathingConfig | null } | null>('selectedConfig', null);
const clearSelectedConfig = inject('clearSelectedConfig', () => {}) as () => void;

const showConfigModal = ref(false);
const showStopConfirmation = ref(false);
let resumeAfterStopConfirmation = false;
const showNotification = ref(false);
const notificationMessage = ref('');
type NotificationKind = 'error' | 'warning' | 'discard-failed';
const notificationKind = ref<NotificationKind>('error');

function notify(message: string, kind: NotificationKind) {
  notificationMessage.value = message;
  notificationKind.value = kind;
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
const overwrite = shallowRef<{ original: BreathingConfig; draft: BreathingConfig } | null>(null);
const showOverwriteConfirmation = computed(() => !!overwrite.value);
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
    overwrite.value = null;
  },
});
useModalIsolation(notificationRef, showNotification, {
  onEscape: () => {
    showNotification.value = false;
  },
});

const showLabCta = ref(false);
const labCtaDismissed = ref(readPreference(LAB_CTA_DISMISSED_STORAGE_KEY) === 'true');

const props = defineProps<{
  shortcut?: 'three' | 'favorite';
  goal?: UserGoal;
  openSettings?: boolean;
  editingPresetId?: string;
}>();
const editingPresetId = ref(props.editingPresetId);
let editingOriginal = editingPresetId.value
  ? (selectedConfig?.value ?? storage.getAllConfigs().find(({ id }) => id === editingPresetId.value))
  : undefined;
watch(showConfigModal, (open) => {
  if (open) return;
  editingPresetId.value = undefined;
  // A name that was typed but never saved goes with the dialog.
  configName.value = config.name;
});

const emit = defineEmits<{
  'switch-tab': [tab: string];
  settingsOpened: [];
  shortcutHandled: [];
  openBackup: [];
}>();

onMounted(() => {
  if (!props.openSettings) return;
  showConfigModal.value = true;
  // A new routine starts from the current rhythm but needs its own name.
  if (!props.editingPresetId) configName.value = '';
  emit('settingsOpened');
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
    assertDataWritable();
    localStorage.setItem(LAB_CTA_DISMISSED_STORAGE_KEY, 'true');
  } catch (error) {
    console.warn('Unable to save the dismissed Lab suggestion:', error);
  }
}

const config = reactive<BreathingConfig>({
  ...DEFAULT_BREATHING_CONFIG,
  name: 'Quick Practice',
});
const configName = ref('');

function readSavedConfig(): BreathingConfig | undefined {
  const saved = readPreference(LAST_CONFIG_STORAGE_KEY);
  if (!saved) return undefined;
  try {
    const parsed = JSON.parse(saved, (key, value) =>
      (key === 'createdAt' || key === 'updatedAt') && typeof value === 'string' ? new Date(value) : value
    );
    return BreathingConfigSchema.parse({ ...DEFAULT_BREATHING_CONFIG, ...parsed });
  } catch (error) {
    console.warn('Ignoring invalid saved practice settings:', error);
    return undefined;
  }
}

// Restore persisted defaults before applying an explicit preset selection.
const savedConfig = readSavedConfig();
if (savedConfig) {
  Object.assign(config, savedConfig);
  configName.value = savedConfig.name;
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
  inhaleTime: 'Inhale',
  inhaleHoldTime: 'Inhale hold',
  exhaleTime: 'Exhale',
  exhaleHoldTime: 'Exhale hold',
  repetitions: 'Breaths per set',
  extendedHoldDuration: 'Hold time',
  secondExtendedHoldDuration: 'Second hold time',
  targetSets: 'Number of sets',
  restBetweenSetsSeconds: 'Rest between sets',
};

// The sound theme has its own saved preference, shared with the Lab and other tabs.
// Reading it here keeps a theme change from rewriting the rest of these settings.
function parseCurrentConfig() {
  return BreathingConfigSchema.safeParse({
    ...config,
    soundTheme: storage.soundTheme.value,
  });
}

const parsedConfig = computed(() => parseCurrentConfig());

const configValidationError = computed(() => {
  const result = parsedConfig.value;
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
  return issue.code === 'custom' ? 'Enter a hold time greater than zero' : issue.message;
}

const canUseConfig = computed(() => configValidationError.value === '');

function getValidatedConfig(): BreathingConfig | null {
  const result = parsedConfig.value;
  return result.success ? result.data : null;
}

const lengths = computed(() => (canUseConfig.value ? practiceLengths(config) : []));
const suggested = computed(() => recommendedRoutine(props.goal));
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
const timingFields = [
  { id: 'practice-inhale', key: 'inhaleTime', label: 'Inhale (sec)', min: 1, max: 60 },
  { id: 'practice-inhale-hold', key: 'inhaleHoldTime', label: 'Inhale hold (sec)', min: 0, max: 60 },
  { id: 'practice-exhale', key: 'exhaleTime', label: 'Exhale (sec)', min: 1, max: 60 },
  { id: 'practice-exhale-hold', key: 'exhaleHoldTime', label: 'Exhale hold (sec)', min: 0, max: 60 },
  { id: 'practice-repetitions', key: 'repetitions', label: 'Breaths per set', min: 1, max: 100 },
] as const;

const extendedHolds = [
  {
    id: 'extended-hold',
    title: 'Hold after each set',
    name: 'Hold',
    enabled: 'extendedHoldEnabled',
    type: 'extendedHoldType',
    mode: 'extendedHoldMode',
    duration: 'extendedHoldDuration',
  },
  {
    id: 'second-hold',
    title: 'Then a second hold',
    name: 'Second hold',
    enabled: 'secondExtendedHoldEnabled',
    type: 'secondExtendedHoldType',
    mode: 'secondExtendedHoldMode',
    duration: 'secondExtendedHoldDuration',
  },
] as const;
const holds = computed(() => (config.extendedHoldEnabled ? extendedHolds : extendedHolds.slice(0, 1)));

// A timed hold needs a length. Begin with a gentle one instead of an error.
for (const { enabled, mode, duration } of extendedHolds) {
  watch(
    () => config.extendedHoldEnabled && config[enabled] && config[mode] === 'TIMED',
    () => {
      // A cleared or out-of-range draft must not block saving once this control disappears.
      if (!Number.isFinite(config[duration]) || config[duration] <= 0 || config[duration] > 300) {
        config[duration] = 15;
      }
    }
  );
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
const ttsVoices = shallowRef<SpeechSynthesisVoice[]>([]);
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

const currentSession = ref<Session | null>(null);
const sessionMetronomeEnabled = ref(config.soundEnabled);
const sessionVoiceEnabled = ref(config.ttsEnabled);
const voiceGuidanceEnabled = computed(() => (currentSession.value ? sessionVoiceEnabled.value : config.ttsEnabled));
const sessionAudioControls = computed(() => [
  {
    label: 'Beat',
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
let currentSetData: SessionSet | null = null;
const pendingSet = ref<SessionSet | null>(null);
const completedSets = computed(() => pendingSet.value?.setNumber ?? currentSession.value?.completedSets ?? 0);
const sessionDescription = computed(() =>
  [formatSessionPattern(config), getPracticeSummary(config)?.detail].filter(Boolean).join(', ')
);

// Notes save themselves shortly after typing stops, and at once when leaving.
const sessionNotes = ref('');
const savedNotes = ref('');
const notesError = ref('');
let saveNotesTimeout: ReturnType<typeof setTimeout> | undefined;
watch(sessionNotes, () => {
  clearTimeout(saveNotesTimeout);
  saveNotesTimeout = setTimeout(() => saveNotes(), 600);
});

const skipEveryTime = ref(readPreference(SKIP_CHECK_INS_STORAGE_KEY) === 'true');
const checkInPreferenceError = ref('');

function setSkipEveryTime(value: boolean) {
  try {
    assertDataWritable();
    localStorage.setItem(SKIP_CHECK_INS_STORAGE_KEY, String(value));
    skipEveryTime.value = value;
    newerElsewhere.delete('checkIns');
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
const showCaution = ref(false);
const cautionDialogRef = ref<HTMLElement | null>(null);
useModalIsolation(cautionDialogRef, showCaution, { onEscape: cancelSessionStart });
const beforeCheckInError = ref('');
const showAfterCheckIn = ref(false);
let completedSessionId: string | null = null;
const completionSaveFailed = ref(false);
const afterCheckInError = ref('');

// Onboarding may finish after mount, and the goal can change in another window. Saved settings, an
// explicit choice, an edit, or a practice already begun always wins.
if (!savedConfig && !selectedConfig?.value && !props.openSettings) {
  const startingConfig = { ...config };
  watch(
    suggested,
    (preset) => {
      const isEdited = Object.entries(withCurrentAudio(startingConfig)).some(
        ([key, value]) => key !== 'soundTheme' && config[key as keyof BreathingConfig] !== value
      );
      if (!preset || isEdited || pendingStartConfig.value || currentSession.value) return;
      replaceConfig(withCurrentAudio(presetConfig(preset)));
      configName.value = config.name;
    },
    { immediate: true }
  );
}

onMounted(async () => {
  window.addEventListener('keydown', handleKeydown);
  window.addEventListener('storage', handleStorage);
  window.addEventListener('pagehide', persistSessionNotes);
  document.addEventListener('visibilitychange', flushHiddenNotes);

  refreshVoices();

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

let saveConfigTimeout: ReturnType<typeof setTimeout> | null = null;
const configSaveError = ref('');

function cancelConfigSave() {
  if (saveConfigTimeout !== null) clearTimeout(saveConfigTimeout);
  saveConfigTimeout = null;
}

function persistCurrentConfig() {
  cancelConfigSave();
  if (storage.practiceResetVersion.value !== initialPracticeResetVersion) return false;
  const validConfig = getValidatedConfig();
  if (!validConfig) return false;
  try {
    assertDataWritable();
    localStorage.setItem(LAST_CONFIG_STORAGE_KEY, JSON.stringify(validConfig));
    newerElsewhere.delete('settings');
    configSaveError.value = '';
    return true;
  } catch {
    configSaveError.value = 'Your settings could not be saved. Free some device storage and try again.';
    return false;
  }
}

let saveBase: string | null;
function flushConfigSave() {
  if (saveConfigTimeout === null) return;
  // A storage event can arrive after the debounce. Only explicit Apply may replace a newer draft.
  if (newerElsewhere.has('settings') || readPreference(LAST_CONFIG_STORAGE_KEY) !== saveBase) {
    cancelConfigSave();
    newerElsewhere.add('settings');
    followOtherWindows();
    return;
  }
  persistCurrentConfig();
}

watch(config, () => {
  cancelConfigSave();
  saveBase = readPreference(LAST_CONFIG_STORAGE_KEY);
  if (JSON.stringify(getValidatedConfig()) === saveBase) {
    configSaveError.value = '';
    return;
  }
  saveConfigTimeout = setTimeout(flushConfigSave, 300);
});

watch(
  voiceGuidanceEnabled,
  (enabled) => {
    ttsService.setEnabled(enabled);
  },
  { immediate: true, flush: 'sync' }
);

watch(
  () => config.ttsVoice,
  (voiceUri) => {
    ttsService.setVoiceByUri(voiceUri);
  },
  { immediate: true, flush: 'sync' }
);

const timer = useBreathingTimer(config, {
  onPhaseChange: (phase, state) => {
    if (
      phase === 'INHALE' &&
      state.currentRepetition === 1 &&
      currentSession.value &&
      currentSetData?.setNumber !== state.currentSet
    ) {
      beginSet(state.currentSet);
    }
    announcePhase(phase, state);
  },
  onRepetitionComplete: (rep, _state) => {
    if (currentSetData) {
      currentSetData.completedRepetitions = rep;
    }
  },
  onSetComplete: (set) => {
    if (currentSession.value && currentSetData) {
      currentSetData.completedAt = new Date();
      // The timer calls onSessionComplete next for the final set. Persist both in one write.
      if (config.targetSets > 0 && set >= config.targetSets) return;
      pendingSet.value = currentSetData;
      return retrySet();
    }
  },
  onExtendedHoldEnd: (duration, type, _state) => {
    if (currentSession.value && currentSetData) {
      currentSetData.extendedHolds.push(recordHold(type, duration));
    }
  },
  onSessionComplete: (_state) => {
    if (currentSession.value) {
      finalizeCompletedSession(currentSession.value.id!);
    }
  },
});

const activePhase = computed(() => timer.pausedPhase.value ?? timer.phase.value);
const isBetweenSets = computed(() => activePhase.value === 'SET_REST' || activePhase.value === 'SET_COMPLETE');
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
const savedChoices = {
  horizon,
  hideCountdown: focusMode,
  landscape,
  prepare,
  soundscape: ambience,
  ambienceVolume: volume,
};
type SavedChoice = keyof typeof savedChoices;
const choiceEntries = Object.entries(savedChoices) as Array<[SavedChoice, Ref]>;
// Saves only what changed here. Writing every choice would undo one just made in another window.
const unsavedChoices = reactive(new Set<SavedChoice>());
for (const [key, choice] of choiceEntries) {
  watch(choice, (value) => {
    if (storage.practiceResetVersion.value !== initialPracticeResetVersion) return;
    if (preferences.value?.[key] === value || updatePractice({ [key]: value })) unsavedChoices.delete(key);
    else unsavedChoices.add(key);
  });
}

function retryChoices() {
  const patch = Object.fromEntries([...unsavedChoices].map((key) => [key, savedChoices[key].value]));
  if (updatePractice(patch)) unsavedChoices.clear();
}

const appActive = ref(true);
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
    appActive.value &&
    (previewing.value ||
      (timer.isRunning.value &&
        !muted.value &&
        !timer.isPaused.value &&
        !showStopConfirmation.value &&
        !isComplete.value &&
        !pendingSet.value))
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
  remainingPracticeTime(config, activePhase.value, timer.currentRepetition.value, timer.currentTime.value)
);

/** How the extended hold in progress ends, also while it is paused. */
const extendedHoldMode = computed(() => {
  if (!activePhase.value.startsWith('EXTENDED_')) return null;
  return timer.isFirstExtendedHold.value ? config.extendedHoldMode : config.secondExtendedHoldMode;
});

watch(
  () => appActive.value && timer.isRunning.value && !timer.isPaused.value,
  (awake) => {
    void setScreenAwake(awake);
    if (!awake) ttsService.stop();
  },
  { immediate: true }
);

function flushHiddenNotes() {
  if (document.visibilityState === 'hidden') persistSessionNotes();
}

useAppLifecycle({
  nativeOnly: true,
  onInactive: () => {
    appActive.value = false;
    previewing.value = false;
    resumeAfterStopConfirmation = false;
    persistSessionNotes();
    if (timer.isRunning.value && !timer.isPaused.value && timer.phase.value !== 'SET_COMPLETE') {
      pauseSession();
    }
  },
  onActive: () => {
    appActive.value = true;
  },
});

// Stop the old practice immediately, before the parent remounts it or another timer tick can write.
watch(
  storage.practiceResetVersion,
  () => {
    cancelConfigSave();
    preparing.value = false;
    cancelSessionStart();
    skipAfterCheckIn();
    if (currentSession.value?.id) storage.releaseSession(currentSession.value.id);
    stopExercise();
  },
  { flush: 'sync' }
);

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown);
  window.removeEventListener('storage', handleStorage);
  window.removeEventListener('pagehide', persistSessionNotes);
  document.removeEventListener('visibilitychange', flushHiddenNotes);
  clearTimeout(confirmationTimeout);
  persistSessionNotes();
  document.body.style.overflow = bodyOverflowBeforeSession;
  void setScreenAwake(false);
  soundService.setEnabled(false);
  ttsService.setEnabled(false);
  // Persist the final valid edit even when navigation beats the debounce.
  flushConfigSave();
});

watch(
  () => currentSession.value?.configSnapshot?.soundTheme ?? storage.soundTheme.value,
  (theme) => soundService.setTheme(theme),
  { immediate: true, flush: 'sync' }
);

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
        notify('The routine’s beat sound could not be saved. Please try again.', 'error');
      }
      clearSelectedConfig?.();
    }
  },
  { immediate: true }
);

const isRunning = timer.isRunning;

const isSessionVisible = computed(() => isRunning.value || isComplete.value);

// All windows share the practice settings and view choices, so this one follows a change made in
// another. A practice, or a routine being edited, keeps its own until it closes.
const newerElsewhere = new Set<SavedChoice | 'settings' | 'checkIns'>();
const inUse = computed(
  () =>
    isSessionVisible.value || !!pendingStartConfig.value || !!editingPresetId.value || showOverwriteConfirmation.value
);

function followOtherWindows() {
  if (inUse.value) return;
  if (newerElsewhere.has('checkIns')) {
    skipEveryTime.value = readPreference(SKIP_CHECK_INS_STORAGE_KEY) === 'true';
    checkInPreferenceError.value = '';
  }
  for (const [key, choice] of choiceEntries) {
    if (newerElsewhere.has(key)) choice.value = preferences.value?.[key] ?? choice.value;
  }
  const settings = newerElsewhere.has('settings') && readSavedConfig();
  if (settings) {
    // A name typed for a new routine stays.
    if (!showConfigModal.value || configName.value === config.name) configName.value = settings.name;
    replaceConfig({ ...settings, ttsVoice: settings.ttsVoice });
  }
  newerElsewhere.clear();
}

watch(inUse, () => {
  flushConfigSave();
  followOtherWindows();
});
watch(preferences, (saved, previous) => {
  for (const [key, choice] of choiceEntries) {
    if (saved?.[key] !== previous?.[key] && saved?.[key] !== choice.value) newerElsewhere.add(key);
  }
  followOtherWindows();
});

function handleStorage({ key }: StorageEvent) {
  if (key === null || key === SKIP_CHECK_INS_STORAGE_KEY) newerElsewhere.add('checkIns');
  if (key === null || key === LAST_CONFIG_STORAGE_KEY) {
    cancelConfigSave();
    newerElsewhere.add('settings');
  }
  followOtherWindows();
}

useSurfaceTone(() => {
  if (!isSessionVisible.value) return undefined;
  return showHorizon.value && landscape.value !== 'moon' ? 'light' : 'dark';
});
useModalIsolation(sessionDialogRef, isSessionVisible, {
  initialFocus: () => sessionDialogRef.value,
  onEscape: handleSessionEscape,
  onBack: () => (isComplete.value ? resetExercise() : confirmExit()),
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
  // Space or Enter releases a hold that has no countdown. Otherwise Space pauses and resumes.
  if (event.defaultPrevented || event.repeat || (event.key !== ' ' && event.key !== 'Enter')) return;
  const releasesHold = extendedHoldMode.value === 'TOLERANCE' && !timer.isPaused.value;
  const canPauseOrResume = inBreath.value || (isBetweenSets.value && timer.isPaused.value);
  if (!isRunning.value || !(releasesHold || (event.key === ' ' && canPauseOrResume))) return;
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
  if (releasesHold) timer.endExtendedHold();
  else if (timer.isPaused.value) resumeSession();
  else pauseSession();
}

function startValidatedExercise(candidate: BreathingConfig, before?: FeelingScore): boolean {
  if (candidate.name !== config.name) configName.value = candidate.name;
  replaceConfig(candidate);

  // Create the session first; a rejected start leaves no session, so a submitted
  // pre-session score is never persisted as an orphan check-in.
  let session: Session;
  try {
    session = storage.createSession(candidate, before === undefined ? undefined : { before });
  } catch (error) {
    beforeCheckInError.value =
      error instanceof Error
        ? error.message
        : 'This session could not be saved. Please free some storage and try again.';
    return false;
  }
  sessionMetronomeEnabled.value = candidate.soundEnabled;
  sessionVoiceEnabled.value = candidate.ttsEnabled;
  currentSession.value = session;
  completionSaveFailed.value = false;
  pendingSet.value = null;
  clearNotes();

  beginSet(1);
  timer.start();
  return true;
}

function requestSessionStart(candidate: BreathingConfig, alreadyPreviewed = false) {
  pendingStartConfig.value = BreathingConfigSchema.parse({
    ...candidate,
    ttsVoice: candidate.ttsVoice ?? config.ttsVoice,
  });
  beforeCheckInError.value = '';
  if (!alreadyPreviewed && practiceCaution(candidate)) {
    showCaution.value = true;
    return;
  }
  openCheckIn();
}

function openCheckIn() {
  showCaution.value = false;
  if (skipEveryTime.value) {
    continueSessionStart();
    return;
  }
  showBeforeCheckIn.value = true;
}

const preparing = ref(false);
const pendingScore = ref<FeelingScore>();
function continueSessionStart(before?: FeelingScore) {
  // Audio must be unlocked in the tap itself; a countdown outlasts the browser's permission.
  if (pendingStartConfig.value?.soundEnabled || ambience.value !== 'off') soundService.unlock();
  if (prepare.value && pendingStartConfig.value) {
    pendingScore.value = before;
    showBeforeCheckIn.value = false;
    preparing.value = true;
    return;
  }
  beginPractice(before);
}

function finishCountdown(start: boolean) {
  if (!preparing.value) return;
  preparing.value = false;
  if (start) beginPractice(pendingScore.value);
  else cancelSessionStart();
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
  pendingScore.value = undefined;
  beforeCheckInError.value = '';
}

function cancelSessionStart() {
  showCaution.value = false;
  showBeforeCheckIn.value = false;
  pendingStartConfig.value = null;
  pendingScore.value = undefined;
}

function refreshCurrentSession(id: string) {
  const saved = storage.getSession(id);
  if (saved && saved.id === currentSession.value?.id) currentSession.value = saved;
}

function requireSavedSession(saved: Session | undefined) {
  if (!saved) throw new Error('This session changed in another window and could not be saved. Please try again.');
}

function persistSetProgress(id: string, set: SessionSet, finish = false) {
  const session = storage.getSession(id);
  const snapshot = { ...set, extendedHolds: [...set.extendedHolds] };
  try {
    const previous = session?.sets ?? [];
    const index = previous.findIndex((saved) => saved.setNumber === set.setNumber);
    if (finish || index !== -1) {
      // A failed cancellation may already have saved this set's partial progress.
      const sets = previous.slice();
      sets[index === -1 ? sets.length : index] = snapshot;
      requireSavedSession(
        storage.updateSession(id, {
          sets,
          completedSets: sets.filter((saved) => saved.completedAt).length,
          ...(finish && { status: 'COMPLETED', completedAt: set.completedAt }),
        })
      );
    } else {
      requireSavedSession(storage.addSetToSession(id, snapshot));
    }
  } finally {
    // Writes and rollbacks can both replace the repository's session object.
    refreshCurrentSession(id);
  }
}

function persistPendingSet(id: string) {
  // Clearing the Journal in another window takes the record of a running practice with it.
  if (currentSession.value) storage.restoreSession(currentSession.value);
  if (!pendingSet.value) return;
  persistSetProgress(id, pendingSet.value);
  pendingSet.value = null;
}

function retrySet(): boolean {
  if (!currentSession.value?.id) return false;
  try {
    persistPendingSet(currentSession.value.id);
    return true;
  } catch (error) {
    notify(error instanceof Error ? error.message : 'This set could not be saved. Please try again.', 'error');
    return false;
  }
}

// Completion is persisted before the post-session prompt appears, and the
// completed session id is retained so a submitted response can be saved without
// completing the session a second time.
function finalizeCompletedSession(id: string) {
  try {
    persistPendingSet(id);
    const finalSet = currentSetData;
    if (finalSet?.completedAt && finalSet.setNumber === config.targetSets) {
      persistSetProgress(id, finalSet, true);
    } else {
      requireSavedSession(storage.completeSession(id));
    }
  } catch (error) {
    completionSaveFailed.value = true;
    notify(
      error instanceof Error ? error.message : 'The completed session could not be saved. Please try again.',
      'error'
    );
    return;
  } finally {
    refreshCurrentSession(id);
  }
  completionSaveFailed.value = false;
  if (skipEveryTime.value) return;
  completedSessionId = id;
  afterCheckInError.value = '';
  showAfterCheckIn.value = true;
}

function saveAfterCheckIn(after: FeelingScore) {
  const id = completedSessionId;
  if (!id) return;
  try {
    const saved = storage.setSessionCheckIn(id, { after });
    if (!saved) throw new Error('Your check-in could not be saved. Please try again.');
  } catch (error) {
    afterCheckInError.value =
      error instanceof Error ? error.message : 'Your check-in could not be saved. Please try again.';
    return;
  }
  refreshCurrentSession(id);
  skipAfterCheckIn();
}

function skipAfterCheckIn() {
  showAfterCheckIn.value = false;
  completedSessionId = null;
  afterCheckInError.value = '';
}

function startExercise() {
  const validatedConfig = getValidatedConfig();
  if (!validatedConfig) return;
  requestSessionStart(validatedConfig, true);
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
  const { soundEnabled, ttsEnabled, ttsVoice } = config;
  return { ...routine, soundEnabled, ttsEnabled, ttsVoice, soundTheme: storage.soundTheme.value };
}

function startRecommendedSession(sessionConfig: BreathingConfig) {
  requestSessionStart(withCurrentAudio(sessionConfig));
}

function handleRecommendedAdjust(sessionConfig: BreathingConfig) {
  replaceConfig(withCurrentAudio(sessionConfig));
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
  currentSetData = null;
  clearNotes();
  pendingSet.value = null;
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
  if (resumeAfterStopConfirmation) {
    pauseSession();
    // Pausing first catches up any boundary crossed since the last tick.
    if (isComplete.value || pendingSet.value) return;
    resumeAfterStopConfirmation = timer.isPaused.value;
  }
  showStopConfirmation.value = true;
}

function dismissStopConfirmation() {
  showStopConfirmation.value = false;
  if (resumeAfterStopConfirmation) resumeSession();
  resumeAfterStopConfirmation = false;
}

function recordHold(type: 'INHALE' | 'EXHALE', actualDuration: number) {
  const first = timer.isFirstExtendedHold.value;
  const mode = first ? config.extendedHoldMode : config.secondExtendedHoldMode;
  const duration = first ? config.extendedHoldDuration : config.secondExtendedHoldDuration;
  return {
    type,
    mode,
    targetDuration: mode === 'TIMED' ? duration : undefined,
    actualDuration,
    completedAt: new Date(),
  };
}

function persistPartialSetProgress() {
  if (!currentSession.value || !currentSetData || currentSetData.completedAt) return;
  // A failed save can be followed by Resume. Keep the partial hold off the running set.
  const snapshot = { ...currentSetData };
  const phase = activePhase.value;
  if (phase === 'EXTENDED_INHALE_HOLD' || phase === 'EXTENDED_EXHALE_HOLD') {
    snapshot.partialHold = recordHold(
      phase === 'EXTENDED_INHALE_HOLD' ? 'INHALE' : 'EXHALE',
      timer.extendedHoldElapsed.value
    );
  }
  persistSetProgress(currentSession.value.id!, snapshot);
}

function leavePartialSession() {
  showNotification.value = false;
  if (currentSession.value?.id) storage.releaseSession(currentSession.value.id);
  stopExercise();
}

function exitWithoutSavingSession() {
  resumeAfterStopConfirmation = false;
  showStopConfirmation.value = false;

  const id = currentSession.value?.id;
  if (id) {
    try {
      // A different window may already have removed this record.
      if (!storage.deleteSession(id)) storage.releaseSession(id);
    } catch {
      if (completionSaveFailed.value) {
        leavePartialSession();
        notify('The session could not be deleted. A partial record may remain in your Journal.', 'error');
      } else {
        notify(
          'This session could not be deleted. If you leave, a partial record may remain in your Journal.',
          'discard-failed'
        );
      }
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
      persistPendingSet(id);
      persistPartialSetProgress();
      requireSavedSession(storage.cancelSession(id));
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

function beginSet(setNumber: number) {
  currentSetData = { setNumber, completedRepetitions: 0, extendedHolds: [], startedAt: new Date() };
}

function startNextSet() {
  beginSet(timer.currentSet.value + 1);
  soundService.setEnabled(sessionMetronomeEnabled.value);
  timer.nextSet();
}

// Ends an open or unfinished routine between sets, or retries a completion that could not be saved.
function finishSession() {
  const id = currentSession.value?.id;
  if (id && completionSaveFailed.value) finalizeCompletedSession(id);
  else timer.finish();
}

function leaveWithoutSavingNotes() {
  clearTimeout(saveNotesTimeout);
  notesError.value = '';
  stopExercise();
}

function resetExercise() {
  if (completionSaveFailed.value) {
    finishSession();
    return;
  }
  void saveNotes(true);
}

function applyConfigAndClose() {
  const validatedConfig = getValidatedConfig();
  if (!validatedConfig) return;
  Object.assign(config, validatedConfig);
  if (persistCurrentConfig()) showConfigModal.value = false;
}

function saveConfig() {
  const validatedConfig = getValidatedConfig();
  if (!validatedConfig) return;

  if (!configName.value.trim()) {
    notify('Give your routine a name first.', 'warning');
    return;
  }

  const draft = { ...validatedConfig, name: configName.value.trim() };
  const existingConfig = storage.getAllConfigs().find((c) => c.name.toLowerCase() === draft.name.toLowerCase());

  if (editingPresetId.value && editingOriginal) {
    if (existingConfig && existingConfig.id !== editingPresetId.value) {
      notify('Another routine already uses this name. Choose a different one.', 'warning');
      return;
    }
    savePreset(draft, editingOriginal);
    return;
  }

  if (existingConfig) {
    overwrite.value = { original: existingConfig, draft };
    return;
  }

  savePreset(draft);
}

function confirmOverwrite() {
  const pending = overwrite.value;
  overwrite.value = null;
  if (pending) savePreset(pending.draft, pending.original);
}

function savePreset(draft: BreathingConfig, original?: BreathingConfig) {
  try {
    const input = CreateBreathingConfigSchema.parse(draft);
    const saved = original?.id ? storage.updateConfig(original.id, input, original) : storage.createConfig(input);
    if (original && !saved) {
      // Leave the editor active so newer settings from another window cannot replace this draft.
      editingPresetId.value = original.id;
      editingOriginal = undefined;
      notify(
        'This routine changed or was deleted in another window. Save under a new name or reopen the routine.',
        'error'
      );
      return;
    }
    // Sessions from here on belong to the preset that now holds these settings.
    if (saved) {
      if (editingPresetId.value) {
        editingPresetId.value = saved.id;
        editingOriginal = saved;
      }
      const { id, name, createdAt, updatedAt } = saved;
      Object.assign(config, { id, name, createdAt, updatedAt });
    }
    confirmSaved('Saved to Routines');
  } catch {
    if (original) editingPresetId.value = original.id;
    notify('Your routine could not be saved. Please try again.', 'error');
  }
}

function clearNotes() {
  sessionNotes.value = '';
  savedNotes.value = '';
}

// Journal edits and Practice saves share a lock. On pagehide the browser can
// suspend the page immediately, so the lifecycle handlers still flush synchronously.
async function saveNotes(leave = false) {
  clearTimeout(saveNotesTimeout);
  const id = currentSession.value?.id;
  if (!id || sessionNotes.value.trim() === savedNotes.value) {
    if (leave) stopExercise();
    return;
  }
  try {
    await storage.withJournalWrite(() => {
      if (currentSession.value?.id !== id || storage.practiceResetVersion.value !== initialPracticeResetVersion) return;
      if (persistSessionNotes() && leave) stopExercise();
    });
  } catch {
    notesError.value = 'Your notes could not be saved. Try again, or leave without saving.';
  }
}

// Shows a failed write next to the notes and returns false, so the typed text stays on screen.
function persistSessionNotes(): boolean {
  clearTimeout(saveNotesTimeout);
  notesError.value = '';
  if (storage.practiceResetVersion.value !== initialPracticeResetVersion) return true;
  const id = currentSession.value?.id;
  const notes = sessionNotes.value.trim();
  if (!id || notes === savedNotes.value) return true;
  try {
    if (!storage.updateSession(id, { notes: notes || undefined }, savedNotes.value)) {
      notesError.value = 'This session changed in another window. Copy your notes before leaving.';
      return false;
    }
    savedNotes.value = notes;
    return true;
  } catch {
    notesError.value = 'Your notes could not be saved. Try again, or leave without saving.';
    return false;
  }
}

async function refreshVoices() {
  loadingVoices.value = true;
  try {
    const voices = await ttsService.loadVoices();
    ttsVoices.value = voices;
    const hasDeviceVoices = voices.some((voice) => !voice.voiceURI.startsWith('kokoro:'));
    if (config.ttsVoice && hasDeviceVoices && !voices.some((v) => v.voiceURI === config.ttsVoice)) {
      config.ttsVoice = undefined;
    }
    selectDefaultVoice();
  } finally {
    loadingVoices.value = false;
  }
}

function selectDefaultVoice() {
  if (!config.ttsEnabled || config.ttsVoice) return;
  const voices = ttsVoices.value;
  config.ttsVoice = (voices.find((voice) => voice.lang?.toLowerCase().startsWith('en')) ?? voices[0])?.voiceURI;
}

watch([() => config.ttsEnabled, () => config.ttsVoice], selectDefaultVoice);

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
