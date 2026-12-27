#!/usr/bin/env bash
# Runs inside the emulator (see .github/workflows/android-check.yml).
set -x
OUT="$PWD/android-results"
mkdir -p "$OUT"
adb wait-for-device
# geckodriver pushes its profile to the device and changes its owner, which needs a root adb.
adb root
sleep 3
adb wait-for-device
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb install -r firefox.apk
# Otherwise Firefox offers to open YouTube links in the YouTube app.
adb shell pm disable-user --user 0 com.google.android.youtube
adb shell am set-debug-app --persistent org.mozilla.firefox
adb shell wm size > "$OUT/screen.txt"
# Dismiss "app isn't responding" dialogs that a slow emulator shows after boot.
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS
adb shell input keyevent KEYCODE_HOME
geckodriver --log trace --port 4444 > "$OUT/geckodriver.txt" 2>&1 &
GECKO=$!
sleep 2
adb logcat -c
adb logcat -v time > "$OUT/logcat-all.txt" &
LOGCAT=$!
timeout 600 python3 scripts/android-check/check.py "$PWD/glossa-firefox.zip" "$OUT" org.mozilla.firefox "${VIDEO_ID:-dQw4w9WgXcQ}" 2>&1 | tee "$OUT/check.txt"
adb exec-out screencap -p > "$OUT/zz-device-final.png"
kill $LOGCAT $GECKO
grep -E "GeckoConsole|Glossa|glossa|JavaScript Error|moz-extension" "$OUT/logcat-all.txt" > "$OUT/logcat-console.txt"
gzip -f "$OUT/logcat-all.txt"
exit 0
