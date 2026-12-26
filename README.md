<p align="center">
  <img src="packages/web/assets/icon.svg" width="112" height="112" alt="Breath in Flow logo" />
</p>

<h1 align="center">Breath in Flow</h1>
<p align="center"><strong>Find your breathing rhythm.</strong></p>
<p align="center">Guided breathing routines, hold tracking, and optional pulse variability checks on phone, desktop, or browser.</p>
<p align="center">
  <strong><a href="https://github.com/doublesharp/breath-in-flow/releases/latest">Download the latest release</a></strong> ·
  <a href="https://breathinflow.doublesharp.com/">Try three breaths</a> ·
  <a href="#install">Install</a> ·
  <a href="#get-started">Get started</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="#app-store-and-privacy">Privacy &amp; store readiness</a> ·
  <a href="#develop-and-contribute">Contribute</a>
</p>

Take a structured breathing break while Breath in Flow handles the pace, holds, and sets. Pick a guided routine or tune every phase to match your comfort, altitude, and goals. Practice works offline. Your sessions stay on your device.

<p align="center">
  <img src="packages/web/src/assets/alpine-dawn.webp" width="360" alt="Sunrise over the mountain lake on the Practice screen" />
</p>

## Install

Open the [latest GitHub release](https://github.com/doublesharp/breath-in-flow/releases/latest) and expand **Assets**. Choose the file for your device. The source code archives are for developers.

| Device                 | Download                                   | Installation                                                                                   |
| ---------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Mac with Apple silicon | `…-arm64.dmg`                              | Open the disk image and drag Breath in Flow into Applications.                                 |
| Mac with Intel         | The `.dmg` without `arm64`                 | Open the disk image and drag Breath in Flow into Applications.                                 |
| Windows                | `Breath.in.Flow.Setup.…exe`                | Open the installer. For a portable copy, choose the `.exe` without `Setup`.                    |
| Linux on x86-64        | `.AppImage` or `.deb`                      | Allow the AppImage to run as a program, or open the Debian package in your software installer. |
| Android                | `.apk`                                     | Open the APK on your phone and follow the Android installation prompt.                         |
| iPhone or iPad         | [Build with Xcode](#iphone-and-ipad-xcode) | A Mac and an Apple account are required.                                                       |

These are custom builds distributed through GitHub. macOS and Windows may warn about an unverified developer. On a Mac, **About This Mac** shows whether you have an Apple chip or an Intel processor.

**Before replacing an Android preview**, export a backup from **Settings**, or from **Help → Data** in version 0.2.1 and earlier. Save the file outside the app and confirm you can find it. Preview builds can have different signing keys. If Android requires you to uninstall the previous build, uninstalling erases its data. After installing, use **Settings → Restore backup** before starting a new session.

To check for a new version, open **Settings → App updates**. Automatic checks are optional. Downloads and installation are always your choice.

## What it does

- **Start quickly with guided routines.** Built-in routines cover Box Breathing, Coherent Breathing, 4-7-8 Relaxation, Altitude Adapted 3-5-7, Stress Relief, and Diaphragm Resistance Training. Star a routine to pin it to Practice, or save and edit your own.
- **Follow visual, sound, and voice cues.** An expanding breathing guide, five beat sounds, and offline voice guidance help you follow each phase. Screen readers announce phase changes. Active sessions pause automatically if you switch away on iOS or Android.
- **Customize every phase and hold.** Adjust inhale, hold, exhale, and rest timings, add one or two extended holds that are timed or run at your pace, and choose how many sets to practice.
- **Track progress locally.** Journal records completed sets, full breathing patterns, extended holds, notes, and optional before-and-after feeling check-ins. Analytics charts weekly sessions and hold-time trends across completed sessions.
- **Explore Pulse Variability (optional).** Measure seated pulse variability using your phone's camera or chest motion sensors, or run a five-rate breathing response assessment to suggest a comfortable practice cadence.
- **Own your data.** Breath in Flow requires no account and sends no telemetry. Export a local JSON backup, restore on a new device, or erase all local data in one step from **Settings**.

## Get started

1. Choose a starting goal during onboarding and open **Practice**.
2. Pick a duration, choose a routine from **Routines**, or open **Adjust rhythm**. Drag the peak to balance inhale and exhale. Choose **Try one breath** to preview the timing and sound without saving a session.
3. Tap **Start practice** and follow the guide. On a computer, press **Space** or **Enter** to end a hold that runs at your pace.
4. Tap the mountain for **Horizon view** or the crossed-out timer to hide the countdown. The app remembers your guide and countdown choices. Switch **Beat** and **Voice** on or off independently. Tap **Stop** to pause while you decide whether to continue, save your progress, or exit.

When starting a breathing response assessment in **Pulse Variability**, tap **Test audio** before positioning your phone. The trial screen shows the current breathing phase.

Star a routine to pin it to Practice. On supported devices, long-press the app icon to start a three-minute rhythm or the first pinned routine. Both shortcuts use the three-minute rhythm until you pin a routine.

Choose a landscape and optional three-second countdown under **Adjust rhythm**. In **Sound & voice**, mix rain, ocean, or warm tones with your cues. For daily reminders, open **Settings**. On desktop or web, open the downloaded event in your calendar.

Search notes or routine names, edit notes, and repeat a past rhythm in **Journal**. Find trends in **Journal → Analytics** and backup, restore, privacy, and data-erasure tools in **Settings**.

## App Store and privacy

Breath in Flow is designed for general wellness and relaxation. It is not a medical device and is not intended to diagnose, treat, cure, or prevent any medical condition. Never practice breath holds in water, while driving, or if you feel dizzy.

- Standalone privacy policy page: [packages/web/public/privacy.html](packages/web/public/privacy.html)
- Apple App Store and Google Play submission checklist, privacy manifest details, and signing setup: [docs/APP_STORE_COMPLIANCE.md](docs/APP_STORE_COMPLIANCE.md)

## Website

Visit [Breath in Flow](https://breathinflow.doublesharp.com/) to try the breathing guide and find a download for your device. To build the site locally, run `node scripts/build-site.mjs`. See the [hosting guide](docs/deployment.md) for publishing instructions.

## Develop and contribute

Breath in Flow is a pnpm workspace built with Vue 3, TypeScript, Vite, TailwindCSS, Zod, Capacitor, and Electron. Shared packages contain the breathing timer state machine, schemas, and signal-processing utilities.

Use the Node.js and pnpm versions defined in [package.json](package.json) via Corepack:

```bash
git clone https://github.com/doublesharp/breath-in-flow.git
cd breath-in-flow
corepack enable
pnpm install
pnpm dev
```

Open **http://localhost:7080**. Installing dependencies generates the Prisma client, and `pnpm dev` builds the shared package before starting Vite.

### iPhone and iPad (Xcode)

GitHub Actions does not currently build signed iOS archives. Build and install on an iPhone or iPad from a Mac with Xcode and an Apple account after [setting up the project](#develop-and-contribute):

```bash
pnpm build:ios
pnpm --filter @breath-in-flow/web exec cap open ios
```

Connect your device, choose your team under **Signing &amp; Capabilities**, select your phone as the destination, and click **Run**. Enable **Developer Mode** on the phone if prompted. See [CONTRIBUTING.md#iphone](CONTRIBUTING.md#iphone) for signing details.

Run checks before opening a pull request against `main`:

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for mobile setup, Playwright end-to-end tests, platform builds, and workspace layout.
