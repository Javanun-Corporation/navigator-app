#!/usr/bin/env bash
# Writes the release .env from environment variables (set by the workflow step from GitHub variables and secrets)
# and from .ssm.env (the SSM outputs, written by the ssm-outputs action). Deletes .ssm.env afterwards.
# Values are never printed. Exits 1 naming any required key that is empty.
set -euo pipefail

ssm_file="${SSM_FILE:-.ssm.env}"
out="${OUT_FILE:-.env}"

ssm() {
  # Value of KEY in the SSM file (everything after the first '=').
  grep -E "^$1=" "$ssm_file" | head -n 1 | cut -d= -f2-
}

api_url="$(ssm API_URL)"
api_url="${api_url%/}"

missing=0
: > "$out"

put() {
  # put KEY VALUE required|optional
  if [ -z "$2" ]; then
    if [ "$3" = required ]; then
      echo "::error::$1 is empty, so the release .env cannot be written"
      missing=$((missing + 1))
    fi
    return 0
  fi
  printf '%s=%s\n' "$1" "$2" >> "$out"
}

# A path variable is appended to the cloud stack's ApiUrl. Unset means the feature stays off in this environment.
from_api() {
  # from_api KEY PATH
  if [ -n "$2" ]; then
    put "$1" "$api_url/${2#/}" optional
  fi
}

put APP_NAME "${APP_NAME:-}" required
put APP_IDENTIFIER "${APP_IDENTIFIER:-}" required
put APP_LINK_PREFIX "${APP_LINK_PREFIX:-}" required
put FLEETBASE_HOST "${FLEETBASE_HOST:-}" required
put FLEETBASE_KEY "${FLEETBASE_KEY:-}" required
put GOOGLE_MAPS_API_KEY "${GOOGLE_MAPS_API_KEY:-}" required
put DEFAULT_COORDINATES "${DEFAULT_COORDINATES:-}" required

put PRESIGN_API_URL "$(ssm PRESIGN_API_URL)" required
put VALIDATION_COMPLETE_API_URL "$(ssm VALIDATION_COMPLETE_API_URL)" required
put HANDSHAKE_API_URL "$(ssm HANDSHAKE_API_URL)" required

from_api TRAINING_MODULES_API_URL "${TRAINING_MODULES_PATH:-}"
from_api TRAINING_QUIZ_API_URL "${TRAINING_QUIZ_PATH:-}"
from_api TRAINING_STATUS_API_URL "${TRAINING_STATUS_PATH:-}"
from_api TRAINING_QUIZ_SUBMIT_API_URL "${TRAINING_QUIZ_SUBMIT_PATH:-}"
from_api PAYOUTS_API_BASE_URL "${PAYOUTS_PATH:-}"

# Sign-in providers: written only when set, because the app turns a provider on when its key exists.
put FACEBOOK_APP_ID "${FACEBOOK_APP_ID:-}" optional
put FACEBOOK_CLIENT_TOKEN "${FACEBOOK_CLIENT_TOKEN:-}" optional
put GOOGLE_CLIENT_ID "${GOOGLE_CLIENT_ID:-}" optional
put GOOGLE_IOS_CLIENT_ID "${GOOGLE_IOS_CLIENT_ID:-}" optional

# Build numbers read by android/app/build.gradle (the iOS lane reads BUILD_NUMBER from the workflow instead).
put ANDROID_VERSION_CODE "${ANDROID_VERSION_CODE:-}" optional
put ANDROID_VERSION_NAME "${ANDROID_VERSION_NAME:-}" optional

rm -f "$ssm_file"
if [ "$missing" -gt 0 ]; then
  rm -f "$out"
  exit 1
fi
echo "Wrote $(wc -l < "$out" | tr -d ' ') keys to $out"
