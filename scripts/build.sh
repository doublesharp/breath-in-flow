#!/bin/bash

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
WEB_DIR="$ROOT_DIR/packages/web"
DIST_DIR="$ROOT_DIR/dist"
RELEASE_DIR="$WEB_DIR/release"

APP_NAME="Breath in Flow"
APP_NAME_SLUG="breath-in-flow"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# The packaged application owns the release version.
VERSION=$(node -e '
const fs = require("node:fs");
const packagePath = process.argv[1];
const packageJson = JSON.parse(fs.readFileSync(packagePath, "utf8"));
if (typeof packageJson.version !== "string" || packageJson.version.length === 0) {
  throw new Error("Missing version in " + packagePath);
}
process.stdout.write(packageJson.version);
' "$WEB_DIR/package.json")
VERSION_CODE=$(node -e '
const version = process.argv[1];
const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
if (!match) throw new Error("Android builds require a numeric major.minor.patch version");
const [, major, minor, patch] = match.map(Number);
if (minor > 99 || patch > 99) throw new Error("Minor and patch versions must be <= 99");
process.stdout.write(String(major * 10000 + minor * 100 + patch));
' "$VERSION")
RELEASE_VERSION_DIR="$RELEASE_DIR/$VERSION"

print_header() {
    echo -e "\n${BLUE}========================================${NC}"
    echo -e "${BLUE}  $1${NC}"
    echo -e "${BLUE}========================================${NC}\n"
}

print_success() {
    echo -e "${GREEN}✓ $1${NC}"
}

print_warning() {
    echo -e "${YELLOW}⚠ $1${NC}"
}

print_error() {
    echo -e "${RED}✗ $1${NC}"
}

clear_output_directory() {
    local output_dir="$1"

    mkdir -p "$output_dir"
    find "$output_dir" -mindepth 1 -maxdepth 1 -exec rm -rf -- {} +
}

require_directory() {
    local directory="$1"
    local description="$2"

    if [[ ! -d "$directory" ]]; then
        print_error "$description was not produced: $directory"
        return 1
    fi
}

copy_required_artifacts() {
    local source_dir="$1"
    local filename_pattern="$2"
    local destination_dir="$3"
    local description="$4"
    local -a artifacts=()

    while IFS= read -r -d '' artifact; do
        artifacts+=("$artifact")
    done < <(find "$source_dir" -maxdepth 1 -type f -name "$filename_pattern" -print0)

    if [[ ${#artifacts[@]} -eq 0 ]]; then
        print_error "$description was not produced in $source_dir"
        return 1
    fi

    cp -f -- "${artifacts[@]}" "$destination_dir/"
}

print_existing_artifacts() {
    local output_dir="$1"

    find "$output_dir" -type f -print | sort
}

verify_native_web_assets() {
    local platform="$1"
    local native_public_dir

    case "$platform" in
        android)
            native_public_dir="$WEB_DIR/android/app/src/main/assets/public"
            ;;
        ios)
            native_public_dir="$WEB_DIR/ios/App/App/public"
            ;;
        *)
            print_error "Unsupported native asset platform: $platform"
            return 1
            ;;
    esac

    require_directory "$native_public_dir" "$platform native web assets"
    # Capacitor generates these bridge shims during sync; they do not come from
    # the Vite build and therefore must not count as stale application assets.
    local -a generated_asset_exclusions=(
        "--exclude=.DS_Store"
        "--exclude=cordova.js"
        "--exclude=cordova_plugins.js"
    )
    if ! diff -qr "${generated_asset_exclusions[@]}" "$WEB_DIR/dist" "$native_public_dir" >/dev/null; then
        print_error "$platform native web assets do not match the current web build"
        diff -qr "${generated_asset_exclusions[@]}" "$WEB_DIR/dist" "$native_public_dir" || true
        return 1
    fi
    print_success "$platform native web assets match the current web build"
}

# Store copies update through the store, so they must not carry the GitHub checks.
build_store_web() {
    cd "$ROOT_DIR"
    VITE_DISTRIBUTION=store pnpm build
    if grep -rq 'api\.github\.com' "$WEB_DIR/dist"; then
        print_error "The store build still checks GitHub for updates"
        return 1
    fi
}

setup_android_env() {
    if [[ -z "$JAVA_HOME" ]]; then
        if [[ -d "/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home" ]]; then
            export JAVA_HOME="/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home"
        elif [[ -d "/usr/lib/jvm/java-21-openjdk" ]]; then
            export JAVA_HOME="/usr/lib/jvm/java-21-openjdk"
        fi
    fi
    
    if [[ -z "$ANDROID_HOME" ]]; then
        if [[ -d "$HOME/Library/Android/sdk" ]]; then
            export ANDROID_HOME="$HOME/Library/Android/sdk"
        elif [[ -d "$HOME/Android/Sdk" ]]; then
            export ANDROID_HOME="$HOME/Android/Sdk"
        fi
    fi
    
    if [[ -n "$JAVA_HOME" ]]; then
        export PATH="$JAVA_HOME/bin:$PATH"
    fi
    
    if [[ -n "$ANDROID_HOME" ]]; then
        export PATH="$ANDROID_HOME/emulator:$ANDROID_HOME/platform-tools:$PATH"
    fi
}

setup_dist() {
    mkdir -p "$DIST_DIR"/{mac,win,linux,android,ios,web}
}

clean_dist() {
    print_header "Cleaning dist directory"
    rm -rf -- "$DIST_DIR"
    setup_dist
}

build_web() {
    print_header "Building Web Assets"
    
    cd "$ROOT_DIR"
    pnpm build
    
    require_directory "$WEB_DIR/dist" "Web build directory"
    clear_output_directory "$DIST_DIR/web"
    cp -R -- "$WEB_DIR/dist/." "$DIST_DIR/web/"
    
    print_success "Web assets built and copied to dist/web/"
}

build_desktop() {
    local target="$1" platform output
    local -a platforms=("$target")
    print_header "Building Desktop App ($target)"
    if [[ "$target" == all ]]; then
        # The combined build already prepared shared when it built the web app.
        platforms=(mac win linux)
    else
        cd "$ROOT_DIR"
        pnpm --filter @breath-in-flow/shared build
    fi

    cd "$WEB_DIR"
    rm -rf -- "${RELEASE_VERSION_DIR:?}"
    pnpm "build:$target"
    require_directory "$RELEASE_VERSION_DIR" "Desktop release directory"
    for platform in "${platforms[@]}"; do
        output="$DIST_DIR/$platform"
        clear_output_directory "$output"
        case "$platform" in
            mac)
                copy_required_artifacts "$RELEASE_VERSION_DIR" "*${VERSION}*.dmg" "$output" "macOS DMG"
                copy_required_artifacts "$RELEASE_VERSION_DIR" "*${VERSION}*.zip" "$output" "macOS ZIP"
                ;;
            win)
                copy_required_artifacts "$RELEASE_VERSION_DIR" "$APP_NAME Setup $VERSION.exe" "$output" "Windows installer"
                copy_required_artifacts "$RELEASE_VERSION_DIR" "$APP_NAME $VERSION.exe" "$output" "Windows portable executable"
                ;;
            linux)
                copy_required_artifacts "$RELEASE_VERSION_DIR" "*${VERSION}*.AppImage" "$output" "Linux AppImage"
                copy_required_artifacts "$RELEASE_VERSION_DIR" "*${VERSION}*.deb" "$output" "Linux Debian package"
                ;;
        esac
        print_success "Copied desktop packages to dist/$platform/"
    done
}

