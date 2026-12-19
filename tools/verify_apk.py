#!/usr/bin/env python3
"""Глубокая проверка собранного APK: манифест, dex, подписи v1/v2/v3."""
import sys
try:
    from loguru import logger
    logger.remove()
except Exception:
    pass
from androguard.core.apk import APK
from androguard.core.dex import DEX

apk_path = sys.argv[1] if len(sys.argv) > 1 else "dist/StampControl-v1.0.0.apk"
data = open(apk_path, "rb").read()

a = APK(apk_path)
ok = True

def check(name, cond, extra=""):
    global ok
    print(("  OK   " if cond else "  FAIL ") + name + (" — " + extra if extra else ""))
    if not cond:
        ok = False

print("== Манифест ==")
check("пакет", a.get_package() == "com.stampcontrol.app", a.get_package())
check("versionName", a.get_androidversion_name() == "1.0.0", a.get_androidversion_name())
check("minSdk", a.get_min_sdk_version() == "21", str(a.get_min_sdk_version()))
check("targetSdk", a.get_target_sdk_version() == "33", str(a.get_target_sdk_version()))
check("label", a.get_app_name() == "Штамп-Контроль", a.get_app_name())
la = a.get_main_activity()
check("launchable activity", la == "com.stampcontrol.app.MainActivity", str(la))
check("иконка", bool(a.get_app_icon()), a.get_app_icon() or "")
check("разрешения", a.get_permissions() == [], str(a.get_permissions()))
from lxml import etree as _et
mx_str = _et.tostring(a.get_android_manifest_xml()).decode()
check("theme задан в манифесте", "android:theme" in mx_str)
check("AppTheme в resources.arsc", b"AppTheme" in a.get_file("resources.arsc"))

print("== Подписи ==")
check("v1 (JAR)", a.is_signed_v1())
check("v2", a.is_signed_v2())
check("v3", a.is_signed_v3())
certs = a.get_certificates()
check("сертификат(ы)", len(certs) >= 1, f"{len(certs)} шт")
if certs:
    c = certs[0]
    print(f"       subject: {c.subject.human_friendly}")
    print(f"       sha256:  {c.sha256_fingerprint}")

print("== dex ==")
dex_data = a.get_file("classes.dex")
d = DEX(dex_data)
classes = [c.get_name() for c in d.get_classes()]
check("MainActivity в dex", "Lcom/stampcontrol/app/MainActivity;" in classes, ", ".join(classes))
cls = [c for c in d.get_classes() if c.get_name() == "Lcom/stampcontrol/app/MainActivity;"][0]
methods = {m.get_name(): m for m in cls.get_methods()}
for need in ("<init>", "onCreate", "onBackPressed"):
    check(f"метод {need}", need in methods)
# дезассемблируем onCreate и смотрим ключевые вызовы
onc = methods.get("onCreate")
if onc and onc.get_code():
    _bc = onc.get_code().get_bc()
    insns = [i.get_name() for i in _bc.get_instructions()]
    joined = " ".join(insns)
    check("WebView создаётся", "new-instance" in joined and "WebView" in str([i.get_output() for i in _bc.get_instructions()]))
    outs = " ".join(str(i.get_output()) for i in _bc.get_instructions())
    check("грузит android_asset", "index.html" in outs)
    check("JavaScript включён", "setJavaScriptEnabled" in outs)
    check("DOM storage включён", "setDomStorageEnabled" in outs)
    check("экран не гаснет", "setKeepScreenOn" in outs)
ob = methods.get("onBackPressed")
if ob and ob.get_code():
    n = len(list(ob.get_code().get_bc().get_instructions()))
    check("onBackPressed — no-op (защита от случайного выхода)", n <= 2, f"{n} инструкций")

print("== assets ==")
check("index.html в APK", "assets/index.html" in a.get_files())
html = a.get_file("assets/index.html")
for token in [b"btnStamp", b"btnDefect", "Начать смену".encode(), "перегоняешь".encode(), b"localStorage"]:
    check(f"интерфейс содержит {token[:24]!r}", token in html)

print()
print("ИТОГ:", "ВСЁ ОК ✓" if ok else "ЕСТЬ ПРОБЛЕМЫ ✗")
sys.exit(0 if ok else 1)
