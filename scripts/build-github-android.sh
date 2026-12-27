#!/usr/bin/env bash
set -euo pipefail

# Preview is an explicit distribution channel. Never fall back to it if signing fails.
# A stable release must be upgradable in place. Preview signing remains
# available for prereleases and manual test builds only.
if [[ "${GITHUB_REF:-}" =~ ^refs/tags/v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    ANDROID_SIGNING_MODE=signed
fi
case "${ANDROID_SIGNING_MODE:-preview}" in
  preview)
    pnpm build:android
    variant=preview
    ;;
  signed)
    : "${ANDROID_KEYSTORE_BASE64:?Missing Android keystore}"
    : "${ANDROID_KEYSTORE_PASSWORD:?Missing Android keystore password}"
    : "${ANDROID_KEY_ALIAS:?Missing Android key alias}"
    : "${ANDROID_KEY_PASSWORD:?Missing Android key password}"
    umask 077
    ANDROID_KEYSTORE_PATH="$(mktemp "${RUNNER_TEMP:?}/breath-in-flow.XXXXXX")"
    export ANDROID_KEYSTORE_PATH
    trap 'rm -f -- "$ANDROID_KEYSTORE_PATH"' EXIT
    printf '%s' "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$ANDROID_KEYSTORE_PATH"
    unset ANDROID_KEYSTORE_BASE64
    pnpm build:android:release
    variant=signed
    ;;
  *)
    echo "ANDROID_SIGNING_MODE must be preview or signed" >&2
    exit 1
    ;;
esac
printf 'variant=%s\n' "$variant" >> "${GITHUB_OUTPUT:?}"
