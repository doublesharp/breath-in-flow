# Changelog

## 0.3.2

- Repeating a routine keeps the hold length you saved, including fractions of a second. Stopping just after a breath or hold ends now counts the completed work.
- If a session cannot be saved, you can retry or leave the completion screen. A failed start keeps your check-in ready to submit again.
- Backup and restore stop if the app cannot read your saved data. While a restore or erase is in progress, other windows cannot save over it.
- The Journal keeps pending saves and deletions from running after you dismiss a confirmation. Changes from another window no longer switch the routine being saved.
- Pulse checks recover more reliably when a camera or motion sensor is interrupted. The guide and charts handle interrupted readings and gaps more consistently.

## 0.3.1

- On Android, the tabs and Practice settings buttons stay clear of the system navigation buttons, including when you turn your phone sideways.
- If you're upgrading from the Android preview in 0.3.0, export a backup from Settings and save it outside the app before uninstalling. The GitHub APK now uses a dedicated signing key. Restore your backup in Settings after installing.
- The Journal keeps the time you spent in an unfinished hold separate from completed holds and sets. If a save fails between sets, you can retry without recording the set twice.
- Opening another window leaves a live practice running. The app protects newer notes and routine edits made in another window.
- Pulse measurements now use sensor timestamps and keep gaps in a reading out of beat-to-beat comparisons. Guided trials wait for a pulse before starting the timer and compare only ratings available in every trial.
- Turning off update checks cancels pending checks across windows. Canceling reminders clears delivered notifications too.

## 0.3.0

