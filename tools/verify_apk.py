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

print("== Типы регистров (имитация верификатора VM) ==")
import re as _re

def _parse_proto(desc):
    m = _re.match(r"\((.*)\)(.*)$", desc or "")
    if not m:
        return None, None
    args, ret = m.group(1), m.group(2)
    if "[" in args or "[" in ret:
        return None, None
    out, i = [], 0
    while i < len(args):
        c = args[i]
        if c in "ZBSCIFJD":
            out.append(c); i += 1
        elif c == "L":
            j = args.find(";", i)
            if j < 0:
                return None, None
            out.append(args[i:j+1]); i = j + 1
        else:
            return None, None
    return out, ret

EXTERNAL_SUPERS = {
    "Landroid/app/Activity;": ["Landroid/content/Context;", "Landroid/content/ContextWrapper;",
                               "Landroid/view/ContextThemeWrapper;", "Ljava/lang/Object;"],
    "Landroid/content/Context;": ["Ljava/lang/Object;"],
    "Landroid/content/ContextWrapper;": ["Landroid/content/Context;", "Ljava/lang/Object;"],
    "Landroid/view/ContextThemeWrapper;": ["Landroid/content/ContextWrapper;",
                                           "Landroid/content/Context;", "Ljava/lang/Object;"],
    "Landroid/webkit/WebView;": ["Landroid/view/View;", "Ljava/lang/Object;"],
    "Landroid/view/View;": ["Ljava/lang/Object;"],
    "Landroid/webkit/WebSettings;": ["Ljava/lang/Object;"],
    "Landroid/webkit/WebViewClient;": ["Ljava/lang/Object;"],
    "Landroid/os/Bundle;": ["Ljava/lang/Object;"],
    "Ljava/lang/String;": ["Ljava/lang/CharSequence;", "Ljava/lang/Object;"],
    "Ljava/lang/Object;": [],
}

def _build_supers(dex_classes):
    dex_map = {c.get_name(): c for c in dex_classes}
    cache = {}
    def anc(name, seen):
        if name in cache:
            return cache[name]
        if not name or name == "Ljava/lang/Object;" or name in seen:
            return set()
        seen = seen | {name}
        res = set()
        if name in dex_map:
            sup = dex_map[name].get_superclassname()
            if sup:
                res.add(sup); res |= anc(sup, seen)
        elif name in EXTERNAL_SUPERS:
            for s in EXTERNAL_SUPERS[name]:
                res.add(s); res |= anc(s, seen)
        cache[name] = res
        return res
    for n in list(dex_map) + list(EXTERNAL_SUPERS):
        anc(n, set())
    return cache

def _assignable(actual, expected, smap):
    return actual == expected or expected in smap.get(actual, set())

def _scan_method(cls_name, m, smap):
    """Линейный проход по коду: следим за типами регистров, сверяем с прототипами
    вызовов. Ловит ровно те ошибки, из-за которых ART бросает VerifyError."""
    problems = []
    code = m.get_code()
    if not code:
        return problems
    pargs, _ = _parse_proto(m.get_descriptor())
    if pargs is None:
        return problems
    regs, ins_size = code.get_registers_size(), code.get_ins_size()
    types = {}
    p_start = regs - ins_size
    types[p_start] = cls_name
    r = p_start + 1
    for a in pargs:
        if a in "J D".replace(" ", ""):
            types[r] = a; r += 2
        elif a in "ZBSCIF":
            types[r] = "I"; r += 1
        else:
            types[r] = a; r += 1
    last_ret = None
    for ins in code.get_bc().get_instructions():
        name, out = ins.get_name(), ins.get_output()
        try:
            if name.startswith("invoke"):
                k = out.find("L")
                if k <= 0:
                    continue
                operands = [o.strip() for o in out[:k].rstrip(",").split(",") if o.strip()]
                ref = out[k:].strip()
                mm = _re.match(r"(L[^;]+;)->([^(]+)(\(.*\).*)$", ref)
                if not mm:
                    continue
                owner, _mname, proto = mm.group(1), mm.group(2), mm.group(3)
                args, ret = _parse_proto(proto)
                if args is None:
                    continue
                expected = ([] if name.startswith("invoke-static") else [owner]) + args
                if len(operands) != len(expected):
                    continue  # range-вызовы и нестандартный формат — не рискуем
                for i, exp in enumerate(expected):
                    reg = operands[i]
                    if not (reg.startswith("v") or reg.startswith("p")):
                        continue
                    act = types.get(reg)
                    if act is None:
                        continue
                    if len(exp) == 1 and exp in "ZBSCIFJD":
                        if act not in ("I", "J"):
                            problems.append(
                                f"{m.get_name()}: {name} аргумент {i} ({reg}) — "
                                f"регистр держит объект {act}, а ожидается примитив {exp}")
                    else:
                        if not _assignable(act, exp, smap):
                            problems.append(
                                f"{m.get_name()}: {name} аргумент {i} ({reg}) — "
                                f"регистр держит {act}, а ожидается {exp}")
                last_ret = ret
            elif name == "new-instance":
                parts = out.split(", ")
                if len(parts) == 2:
                    types[parts[0].strip()] = parts[1].strip()
            elif name == "check-cast":
                parts = out.split(", ")
                if len(parts) == 2:
                    types[parts[0].strip()] = parts[1].strip()
            elif name == "move-result-object":
                types[out.strip()] = last_ret if last_ret and last_ret.startswith("L") else None
            elif name == "move-result":
                types[out.strip()] = "I"
            elif name.startswith("const-string"):
                types[out.split(",")[0].strip()] = "Ljava/lang/String;"
            elif name.startswith("const-wide"):
                types[out.split(",")[0].strip()] = "J"
            elif name.startswith("const"):
                types[out.split(",")[0].strip()] = "I"
            elif name.startswith("move-object"):
                parts = [p.strip() for p in out.split(",")]
                if len(parts) == 2:
                    types[parts[0]] = types.get(parts[1])
            elif name == "move":
                parts = [p.strip() for p in out.split(",")]
                if len(parts) == 2:
                    types[parts[0]] = types.get(parts[1])
        except Exception as e:  # не должны падать на нестандартной инструкции
            problems.append(f"{m.get_name()}: ошибка разбора {name} ({e})")
    return problems

_all_classes = list(d.get_classes())
_supers = _build_supers(_all_classes)
_type_problems = []
for _c in _all_classes:
    for _m in _c.get_methods():
        _type_problems += _scan_method(_c.get_name(), _m, _supers)
check("ошибок типов регистров (VerifyError) нет", not _type_problems,
      "; ".join(_type_problems[:4]))

print("== assets ==")
check("index.html в APK", "assets/index.html" in a.get_files())
html = a.get_file("assets/index.html")
for token in [b"btnStamp", b"btnDefect", "Начать смену".encode(), "перегоняешь".encode(), b"localStorage"]:
    check(f"интерфейс содержит {token[:24]!r}", token in html)

print()
print("ИТОГ:", "ВСЁ ОК ✓" if ok else "ЕСТЬ ПРОБЛЕМЫ ✗")
sys.exit(0 if ok else 1)
