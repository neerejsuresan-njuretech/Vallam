#!/bin/bash
# Builds the Android app, dist/vallam.apk, with no Gradle: aapt2, javac, dx, zipalign and apksigner.
#   ANDROID_JAR  android.jar of API 34 or newer, to compile against     SQLJS  the folder with sql.js's dist files
#   ANDROID_RES  an android.jar whose resources your aapt2 can read (API 23 or newer; the same file if it can)
#   DX           dx, or d8 behind a script that takes the same arguments
#   KEYS         a folder with vallam.jks and password.txt. Updates only install over an app signed with the same key.
set -euo pipefail
cd "$(dirname "$0")/.."; code=${CODE:-1}; name=${NAME:-1.0}
: "${ANDROID_JAR:?}" "${SQLJS:?}" "${KEYS:?}"; DX=${DX:-dalvik-exchange}; RES=${ANDROID_RES:-$ANDROID_JAR}; out=dist/android
node tools/trial.mjs "$SQLJS" >/dev/null
rm -rf dist/android; mkdir -p "$out/assets" "$out/gen" "$out/classes" "$out/dex" "$out/res"
cp -r android/app "$out/assets/app"; cp -r dist/trial "$out/assets/sample"
aapt2 compile android/newer/values/attrs.xml -o "$out/res" && aapt2 link -o "$out/newer.apk" --manifest android/newer/AndroidManifest.xml "$out"/res/*.flat
aapt2 compile --dir android/res -o "$out/res.zip"
aapt2 link -o "$out/bare.apk" -I "$out/newer.apk" -I "$RES" --manifest android/AndroidManifest.xml -A "$out/assets" --java "$out/gen" \
  --min-sdk-version 26 --target-sdk-version 36 --version-code "$code" --version-name "$name" "$out/res.zip"
javac -nowarn -Xlint:-options --release 8 -encoding UTF-8 -classpath "$ANDROID_JAR" -d "$out/classes" $(find android/java "$out/gen" -name '*.java')
"$DX" --dex --min-sdk-version=26 --output="$out/dex/classes.dex" "$out/classes"
(cd "$out/dex" && zip -q ../bare.apk classes.dex)
zipalign -f -p 4 "$out/bare.apk" "$out/flat.apk"
apksigner sign --ks "$KEYS/vallam.jks" --ks-pass "file:$KEYS/password.txt" --min-sdk-version 26 --v1-signing-enabled false --out dist/vallam.apk "$out/flat.apk"
apksigner verify --verbose --min-sdk-version 26 dist/vallam.apk | grep -v "^Picked" | head -6; ls -la dist/vallam.apk
