#!/usr/bin/env bash

set -euo pipefail

SOURCE_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BUILD_SCRIPT_SOURCE="${BUILD_SCRIPT_UNDER_TEST:-$SOURCE_ROOT/scripts/build.sh}"
TEST_TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/breath in flow-build-test.XXXXXX")"

completed=
cleanup() {
  rm -rf "$TEST_TMP_ROOT"
  # Bash 3.2 on macOS exits 0 after an unset variable, so a crash would look like a pass.
  [[ -n "$completed" ]] || exit 1
}
trap cleanup EXIT

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

create_fixture() {
  local fixture_name="$1"
  local root_version="$2"
  local web_version="$3"
  local fixture_root="$TEST_TMP_ROOT/$fixture_name"

  mkdir -p \
    "$fixture_root/scripts" \
    "$fixture_root/packages/web/android/app/src/main/assets/public" \
    "$fixture_root/packages/web/android/app/build/outputs/apk/debug" \
    "$fixture_root/test-bin" \
    "$fixture_root/android-sdk"
  cp "$BUILD_SCRIPT_SOURCE" "$fixture_root/scripts/build.sh"
  chmod +x "$fixture_root/scripts/build.sh"

  printf '{"name":"fixture-root","version":"%s"}\n' "$root_version" > "$fixture_root/package.json"
  printf '{"name":"@fixture/web","version":"%s"}\n' "$web_version" > "$fixture_root/packages/web/package.json"

  cat > "$fixture_root/test-bin/pnpm" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail

fixture_root="$(cd "$(dirname "$0")/.." && pwd)"
printf '%s|%s\n' "$PWD" "$*" >> "$fixture_root/command.log"

if [[ "${1:-}" == "build" ]]; then
  mkdir -p "$fixture_root/packages/web/dist/assets"
  printf '<script type="module" src="/assets/current.js"></script>\n' \
    > "$fixture_root/packages/web/dist/index.html"
  if [[ "${VITE_DISTRIBUTION:-}" == store && "${BUILD_TEST_IGNORE_DISTRIBUTION:-0}" != 1 ]]; then
    printf 'store web bundle\n' > "$fixture_root/packages/web/dist/assets/current.js"
  else
    printf 'current web bundle checks api.github.com\n' > "$fixture_root/packages/web/dist/assets/current.js"
  fi
fi

if [[ "${1:-}" == "exec" && "${2:-}" == "cap" && "${3:-}" == "sync" && "${4:-}" == "android" ]]; then
  if [[ "${BUILD_TEST_STALE_NATIVE:-0}" != "1" ]]; then
    mkdir -p "$PWD/android/app/src/main/assets/public"
    cp -R "$PWD/dist/." "$PWD/android/app/src/main/assets/public/"
    printf 'generated bridge shim\n' > "$PWD/android/app/src/main/assets/public/cordova.js"
    printf 'generated plugin registry\n' > "$PWD/android/app/src/main/assets/public/cordova_plugins.js"
  fi
fi

if [[ "${1:-}" == "--filter" && "${2:-}" == "@breath-in-flow/shared" && "${3:-}" == "build" ]]; then
  touch "$fixture_root/shared-built"
fi

if [[ "${1:-}" == build:mac || "${1:-}" == build:win || "${1:-}" == build:linux ]]; then
  if [[ "${BUILD_TEST_REQUIRE_SHARED:-0}" == "1" && ! -f "$fixture_root/shared-built" ]]; then
    exit 1
  fi
fi

if [[ "${BUILD_TEST_ARTIFACTS:-absent}" == "present" && "${1:-}" == build:* ]]; then
  release_dir="$PWD/release/${BUILD_TEST_WEB_VERSION:?}"
  mkdir -p "$release_dir"
  touch "$release_dir/Breath in Flow-${BUILD_TEST_WEB_VERSION}-arm64.dmg"
  touch "$release_dir/Breath in Flow-${BUILD_TEST_WEB_VERSION}-arm64-mac.zip"
  touch "$release_dir/Breath in Flow-${BUILD_TEST_WEB_VERSION}.exe"
  touch "$release_dir/Breath in Flow-${BUILD_TEST_WEB_VERSION}.AppImage"
  touch "$release_dir/Breath in Flow-${BUILD_TEST_WEB_VERSION}.deb"
fi
STUB
  chmod +x "$fixture_root/test-bin/pnpm"

  cat > "$fixture_root/packages/web/android/gradlew" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail

fixture_root="$(cd "$(dirname "$0")/../../.." && pwd)"
printf '%s|%s\n' "$PWD" "$*" >> "$fixture_root/command.log"
variant=debug
if [[ "$1" == bundleRelease ]]; then
  [[ "$*" == *"-PrequireReleaseSigning=true"* ]] || exit 2
  mkdir -p "$PWD/app/build/outputs/bundle/release"
  printf 'bundle\n' > "$PWD/app/build/outputs/bundle/release/app-release.aab"
  exit
fi
if [[ "$1" == assembleRelease ]]; then
  [[ "$*" == *"-PrequireReleaseSigning=true"* ]] || exit 2
  variant=release
fi
mkdir -p "$PWD/app/build/outputs/apk/$variant"
printf '%s\n' "$variant" > "$PWD/app/build/outputs/apk/$variant/app-$variant.apk"
STUB
  chmod +x "$fixture_root/packages/web/android/gradlew"

  printf '%s\n' "$fixture_root"
}

