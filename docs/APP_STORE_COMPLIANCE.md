# App Store and Google Play submission

Publish `packages/web/public/privacy.html` at `https://breathinflow.doublesharp.com/privacy.html` before entering either store’s privacy policy URL. Verify that it opens over HTTPS without a login and that the bundled copy opens from **Settings → Read the privacy policy**.

For a future store build, review the final privacy disclosures against the shipped settings. Daily local notifications request permission when someone sets a reminder. `pnpm build:ios` and `pnpm android:aab` leave out the optional GitHub release checks, because store copies update through their store. Confirm any external requests and the linked privacy policy match the build before submission.

## Store listing

Both stores can use this text.

| Field                     | Limit         | Text                                                                                                |
| ------------------------- | ------------- | --------------------------------------------------------------------------------------------------- |
| App name                  | 30 characters | Breath in Flow                                                                                      |
| Apple subtitle            | 30 characters | Guided breathing at your pace                                                                       |
| Play short description    | 80 characters | Guided breathing with visual, sound, and voice cues. Private and offline.                           |
| Apple keywords            | 100 bytes     | `breathwork,exercise,box,478,coherent,relax,stress,relief,hold,timer,pulse,diaphragm,journal,habit` |
| Category                  |               | Health & Fitness                                                                                    |
| Support and marketing URL |               | `https://breathinflow.doublesharp.com/`                                                             |
| Privacy policy URL        |               | `https://breathinflow.doublesharp.com/privacy.html`                                                 |

Use this for the description in both stores, which allow up to 4,000 characters:

```text
Breath in Flow guides each breath with a calm visual, a soft beat, and an optional voice. Pick a routine or shape your own rhythm, then follow along.

PRACTICE
• Start with Box Breathing, Coherent Breathing, 4-7-8 Relaxation, or an altitude-adapted 3-5-7.
• Set each inhale, hold, and exhale. Add timed or open-ended holds and as many sets as you like.
• Follow a ring of light, or watch the sun rise over a mountain lake, the coast, or a misty forest.
• Choose from five beat sounds, turn on voice guidance, and add rain, ocean, or warm tones.

JOURNAL
• Check in before and after, and keep a note about each session.
• See your week at a glance and follow your sessions and hold times over the months.

PULSE VARIABILITY (OPTIONAL)
• Estimate your pulse and heartbeat timing, and compare five breathing rates to find one that suits you.
• Camera checks use the rear camera and flash. Chest checks use the motion sensors. Guided breathing works without either.

PRIVATE AND OFFLINE
• No account, ads, or tracking. Your sessions, notes, and pulse results stay on your device.
• Practice without a connection, and export a backup whenever you like.

Breath in Flow is for general wellness and relaxation. It is not a medical device and does not diagnose, treat, cure, or prevent any medical condition. Consult a healthcare professional for medical advice, diagnosis, or treatment.
```

