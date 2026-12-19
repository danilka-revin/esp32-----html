#!/usr/bin/env bash
# ============================================================
#  Сборка APK «Штамп-Контроль» БЕЗ Android SDK.
#  Тулчейн: aapt2 (npm) + smali (jar) + keytool (JRE) +
#           подпись v1/v2/v3 (apk_sign_ts, TypeScript).
#  Всё скачивается автоматически в tools/vendor/ (один раз).
# ============================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VENDOR="$ROOT/tools/vendor"
BUILD="$ROOT/build"
DIST="$ROOT/dist"
AAPT2="$VENDOR/aapt2"
SMALI_JAR="$VENDOR/smali.jar"
ANDROID_JAR="$VENDOR/android.jar"
KEYSTORE="$VENDOR/stampcontrol.keystore"
KEYPASS="stamp2026"
VERSION="1.0.0"

mkdir -p "$VENDOR" "$DIST"

log(){ printf '\033[1;36m[build]\033[0m %s\n' "$*"; }

# ---------- 1. aapt2 (из npm-пакета aaptjs3) ----------
ensure_aapt2(){
  if [[ -x "$AAPT2" ]]; then return; fi
  log "загружаю aapt2 (npm aaptjs3)…"
  local tmp; tmp="$(mktemp -d)"
  (cd "$tmp" && npm pack aaptjs3@2.0.2 --silent >/dev/null && tar xzf aaptjs3-*.tgz)
  cp "$tmp/package/bin/x64/linux/aapt2" "$AAPT2"
  chmod +x "$AAPT2"
  rm -rf "$tmp"
}

# ---------- 2. smali (сборщик dex) ----------
ensure_smali(){
  if [[ -f "$SMALI_JAR" ]]; then return; fi
  log "загружаю smali.jar (GitHub)…"
  gh api -H 'Accept: application/vnd.github.raw' \
    repos/TOSPlus/TPS/contents/build/tools/apktool/smali.jar > "$SMALI_JAR"
}

# ---------- 3. android.jar (платформа API 33) ----------
ensure_android_jar(){
  if [[ -f "$ANDROID_JAR" ]]; then return; fi
  log "загружаю android.jar (Sable/android-platforms, ~780 МБ архив)…"
  local tmp; tmp="$(mktemp -d)"
  curl -sL -o "$tmp/ap.tar.gz" https://codeload.github.com/Sable/android-platforms/tar.gz/refs/heads/master
  tar xzf "$tmp/ap.tar.gz" -C "$tmp" --wildcards '*/android-33/android.jar'
  find "$tmp" -name android.jar -exec cp {} "$ANDROID_JAR" \;
  rm -rf "$tmp"
}

# ---------- 4. JRE (jdk4py с PyPI: java + keytool) ----------
ensure_java(){
  if command -v java >/dev/null 2>&1 && command -v keytool >/dev/null 2>&1; then
    JAVA_BIN="$(command -v java)"; KEYTOOL_BIN="$(command -v keytool)"; return
  fi
  if [[ -x "$VENDOR/jdk/jdk4py/java-runtime/bin/java" ]]; then
    JAVA_BIN="$VENDOR/jdk/jdk4py/java-runtime/bin/java"
    KEYTOOL_BIN="$VENDOR/jdk/jdk4py/java-runtime/bin/keytool"
    return
  fi
  log "устанавливаю JRE (jdk4py, PyPI)…"
  pip3 install --quiet --target "$VENDOR/jdk" jdk4py
  JAVA_BIN="$VENDOR/jdk/jdk4py/java-runtime/bin/java"
  KEYTOOL_BIN="$VENDOR/jdk/jdk4py/java-runtime/bin/keytool"
}

# ---------- 5. подпись: npm-зависимости + keystore ----------
ensure_signer(){
  if [[ ! -d "$ROOT/tools/node_modules/apk_sign_ts" ]]; then
    log "устанавливаю apk_sign_ts (npm)…"
    (cd "$ROOT/tools" && npm install --silent --no-audit --no-fund)
  fi
  if [[ ! -f "$KEYSTORE" ]]; then
    log "создаю keystore (один раз, дальше переиспользуется)…"
    "$KEYTOOL_BIN" -genkeypair -keystore "$KEYSTORE" -storepass "$KEYPASS" \
      -keypass "$KEYPASS" -alias stampcontrol -keyalg RSA -keysize 2048 \
      -validity 10950 \
      -dname "CN=Stamp Control, OU=Factory Floor, O=StampControl, L=Warsaw, C=PL" >/dev/null 2>&1
  fi
}

log "подготовка тулчейна…"
ensure_aapt2; ensure_smali; ensure_android_jar; ensure_java; ensure_signer
"$AAPT2" version >/dev/null

# ---------- сборка ----------
log "чищу build/"
rm -rf "$BUILD"; mkdir -p "$BUILD/assets"

log "1/6 aapt2 compile ресурсов"
"$AAPT2" compile --dir "$ROOT/android/res" -o "$BUILD/res.zip"

log "2/6 aapt2 link манифеста + ресурсов"
"$AAPT2" link -o "$BUILD/base.apk" -I "$ANDROID_JAR" \
  --manifest "$ROOT/android/AndroidManifest.xml" \
  "$BUILD/res.zip"

log "3/6 smali → classes.dex"
"$JAVA_BIN" -jar "$SMALI_JAR" -o "$BUILD/classes.dex" "$ROOT/android/smali"

log "4/6 копирую веб-интерфейс в assets/"
cp "$ROOT/app/index.html" "$BUILD/assets/index.html"
# готовый к открытию файл для браузера — всегда в синхроне с app/index.html
cp "$ROOT/app/index.html" "$ROOT/Штамп-Контроль.html"

log "5/6 дописываю dex и assets в APK"
(cd "$BUILD" && zip -q -X base.apk classes.dex && zip -q -X -r base.apk assets)

log "6/6 подпись v1 + v2 + v3"
OUT="$DIST/StampControl-v${VERSION}.apk"
node "$ROOT/tools/sign_apk.mjs" "$BUILD/base.apk" "$OUT"

# ---------- проверка ----------
if python3 -c "import androguard" >/dev/null 2>&1; then
  log "верификация APK (androguard: манифест, подписи, типы регистров):"
  python3 "$ROOT/tools/verify_apk.py" "$OUT" 2>&1 | tail -8
fi
log "проверка aapt2 dump badging:"
"$AAPT2" dump badging "$OUT" | head -12
log "содержимое APK:"
unzip -l "$OUT" | sed -n '3,20p'
SHA=$(sha256sum "$OUT" | cut -d' ' -f1)
log "sha256: $SHA"
log "ГОТОВО → $OUT ($(du -h "$OUT" | cut -f1))"