run_mac_build() {
  local fixture_root="$1"
  local artifact_mode="$2"
  local web_version="$3"

  PATH="$fixture_root/test-bin:$PATH" \
    BUILD_TEST_ARTIFACTS="$artifact_mode" \
    BUILD_TEST_WEB_VERSION="$web_version" \
    "$fixture_root/scripts/build.sh" mac
}

run_android_build() {
  local fixture_root="$1"
  local stale_native="${2:-0}"
  local web_version="$3"

  PATH="$fixture_root/test-bin:$PATH" \
    ANDROID_HOME="$fixture_root/android-sdk" \
    BUILD_TEST_STALE_NATIVE="$stale_native" \
    "$fixture_root/scripts/build.sh" android
}

test_uses_web_package_version() {
  local fixture_root
  fixture_root="$(create_fixture version-source 9.9.9 1.2.3)"

  if ! run_mac_build "$fixture_root" present 1.2.3 >/dev/null 2>&1; then
    fail 'mac build should use packages/web/package.json when locating release artifacts'
  fi

  [[ -f "$fixture_root/dist/mac/Breath in Flow-1.2.3-arm64.dmg" ]] ||
    fail 'web package version was not used for the versioned macOS artifact'
}

test_missing_electron_artifact_fails() {
  local fixture_root
  fixture_root="$(create_fixture missing-artifact 1.2.3 1.2.3)"

  if run_mac_build "$fixture_root" absent 1.2.3 >/dev/null 2>&1; then
    fail 'mac build succeeded even though electron-builder produced no artifacts'
  fi
}

test_present_artifacts_are_copied() {
  local fixture_root
  fixture_root="$(create_fixture present-artifacts 1.2.3 1.2.3)"

  run_mac_build "$fixture_root" present 1.2.3 >/dev/null

  [[ -f "$fixture_root/dist/mac/Breath in Flow-1.2.3-arm64.dmg" ]] ||
    fail 'versioned DMG was not copied to dist/mac'
  [[ -f "$fixture_root/dist/mac/Breath in Flow-1.2.3-arm64-mac.zip" ]] ||
    fail 'versioned ZIP was not copied to dist/mac'
}