build_android() {
    local variant="${1:-debug}"
    print_header "Building Android $variant ($APP_NAME)"
    
    setup_android_env
    
    if [[ -z "$ANDROID_HOME" ]]; then
        print_warning "ANDROID_HOME not set, skipping Android build"
        return 1
    fi
    
    if [[ "$variant" == bundle ]]; then
        build_store_web
    else
        cd "$ROOT_DIR"
        pnpm build
    fi
    cd "$WEB_DIR"
    pnpm exec cap sync android
    verify_native_web_assets android
    
    cd "$WEB_DIR/android"
    local -a gradle_args=(assembleDebug)
    if [[ "$variant" == release ]]; then
        gradle_args=(assembleRelease -PrequireReleaseSigning=true --no-daemon)
    elif [[ "$variant" == bundle ]]; then
        gradle_args=(bundleRelease -PrequireReleaseSigning=true --no-daemon)
    fi
    if [[ -n "${COMPUTE_JOBS:-}" ]]; then
        gradle_args+=("--max-workers=$COMPUTE_JOBS")
    fi
    ./gradlew "${gradle_args[@]}" \
        -PappVersionName="$VERSION" \
        -PappVersionCode="$VERSION_CODE"

    if [[ "$variant" == bundle ]]; then
        collect_play_bundle
        return
    fi

    local apk_path="$WEB_DIR/android/app/build/outputs/apk/$variant/app-$variant.apk"
    if [[ ! -f "$apk_path" ]]; then
        print_error "Android $variant APK was not produced: $apk_path"
        return 1
    fi
    if [[ "$variant" == release ]]; then
        local signer=""
        for tool in "$ANDROID_HOME"/build-tools/*/apksigner; do
            if [[ -x "$tool" ]]; then signer="$tool"; fi
        done
        if [[ -z "$signer" ]]; then
            print_error "Android SDK Build Tools with apksigner are required for release APKs"
            return 1
        fi
        "$signer" verify "$apk_path"
    fi

    rm -f -- "$DIST_DIR/android/$APP_NAME_SLUG-"*.apk
    cp -f -- "$apk_path" \
        "$DIST_DIR/android/$APP_NAME_SLUG-$VERSION.apk"
    
    print_success "Android APK built and copied to dist/android/"
}

collect_play_bundle() {
    local bundle_path="$WEB_DIR/android/app/build/outputs/bundle/release/app-release.aab"
    if [[ ! -f "$bundle_path" ]]; then
        print_error "Android App Bundle was not produced: $bundle_path"
        return 1
    fi
    # jarsigner also succeeds for unsigned archives, so read its report.
    local report
    report="$("${JAVA_HOME:+$JAVA_HOME/bin/}jarsigner" -verify "$bundle_path")"
    if [[ "$report" != *"jar verified"* ]]; then
        print_error "Android App Bundle is not signed"
        return 1
    fi

    rm -f -- "$DIST_DIR/android/$APP_NAME_SLUG-"*.aab
    cp -f -- "$bundle_path" "$DIST_DIR/android/$APP_NAME_SLUG-$VERSION.aab"
    print_success "Google Play bundle built and copied to dist/android/"
}

build_ios() {
    print_header "Building iOS App ($APP_NAME)"
    
    if [[ "$(uname)" != "Darwin" ]]; then
        print_warning "iOS builds require macOS, skipping"
        return 1
    fi
    
    build_store_web
    cd "$WEB_DIR"
    pnpm exec cap sync ios
    verify_native_web_assets ios
    
    require_directory "$WEB_DIR/ios/App/App.xcodeproj" "iOS Xcode project"
    clear_output_directory "$DIST_DIR/ios"

    cat > "$DIST_DIR/ios/README.txt" << EOF
iOS Build Instructions for $APP_NAME
=====================================

The iOS project has been synced and is ready for building in Xcode.

To build and archive for distribution:

1. Open the Xcode project:
   cd packages/web && pnpm exec cap open ios

2. In Xcode:
   - Select your team in Signing & Capabilities
   - Select "Any iOS Device" as the build target
   - Go to Product > Archive
   - Once archived, click "Distribute App"

3. For TestFlight/App Store:
   - Choose "App Store Connect" distribution
   - Follow the prompts to upload

4. For Ad Hoc distribution:
   - Choose "Ad Hoc" distribution
   - Select devices and export the IPA

Project location: packages/web/ios/
EOF
    
    print_warning "iOS requires Xcode for final build (code signing required)"
    echo ""
    echo "  To open in Xcode:  cd packages/web && npx cap open ios"
    echo "  Then: Product > Archive > Distribute App"
    echo ""
    
    print_success "iOS project synced. See dist/ios/README.txt for instructions"
}

build_all() {
    setup_dist
    build_web
    build_desktop all
    build_android
    build_ios
    
    print_header "Build Complete!"
    echo "All builds are in: $DIST_DIR"
    echo ""
    print_existing_artifacts "$DIST_DIR"
}

usage() {
    echo "$APP_NAME Build Script"
    echo ""
    echo "Usage: $0 [command]"
    echo ""
    echo "Commands:"
    echo "  all       Build all platforms (default)"
    echo "  clean     Clean dist directory"
    echo "  web       Build web assets only"
    echo "  mac       Build macOS app"
    echo "  win       Build Windows app"
    echo "  linux     Build Linux app"
    echo "  android   Build a development APK"
    echo "  android-release   Build and verify a signed APK"
    echo "  android-bundle    Build and verify a signed Google Play bundle"
    echo "  ios       Sync iOS project (requires Xcode for archive)"
    echo "  desktop   Build all desktop platforms (mac, win, linux)"
    echo "  mobile    Build all mobile platforms (android, ios)"
    echo ""
    echo "Examples:"
    echo "  $0 android    # Build Android APK only"
    echo "  $0 desktop    # Build all desktop apps"
    echo "  $0            # Build everything"
}

cd "$ROOT_DIR"

case "${1:-all}" in
    all)
        build_all
        ;;
    web)
        setup_dist
        build_web
        ;;
    mac|win|linux)
        setup_dist
        build_desktop "$1"
        ;;
    android)
        setup_dist
        build_android
        ;;
    android-release)
        setup_dist
        build_android release
        ;;
    android-bundle)
        setup_dist
        build_android bundle
        ;;
    ios)
        setup_dist
        build_ios
        ;;
    desktop)
        setup_dist
        build_web
        build_desktop all
        ;;
    mobile)
        setup_dist
        build_android
        build_ios
        ;;
    clean)
        clean_dist
        ;;
    help|--help|-h)
        usage
        ;;
    *)
        print_error "Unknown command: $1"
        usage
        exit 1
        ;;
esac