- App Store and Google Play builds update through their store and leave out the GitHub update checks and download links.
- The Practice artwork reaches the top of the screen on iPhone with its birds clear of the app's name, and the clock and battery icons stay readable over light and dark screens and behind dialogs. Android phones show the app's green behind their system bars.
- Turning a phone sideways keeps text and controls clear of the camera housing, and Start practice and the buttons under it stay above the tab bar. Turning an iPhone back no longer leaves a green strip or pushes the page down.
- Buttons no longer look pressed after a tap turns them off on touch screens, a tap no longer leaves an outline on the next control, and a button you can't use yet looks dimmed.
- The breathing circle opens fully as a practice ends, and the page shows your time, breaths, sets, and longest hold, with one place for notes that save themselves as you type. A practice you finish by hand between sets ends on the same page.
- Check-ins name both ends of the comfort scale and the feeling you choose.
- Stopping early offers to save, keep practicing, or discard in plain words, and short messages confirm a save without waiting for a tap.
- Practice settings group the rhythm, sound, extended holds, and sets, with one kind of switch and larger step buttons. A timed hold starts at 15 seconds, and a new routine asks for its own name.
- Every screen uses the same names for the same things: routines, breaths, beat, and the tabs themselves. Help is shorter and follows those names.
- Settings has its own button at the top for backups, your goal, reminders, privacy, and erasing your data. Every Help topic now fits on screen, with new ones for Routines and the Journal, and both screens give their text more room when you turn a phone sideways.
- A Sound button under Start practice opens the sound and voice settings, and a crossed-out timer hides the countdown during a practice. On tablets and computers, the buttons at the top of a practice show their names.
- Buttons and fields have clearer outlines, countdown numbers are bolder, and the words inside the breathing circle stay clear of it on every screen.
- The field you type in stays in view above the keyboard on phones and tablets, upright or sideways, and the tab bar makes room for it. On iPhone, dialogs end above the keyboard too. Return closes the keyboard, number fields open a number pad, and searching no longer zooms the page.
- A page keeps its place behind a dialog, however you scroll or drag. On Android and computers, a dialog now blurs the page behind it, as it does on iPhone.
- The tab bar and dialog buttons stay fully in view on narrow Android phones once you have Morning Readiness results.
- On iPhone, Practice shows everything you need to start without scrolling, pages scroll behind a clean status bar, reminder times stay clear of the button beside them, and a check-in's buttons stay still while it opens.
- On a wide foldable, Practice puts its artwork beside the controls, so everything fits on one screen. On tablets, the artwork shows the lake in full, and Practice no longer scrolls on an iPad when it already fits.
- Folding or unfolding a phone during a practice keeps the practice running, and a pulse reading says so when another app takes the camera in split screen.
- Horizon view fills the screen when you turn your phone sideways, with the controls along the water, and every session control stays in view on small phones.
- Set breaks show one rest countdown and which set comes next. On a computer, Space pauses and resumes the guide.
- Routines with fast breathing or long holds show a short safety note, and Cyclic Hyperventilation explains its technique and precautions. How to use scrolls its routine into view.
- When camera or motion access is off, the message names the right place to turn it on for iPhone, Android, desktop, or your browser.
- A session now pauses where the guide stopped when your computer or phone sleeps, instead of finishing on its own and recording the sleep as a breath hold. A guided assessment trial goes back to its setup step.
- With the app open in two windows, notes you type in one never replace newer notes from the other, a practice still saves in full after the Journal is cleared elsewhere, and each setting keeps its latest choice. Erasing your data or restoring a backup in one window starts the others over too.
- Practice time now includes the breath you take between two holds.
- A backup can hold years of daily pulse readings, four times as much as before, and needs less memory to export and restore. If a file can't be restored, the message says why.
- The iPhone app needs iOS 16.4 or later. An Android phone whose WebView is too old now explains how to update it.
- The Android launch logo keeps its shape, the app icon fits inside round launcher icons, and Android 13 and later can tint it to match your wallpaper.
- The Journal lists each session in a short row with its time, longest hold, how it felt, and your words. Tap one to see it in full, write notes that save when you close it, practice it again, or delete it.
- Closing a dialog on iPhone or in Safari returns VoiceOver to the control that opened it. Screen readers say which routine or reminder a button belongs to.
- The Journal opens as quickly as the other tabs.
- A new Journal starts with a button to your first practice, and search appears once there are enough sessions to need it.
- Analytics matches the Journal's light design. Choose 4, 8, or 12 weeks or a year for both charts, read each week's count on its bar, and follow inhale and exhale holds on separate lines.
- Weekly averages in Analytics start from your first session, and the hold chart counts only the sessions that include a hold.
- A routine starred or a setting changed in one browser tab carries over to your other open tabs.
- Pulse Variability has a clearer design. Pick a sensor and a reading from one list, see the latest value above each trend, and tap a trend to read any point. Dates follow your device's day and month order.
- On a computer, Pulse Variability offers the camera alone, with steps for bright light instead of a flash, and a breathing response assessment starts without a sensor.
- Open a saved pulse result to see its full analysis, edit its notes, or delete it.
- When a pulse reading stops early, the reason stays in view with ways to try again. A reading ends at once when a sensor fails. With the camera and chest sensors together, the signal level now drops when both lose your pulse.
- Estimated Breathing Response shows your progress through its five trials and the time left in each, and its charts shade each inhale where it happened. Every step opens at its top and fits a phone held sideways, and the result lists how each rate felt and marks the best match. A trial that records your pulse says why it can't pause. If a trial loses its sensor, the breathing circle takes over and you rate that trial by how it felt.
- An assessment is saved as soon as you reach its result, with or without a routine. If it can't be saved, the page says so and lets you try again. Saving one as a routine updates the routine from your last assessment and leaves your other routines alone.
- On desktop, dropping a file on the window or following an outside link no longer replaces the app and ends your session.
- On desktop, the scrollbar matches the light screens.

## 0.2.1