test_android_build_orders_and_versions_release_inputs() {
  local fixture_root
  fixture_root="$(create_fixture android-order 9.9.9 0.0.3)"
  local canonical_fixture_root
  canonical_fixture_root="$(cd "$fixture_root" && pwd)"

  run_android_build "$fixture_root" 0 0.0.3 >/dev/null

  [[ -f "$fixture_root/dist/android/breath-in-flow-0.0.3.apk" ]] ||
    fail 'versioned Android APK was not copied to dist/android'

  local first_command second_command third_command
  first_command="$(sed -n '1p' "$fixture_root/command.log")"
  second_command="$(sed -n '2p' "$fixture_root/command.log")"
  third_command="$(sed -n '3p' "$fixture_root/command.log")"
  [[ "$first_command" == "$canonical_fixture_root|build" ]] ||
    fail 'Android build did not invoke the deterministic root build first'
  [[ "$second_command" == "$canonical_fixture_root/packages/web|exec cap sync android" ]] ||
    fail 'Capacitor sync did not immediately follow the root build'
  [[ "$third_command" == *"assembleDebug "*"-PappVersionName=0.0.3 -PappVersionCode=3" ]] ||
    fail 'Gradle did not receive package-derived Android version metadata'
}

test_stable_android_requires_signing() {
  local fixture
  fixture="$(create_fixture stable-signing 0.0.3 0.0.3)"
  if PATH="$fixture/test-bin:$PATH" GITHUB_REF=refs/tags/v0.0.3 ANDROID_SIGNING_MODE=preview \
      ANDROID_KEYSTORE_BASE64='' GITHUB_OUTPUT="$fixture/output" \
      bash "$SOURCE_ROOT/scripts/build-github-android.sh" >"$fixture/check" 2>&1; then
    fail 'Stable tag accepted preview signing'
  fi
  grep -q 'Missing Android keystore' "$fixture/check" || fail 'Missing signing credentials should stop a stable release'
}

test_signed_android_build() {
  local fixture sdk
  fixture="$(create_fixture signed-android 0.0.3 0.0.3)"
  sdk="$fixture/android-sdk"
  mkdir -p "$sdk/build-tools/test"
  cat > "$sdk/build-tools/test/apksigner" <<'SIGNER'
#!/usr/bin/env bash
[[ "$1" == verify && "$(cat "$2")" == release && -z "${FAIL_SIGNATURE:-}" ]]
SIGNER
  chmod +x "$sdk/build-tools/test/apksigner"
  (
    export ANDROID_HOME="$sdk" PATH="$fixture/test-bin:$PATH"
    "$fixture/scripts/build.sh" android-release >/dev/null
    [[ "$(cat "$fixture/dist/android/breath-in-flow-0.0.3.apk")" == release ]] ||
      fail 'Signed build copied the wrong APK'
    if FAIL_SIGNATURE=1 "$fixture/scripts/build.sh" android-release >/dev/null 2>&1; then
      fail 'Invalid APK signature accepted'
    fi
  )
}

test_signed_play_bundle() {
  local fixture jdk
  fixture="$(create_fixture play-bundle 0.0.3 0.0.3)"
  jdk="$fixture/jdk"
  mkdir -p "$jdk/bin"
  # jarsigner exits successfully for an unsigned archive, so only its report counts.
  cat > "$jdk/bin/jarsigner" <<'SIGNER'
#!/usr/bin/env bash
[[ "$1" == -verify && "$(cat "$2")" == bundle ]] || exit 1
if [[ -n "${FAIL_SIGNATURE:-}" ]]; then echo 'jar is unsigned.'; else echo 'jar verified.'; fi
SIGNER
  chmod +x "$jdk/bin/jarsigner"
  (
    export ANDROID_HOME="$fixture/android-sdk" JAVA_HOME="$jdk" PATH="$fixture/test-bin:$PATH"
    "$fixture/scripts/build.sh" android >/dev/null
    "$fixture/scripts/build.sh" android-bundle >/dev/null
    [[ "$(cat "$fixture/dist/android/breath-in-flow-0.0.3.aab")" == bundle ]] ||
      fail 'Play bundle was not copied to dist/android'
    [[ -f "$fixture/dist/android/breath-in-flow-0.0.3.apk" ]] ||
      fail 'Building a Play bundle removed the APK'
    grep -q 'bundleRelease .*-PappVersionName=0\.0\.3 -PappVersionCode=3' "$fixture/command.log" ||
      fail 'Play bundle did not receive package-derived version metadata'
    if FAIL_SIGNATURE=1 "$fixture/scripts/build.sh" android-bundle >/dev/null 2>&1; then
      fail 'Unsigned Play bundle accepted'
    fi
    if BUILD_TEST_IGNORE_DISTRIBUTION=1 "$fixture/scripts/build.sh" android-bundle >/dev/null 2>&1; then
      fail 'Play bundle accepted a web build that checks GitHub for updates'
    fi
  )
}

