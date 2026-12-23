#!/usr/bin/env bash
# Opens the test app on the emulator and fails if it does not show the sign-in page.
set -uo pipefail
mkdir -p check; app=cm.mboaexpress.test
adb install -r MboaExpress-test.apk || exit 1
adb logcat -c
adb shell am start -W -n "$app/.MainActivity" || adb shell monkey -p "$app" -c android.intent.category.LAUNCHER 1
ok=""
for i in $(seq 1 20); do
  sleep 4
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml check/ui.xml >/dev/null 2>&1
  if grep -qiE 'sign in|se connecter|connexion|password|mot de passe' check/ui.xml 2>/dev/null; then ok=1; break; fi
done
adb exec-out screencap -p > check/1-start.png
grep -oE 'text="[^"]+"' check/ui.xml | head -40
# A link to the site opens inside the app, on the right page.
adb shell am start -W -a android.intent.action.VIEW -d "https://mboaexpress.vercel.app/terms" "$app"; sleep 6
adb exec-out screencap -p > check/2-link.png
adb shell uiautomator dump /sdcard/ui2.xml >/dev/null 2>&1; adb pull /sdcard/ui2.xml check/ui2.xml >/dev/null 2>&1
echo "--- link"; grep -oE 'text="[^"]+"' check/ui2.xml | head -8
adb logcat -d > check/log.txt
grep -E "Capacitor|chromium|AndroidRuntime" check/log.txt | grep -iE "error|exception|fatal" | head -20
if grep -q "FATAL EXCEPTION" check/log.txt && grep -A3 "FATAL EXCEPTION" check/log.txt | grep -q "$app"; then echo "::error::The app crashed"; exit 1; fi
[ -n "$ok" ] || { echo "::error::The sign-in page did not appear"; exit 1; }