- Sunrise icons and matching dialogs carry the new design through Practice, Help, Routines, Journal, and Pulse. Dialogs scroll on short screens.
- Choose a moonlit lake, a coastal sunrise, or a misty forest. Mix rain, ocean, or warm tones with your cues and opt into a three-second countdown.
- Start a three-minute practice or your first pinned routine from the app icon on supported devices. Set daily reminders in Help → Data or download a repeating calendar event.
- Search journal notes and routine names, edit notes, and opt into weekly reminders to export a backup.
- Star a built-in or saved routine to start it from Practice. Pinned built-in routines respect your beat and voice settings. The guide and countdown settings persist between sessions and travel with your backup.
- Help → Data shows the installed version and links to GitHub downloads. Optional daily update checks can retry after an offline start.
- GitHub download instructions distinguish the Mac and Windows builds and explain how to back up your journal before replacing an Android preview.

## 0.2.0

- Practice opens with your saved rhythm or a routine for your goal. Choose a duration in whole breaths, drag the curve to balance inhale and exhale, or try one breath without recording a session.
- Switch between a luminous breathing circle and the sunrise in Horizon view. Hide the countdown, pause, or adjust the beat and voice separately without leaving the session.
- The Journal shows your last seven days, optional feeling check-ins, and notes. Repeat a recorded rhythm or open Analytics for longer-term trends. Find saved and built-in presets under Routines.

- Practice keeps the screen awake in web browsers and the desktop app, moves the breathing circle smoothly between timer updates, and resumes audio after iOS interruptions such as phone calls, alarms, or Siri.
- Active sessions isolate the rest of the page, and Android Back closes open dialogs or sessions before switching tabs or exiting. Finished sessions offer **Leave without saving** if storage fails, and typed notes are saved automatically when leaving the completion screen.
- Practice settings label every control, explain invalid values in plain language, and show the Space/Enter release hint only on tolerance holds. Built-in routines no longer stay linked to the previous preset, and saving a preset updates the active practice name and link.
- Extended hold trends compare inhale and exhale holds separately, hold times round consistently to the nearest second across Practice, History, and Analytics, long histories open 50 sessions at a time without losing focus, and the history summary labels **Completed Sessions**.
- Camera pulse capture settles immediately at the current light level on startup, recovery, and filter updates, and times detected beats between camera frames for steadier heart-rate and RMSSD readings. Saved Lab measurements advance to algorithm version 3, and RMSSD and frequency trends compare only matching versions (explaining the split when older readings are present) while average pulse rate continues across versions.
- Pulse Variability measurements allow a longer acquiring window for slower resting pulses, plot beats at their exact detected times, scale live charts to the visible window, redraw charts on resize or rotation, use local dates for trends and streaks (including across daylight saving changes), and remember a dismissed assessment card.
- Lab measurements and Resonance Frequency assessments leave the page usable after closing, support Back/Cancel and editing ratings before saving, keep the selected guided mode when changing sensors, surface degraded-sensor and unscorable-trial notices clearly, and label sensor, warmup, note, and rating controls.
- Storage validates records before saving, enforces text length limits in inputs, reports failed saves or deletes cleanly, syncs changes across browser tabs, and focuses the existing desktop window instead of opening a second instance.
- Backups use the local date in filenames, stay downloadable long enough for browsers to finish saving, keep the confirmation dialog open until restore completes, and reload open Practice settings without overwriting restored data. Support messages include the app version on web and desktop.
- Switching tabs or Help topics scrolls to the top, keyboard focus reveals the hidden header, in-place dialogs isolate the background page, export/restore results announce to screen readers, and stale app updates offer a reload prompt instead of a blank tab.

## 0.1.1

- Turn the metronome and voice guidance on or off independently during Practice. Recommended routines use your current audio settings.
- Stop pauses the timer and cues while you decide whether to continue, save your progress, or exit.
- Metronome clicks are louder in the Woodblock, Water, Wind, and Chimes themes. The beat stays even through fractional phases, and a separate tone marks each phase change.
- Bundled voice cues skip leading silence and fit one-second breathing phases.
- Practice announces phase changes to screen readers. Sensor trials show the current phase, and the assessment setup offers **Test audio** before you position your phone.

## 0.1.0

See the [v0.1.0 release](https://github.com/doublesharp/breath-in-flow/releases/tag/v0.1.0) for downloads and release notes.