test_android_build_rejects_stale_native_assets() {
  local fixture_root
  fixture_root="$(create_fixture android-stale-assets 9.9.9 0.0.3)"
  printf 'stale\n' > "$fixture_root/packages/web/android/app/src/main/assets/public/index.html"

  if run_android_build "$fixture_root" 1 0.0.3 >/dev/null 2>&1; then
    fail 'Android build succeeded with stale native web assets'
  fi

  if grep -q 'assembleDebug' "$fixture_root/command.log"; then
    fail 'Gradle ran before stale native assets were rejected'
  fi
}

test_workspace_build_orders_shared_before_web() {
  node - "$SOURCE_ROOT/package.json" <<'NODE'
const fs = require('node:fs');
const packageJson = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const build = packageJson.scripts?.build;
const shared = build?.indexOf('@breath-in-flow/shared');
const web = build?.indexOf('@breath-in-flow/web');
if (!Number.isInteger(shared) || shared < 0 || !Number.isInteger(web) || web < 0 || shared >= web) {
  throw new Error('root build must build shared before web');
}
NODE
}

test_desktop_builds_prepare_shared() {
  local platform fixture_root
  for platform in mac win linux; do
    fixture_root="$(create_fixture "desktop-$platform" 1.2.3 1.2.3)"
    if ! PATH="$fixture_root/test-bin:$PATH" \
      BUILD_TEST_REQUIRE_SHARED=1 BUILD_TEST_ARTIFACTS=present BUILD_TEST_WEB_VERSION=1.2.3 \
      "$fixture_root/scripts/build.sh" "$platform" >"$fixture_root/build.log" 2>&1; then
      fail "$platform build did not build shared before compiling the desktop app"
    fi
  done
}

test_electron_mode_selects_native_build() {
  cd "$SOURCE_ROOT/packages/web"
  BUILD_TARGET= pnpm exec node --input-type=module <<'NODE'
import assert from 'node:assert/strict';
import { loadConfigFromFile } from 'vite';

const { config } = await loadConfigFromFile({ command: 'build', mode: 'electron' });
assert.equal(config.base, './', 'Electron builds must resolve assets through file:// URLs');
assert.ok(config.plugins.flat(Infinity).some((plugin) => plugin?.name?.includes('electron')),
  'Electron mode must build the native entry points without shell environment assignments');
NODE
}