Google Play requires the sentence about the camera and motion sensors and the closing notice, so keep both when editing. [Google Play’s health policy](https://support.google.com/googleplay/android-developer/answer/16679511) · [App Store name, subtitle, and keywords](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information)

### Store images

Show the app itself, without device frames or added text. Keep the images in `store-images/`, which Git ignores and a full build leaves in place.

| Store       | Image                                | Size in pixels                        | Count   |
| ----------- | ------------------------------------ | ------------------------------------- | ------- |
| App Store   | iPhone, medium display               | 1206 × 2622                           | 1 to 10 |
| App Store   | iPhone, large display                | 1320 × 2868                           | 1 to 10 |
| App Store   | iPad, 13-inch                        | 2064 × 2752                           | 1 to 10 |
| Google Play | App icon                             | 512 × 512, 32-bit PNG                 | 1       |
| Google Play | Feature graphic                      | 1024 × 500                            | 1       |
| Google Play | Phone                                | 1080 × 1920                           | 2 to 8  |
| Google Play | Tablet                               | 1440 × 2560                           | 4 to 8  |
| Google Play | Foldable, square inner screen        | 1:1, each side 960 to 3840            | 1 to 6  |
| Google Play | Foldable, wide inner screen          | 4:3 landscape, each side 960 to 3840  | 1 to 6  |
| Google Play | Foldable, outer screen of a wide one | 10:16 portrait, each side 960 to 3840 | 1 to 6  |

Everything but Google Play’s icon must have no transparency. App Store Connect needs the medium iPhone and 13-inch iPad images. Google Play needs at least three foldable images from April 2027. Apple needs iPhone Duo images from April 2027 for a build made with the iOS 27.1 SDK or later. [App Store screenshot sizes](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications) · [Google Play preview assets](https://support.google.com/googleplay/android-developer/answer/9866151)

On an iPhone 17, iPhone 17 Pro Max, or 13-inch iPad simulator, `xcrun simctl io booted screenshot --type=jpeg image.jpg` saves the exact size without the transparency channel a PNG would have. On the iPad, first choose **Settings → Multitasking & Gestures → Full Screen Apps** to hide the window's resize handle. On an Android emulator, set the shape first, then capture and restore it:

```sh
adb shell wm size 1080x1920 && adb shell wm density 360
adb exec-out screencap -p > phone.png
adb shell wm size reset && adb shell wm density reset
```

## Apple App Store Connect

1. Under **App Privacy**, set the privacy policy URL and select **No, we do not collect data from this app**. The product page should show **Data Not Collected**. Verify the release build and all bundled SDKs before publishing the answers. [Apple’s App Privacy setup](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/)
2. Archive the App target in Xcode. Confirm that `PrivacyInfo.xcprivacy` is at the root of `App.app`, and generate the archive’s privacy report in Organizer. The app manifest declares no tracking or collected data and lists User Defaults (`CA92.1`), File Timestamp (`C617.1`), and Disk Space (`E174.1`). Verify the bundled SDK manifests, including Capacitor. [Apple’s manifest guidance](https://developer.apple.com/documentation/bundleresources/adding-a-privacy-manifest-to-your-app-or-third-party-sdk) · [Apple’s SDK requirements](https://developer.apple.com/support/third-party-SDK-requirements/)
3. Under export compliance, verify that the uploaded build uses no non-exempt encryption. `Info.plist` declares `ITSAppUsesNonExemptEncryption = NO`. Review any encryption changes and destination-specific requirements before answering. [Apple’s export compliance guidance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance)
4. Under **App Information → Age Ratings → Set Up Age Ratings**, disclose **Health or Wellness Topics** for the guided routines and educational content. Answer the remaining questions based on the submitted build and use **Not Applicable** under **Age Categories and Override** for a general-audience submission. Confirm the resulting regional ratings before saving. [Apple’s age rating setup](https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating) · [Age rating definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions)
5. Under **General → App Compliance → Regulated Medical Devices**, choose **Declare Regulated Medical Device**, answer **No**, and save. Apple asks this of Health & Fitness apps sold in the US, the UK, or the EU, and only an Account Holder or Admin can answer. [Apple’s medical device declaration](https://developer.apple.com/help/app-store-connect/manage-app-information/declare-regulated-medical-device-status)
6. Open the release version’s **App Review Information**. Provide the reviewer contact details, leave sign-in requirements off, and paste the notes below.

> Breath in Flow provides guided breathing for general wellness and relaxation. Pulse Variability is optional and estimates pulse and heartbeat timing on-device for personal trends. Breath in Flow is not a medical device and does not diagnose, treat, cure, or prevent any medical condition. No account is required.
>
> Practice works without hardware permissions. Choose a starting goal, open Practice, tap Start practice, and skip the optional check-in. Try Pause and Resume. To test the optional sensor flow, open Pulse Variability, select Camera, and tap Quick Check. The preparation screen and Cancel work without a sensor. To verify the unavailable-sensor path, tap Start and decline camera access, or try it on a device without a supported camera. Practice remains available. A live pulse result requires a compatible sensor and a usable signal. On a supported phone, allow access and follow the on-screen instructions.
>
> Privacy, safety, backup, and local data deletion are in Settings, behind the gear at the top.

## Google Play Console

1. Under **Policy → App content**, enter the public privacy policy URL and complete **Data safety**. For this local-only build, select **No** when asked whether it collects or shares required user data types. Local sensor processing stays on-device. Backup sharing and feedback depend on explicit user actions and the user chooses the destination. Verify the release’s bundled SDKs and any separately shipped variants before submitting a single disclosure for the app. [Google Play Data safety guidance](https://support.google.com/googleplay/android-developer/answer/10787469)
2. Under **App content → Health apps**, declare **Stress Management, Relaxation, Mental Acuity** for guided breathing and **Activity and Fitness** for optional pulse and practice tracking. Use the copy below as the feature description. [Google Play’s Health apps form](https://support.google.com/googleplay/android-developer/answer/14738291)
3. Complete **Target audience and content** and the **Content rating** questionnaire from the actual listing and app. In **App access**, state that features are available without a login and include the Practice and Pulse Variability test steps above.
4. Check the merged release manifest or Play’s device catalog. The camera, camera autofocus, flash, and accelerometer are optional features. Review the camera permission and confirm that devices without those features can install the app. [Android hardware feature filtering](https://developer.android.com/guide/topics/manifest/uses-feature-element)
5. From April 2027, Google Play accepts an app or update only if it adapts to foldables. Run the foldable check below before each release. [Google’s adaptive quality guidelines](https://developer.android.com/docs/quality-guidelines/adaptive-app-quality/tier-3)

> Breath in Flow offers guided breathing for general wellness and relaxation. Optional Pulse Variability checks estimate pulse and heartbeat timing on your device for personal trend tracking. Breath in Flow is not a medical device and does not diagnose, treat, cure, or prevent any medical condition. Consult a healthcare professional for medical advice, diagnosis, or treatment.

### Build a signed Android App Bundle

Use the registered upload key for an existing Play listing. For a new listing, generate an upload key with the JDK and keep the keystore and passwords in secure storage. Set up Play App Signing when creating the first release. [Android app signing](https://developer.android.com/studio/publish/app-signing.html)

```sh
keytool -genkeypair -v -keystore /absolute/secure/path/breath-in-flow-upload.jks \
  -storetype JKS -alias breath-in-flow-upload -keyalg RSA -keysize 2048 -validity 10000
```

Populate the ignored file `packages/web/android/keystore.properties` with these four fields:

```properties
storeFile=/absolute/secure/path/breath-in-flow-upload.jks
storePassword=YOUR_KEYSTORE_PASSWORD
keyAlias=breath-in-flow-upload
keyPassword=YOUR_KEY_PASSWORD
```

Alternatively, set `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD` in the build environment through your secret store. Gradle prefers a complete environment set over the properties file. With neither set complete, the bundle build stops and debug builds use the usual debug key.

Install the workspace dependencies and configure the Android SDK and JDK. The version name and code come from the [release version](../CONTRIBUTING.md#release-versions), and Play requires each upload to raise it. Run from the repository root:

```sh
pnpm android:aab
jarsigner -verify -verbose -certs dist/android/breath-in-flow-*.aab
```

The build stops if the bundle is unsigned. Confirm that the signer matches the upload certificate registered in Play Console. Upload the `.aab` to an internal testing release first. [Android command-line builds](https://developer.android.com/build/building-cmdline)

## Physical-device QA

- [ ] On an iPhone and an Android phone, install the actual TestFlight and Play internal builds. Launch offline, choose a goal, run Practice, and find the completed session in Journal.
- [ ] Start a practice with the beat and voice guidance on, press Home or lock the phone, and reopen. Confirm that timing and cues paused and that the session resumes only when you tap Resume. Repeat from a session already paused.
- [ ] Save a routine. Use **Routines → Edit**, change the timing and name, and save. Confirm the original entry updates. Try **Use these settings** separately and confirm the saved routine stays as it was.
- [ ] In Pulse Variability, decline camera and motion access, confirm the explanation and recovery controls, and return to Practice. On supporting hardware, grant access and run a Quick Check. Confirm the camera and torch turn off after completion and cancellation, and revoke access through system settings before testing again.
- [ ] From **Settings**, open the privacy policy offline and return to the app. Check the hosted policy separately from a clean browser. Use VoiceOver and TalkBack to navigate the policy link and confirm that the erase dialog starts on Cancel.
- [ ] Create test sessions, a routine, a pulse reading, and preferences. Export a backup, cancel one erase attempt, then confirm it. Check the success message, empty Journal, Routines, and Pulse Variability results, and reset preferences after relaunch. Restore the backup and check that the app remains usable.
- [ ] On a foldable, or the emulator’s two **Foldable** profiles, fold and unfold during a practice. Confirm that the breath count and countdown carry on and that every control stays in view. Repeat with a half-written note, in split screen, and with the phone turned sideways. During a camera reading, open the camera in the other half of a split screen and confirm that the reading stops with an explanation.
- [ ] Type in a search, a number field, a routine name, and a note, upright and sideways. Confirm that the field stays in view above the keyboard and that Return closes the keyboard, except in a note.
- [ ] At a narrow device width and with large system text, check the routine controls, Settings, and erase confirmation for wrapping, touch targets, and scrolling.