test_release_versions_match() {
  # Exercise the production site builder without touching an existing dist/ tree.
  local site_root="$TEST_TMP_ROOT/release-site"
  mkdir -p "$site_root/scripts"
  cp "$SOURCE_ROOT/scripts/build-site.mjs" "$site_root/scripts/"
  ln -s "$SOURCE_ROOT/site" "$site_root/site"
  ln -s "$SOURCE_ROOT/packages" "$site_root/packages"
  node "$site_root/scripts/build-site.mjs"
  node - "$SOURCE_ROOT" "$site_root" <<'NODE'
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const read = (name) => fs.readFileSync(path.join(process.argv[2], name), 'utf8');
const version = JSON.parse(read('packages/web/package.json')).version;
assert.match(version, /^\d+\.\d+\.\d+$/);
const site = fs.readFileSync(path.join(process.argv[3], 'dist/site/index.html'), 'utf8');
const labels = [...site.matchAll(/<span data-version>([^<]+)<\/span>/g)].map((match) => match[1]);
assert.deepEqual(labels, [`v${version}`, `v${version}`], 'Both website labels must match the release');
const files = [
  `Breath.in.Flow-${version}-arm64.dmg`, `Breath.in.Flow-${version}.dmg`,
  `Breath.in.Flow.Setup.${version}.exe`, `Breath.in.Flow.${version}.exe`,
  `breath-in-flow-${version}-x86_64.AppImage`, `breath-in-flow-${version}-amd64.deb`,
  `breath-in-flow-${version}.apk`,
];
const folder = path.join(process.argv[3], 'artifacts');
fs.mkdirSync(folder);
const check = () => spawnSync(process.execPath,
  [path.join(process.argv[3], 'scripts/build-site.mjs'), '--check-installers', folder], { encoding: 'utf8' });
for (const file of files) {
  assert.ok(site.includes(`/releases/download/v${version}/${file}`), `No static URL for ${file}`);
  // electron-builder uses spaces on disk before the GitHub upload.
  const built = file.replace('Breath.in.Flow.Setup.', 'Breath in Flow Setup ')
    .replace('Breath.in.Flow.', 'Breath in Flow ').replace('Breath.in.Flow-', 'Breath in Flow-');
  fs.writeFileSync(path.join(folder, built), 'installer');
}
const first = check();
assert.equal(first.status, 0, first.stderr);
assert.deepEqual(fs.readdirSync(folder).sort(), [...files].sort());
assert.equal(check().status, 0);
fs.truncateSync(path.join(folder, files[1]));
assert.notEqual(check().status, 0);
fs.unlinkSync(path.join(folder, files[1]));
assert.notEqual(check().status, 0);
const metadata = (tag) => spawnSync(process.execPath,
  [path.join(process.argv[2], 'scripts/release-metadata.mjs'), tag], { encoding: 'utf8' });
for (const suffix of ['', '-preview', '-beta.2', '-rc.1']) {
  const result = metadata(`v${version}${suffix}`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, `asset_version=${version}\nprerelease=${Boolean(suffix)}\n`);
}
for (const tag of [`v${version}-`, `v${version}.1`, `v1${version}`]) {
  assert.notEqual(metadata(tag).status, 0, `Unexpectedly accepted ${tag}`);
}
const [major, minor, patch] = version.split('.').map(Number);
const buildNumber = String(major * 10000 + minor * 100 + patch);
assert.equal(JSON.parse(read('package.json')).version, version, 'Root and app versions differ');
assert.equal(read('packages/shared/src/config.ts').match(/version:\s*'([^']+)'/)?.[1], version,
  'AppConfig must report the release version');
const android = read('packages/web/android/app/build.gradle');
assert.equal(android.match(/appVersionName"\)\s*\?:\s*"([^"]+)"/)?.[1], version,
  'Direct Android builds must use the release version');
assert.equal(android.match(/appVersionCode"\)\s*\?:\s*"([^"]+)"/)?.[1], buildNumber,
  'Direct Android builds must use the release build number');
const ios = read('packages/web/ios/App/App.xcodeproj/project.pbxproj');
for (const [key, expected] of [['MARKETING_VERSION', version], ['CURRENT_PROJECT_VERSION', buildNumber]]) {
  const values = [...ios.matchAll(new RegExp(`${key} = ([^;]+);`, 'g'))];
  assert.ok(values.length > 0, `Missing iOS ${key}`);
  for (const [, value] of values) assert.equal(value, expected, `iOS ${key} differs from the release`);
}
NODE
}

# A size-specific copy of the launch icon would win over the square one and look squashed.
test_android_launch_icon_is_unique() {
  local res="$SOURCE_ROOT/packages/web/android/app/src/main/res"
  [[ "$(find "$res" -name 'splash*' | sort)" == "$res/drawable-nodpi/splash_icon.png" ]] ||
    fail "Android should have one launch icon at drawable-nodpi/splash_icon.png"
}

# Android restarts the activity for any change missing here, and a restart ends the session.
# Unfolding a phone can change the size and the density together.
test_android_keeps_running_through_screen_changes() {
  local web="$SOURCE_ROOT/packages/web"
  local handled expected change
  handled="$(sed -n 's/.*android:configChanges="\([^"]*\)".*/\1/p' "$web/android/app/src/main/AndroidManifest.xml")"
  expected="$(tar -xOzf "$web/node_modules/@capacitor/cli/assets/android-template.tar.gz" \
    app/src/main/AndroidManifest.xml | sed -n 's/.*android:configChanges="\([^"]*\)".*/\1/p')"
  [[ -n "$expected" ]] || fail "Capacitor's Android template lists no configChanges"
  for change in ${expected//|/ }; do
    [[ "|$handled|" == *"|$change|"* ]] || fail "MainActivity restarts on a $change change"
  done
}

test_ios_privacy_manifest_is_valid() {
  python3 - "$SOURCE_ROOT/packages/web/ios/App/App/PrivacyInfo.xcprivacy" <<'PYTHON'
import plistlib
import re
import sys

with open(sys.argv[1], 'rb') as manifest_file:
    manifest = plistlib.load(manifest_file)

# App Store Connect rejects a build whose required-reason entries use any other keys.
expected = {'NSPrivacyAccessedAPIType', 'NSPrivacyAccessedAPITypeReasons'}
entries = manifest['NSPrivacyAccessedAPITypes']
assert entries, 'The privacy manifest declares no required-reason APIs'
for entry in entries:
    assert set(entry) == expected, f'Unexpected privacy manifest keys: {sorted(entry)}'
    assert entry['NSPrivacyAccessedAPIType'].startswith('NSPrivacyAccessedAPICategory')
    reasons = entry['NSPrivacyAccessedAPITypeReasons']
    assert reasons and all(re.fullmatch(r'[0-9A-F]{4}\.[0-9]', reason) for reason in reasons)
assert manifest['NSPrivacyTracking'] is False
PYTHON
}

case "${1:-all}" in
  version)
    test_uses_web_package_version
    test_release_versions_match
    ;;
  missing-artifact)
    test_missing_electron_artifact_fails
    ;;
  present-artifacts)
    test_present_artifacts_are_copied
    ;;
  android)
    test_android_build_orders_and_versions_release_inputs
    test_android_build_rejects_stale_native_assets
    test_stable_android_requires_signing
    test_signed_android_build
    test_signed_play_bundle
    test_android_launch_icon_is_unique
    test_android_keeps_running_through_screen_changes
    ;;
  workspace-order)
    test_workspace_build_orders_shared_before_web
    test_desktop_builds_prepare_shared
    ;;
  electron-mode)
    test_electron_mode_selects_native_build
    ;;
  ios-privacy)
    test_ios_privacy_manifest_is_valid
    ;;
  all)
    test_release_versions_match
    test_ios_privacy_manifest_is_valid
    test_uses_web_package_version
    test_missing_electron_artifact_fails
    test_present_artifacts_are_copied
    test_android_build_orders_and_versions_release_inputs
    test_android_build_rejects_stale_native_assets
    test_stable_android_requires_signing
    test_signed_android_build
    test_signed_play_bundle
    test_android_launch_icon_is_unique
    test_android_keeps_running_through_screen_changes
    test_workspace_build_orders_shared_before_web
    test_desktop_builds_prepare_shared
    test_electron_mode_selects_native_build
    ;;
  *)
    fail "unknown test selection: $1"
    ;;
esac

completed=1
printf 'PASS: build script release artifact checks\n'
