#!/usr/bin/env python3
"""21nand system 软件包管理工具（纯 Python 标准库）：add / remove / list / sync。
每次增删或同步会自动更新 apps/<id>/manifest.json、apps/catalog.json，并从目录重新生成 _headers 的 frame-src。
"""
import argparse
import json
import os
import re
import shutil
import sys
import urllib.parse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APPS_DIR = os.path.join(ROOT, "apps")
CATALOG_PATH = os.path.join(APPS_DIR, "catalog.json")
HEADERS_PATH = os.path.join(ROOT, "_headers")

DEFAULT_GROUPS = [
    {"id": "core",       "label": "链上电脑"},
    {"id": "sites",      "label": "主站展示"},
    {"id": "tape",       "label": "Tape 与链上"},
    {"id": "repos",      "label": "开源仓库"},
    {
        "id": "thirdparty",
        "label": "别人的软件",
        "note": "以下不是本站作者的作品，是站长看过后收录的链接，内容由对方负责，一律在新标签打开。",
    },
]

THIRD_PARTY_NOTE = "这不是本站作者的作品，是站长看过后收录的链接，内容由对方负责。"
THIRD_PARTY_WALLET_NOTE = "21nand system 自己从不连钱包，点开以后是对方的网站。"

CATALOG_SUMMARY_FIELDS = (
    "id", "name", "shortName", "summary", "icon", "version", "type",
    "group", "defaultInstalled", "removable", "thirdParty", "source", "network", "window",
)


def load_json(path):
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def save_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)
        f.write("\n")


def catalog_entry_from_manifest(m):
    entry = {k: m[k] for k in CATALOG_SUMMARY_FIELDS if k in m}
    entry["manifest"] = f"apps/{m['id']}/manifest.json"
    if m.get("type") == "web" and isinstance(m.get("web"), dict):
        entry["webMode"] = m["web"].get("mode", "card")
    return entry


def regenerate_headers(catalog):
    origins = []
    seen = set()
    for pkg in catalog.get("packages", []):
        if pkg.get("group") == "thirdparty" or pkg.get("thirdParty"):
            continue
        net = pkg.get("network") or {}
        for orig in net.get("frameOrigins") or []:
            orig = orig.strip().rstrip("/")
            if orig.startswith("https://") and orig not in seen:
                seen.add(orig)
                origins.append(orig)

    frame_src = f"frame-src {' '.join(origins)}; " if origins else "frame-src 'none'; "
    csp = (
        "default-src 'none'; "
        "script-src 'self' 'wasm-unsafe-eval'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; "
        "connect-src 'self' https:; "
        f"{frame_src}"
        "frame-ancestors 'none'; "
        "base-uri 'none'; "
        "form-action 'self'"
    )
    content = (
        "/*\n"
        "  X-Content-Type-Options: nosniff\n"
        "  Referrer-Policy: no-referrer\n"
        "  X-Frame-Options: DENY\n"
        "  Permissions-Policy: camera=(), microphone=(), geolocation=()\n"
        f"  Content-Security-Policy: {csp}\n"
        "\n"
        "/models/*\n"
        "  Cache-Control: public, max-age=86400\n"
    )
    with open(HEADERS_PATH, "w", encoding="utf-8") as f:
        f.write(content)
    return origins


def sync_catalog_and_headers(order_ids=None):
    existing = load_json(CATALOG_PATH) if os.path.exists(CATALOG_PATH) else {}
    groups = list(existing.get("groups") or DEFAULT_GROUPS)
    by_id = {g["id"]: g for g in groups if isinstance(g, dict) and "id" in g}
    for dg in DEFAULT_GROUPS:
        if dg["id"] not in by_id:
            groups.append(dict(dg))
        elif dg.get("note") and not by_id[dg["id"]].get("note"):
            by_id[dg["id"]]["note"] = dg["note"]
    prev_order = [p["id"] for p in existing.get("packages", []) if "id" in p]
    if order_ids is not None:
        prev_order = list(order_ids)

    manifests = {}
    if os.path.isdir(APPS_DIR):
        for name in sorted(os.listdir(APPS_DIR)):
            mp = os.path.join(APPS_DIR, name, "manifest.json")
            if os.path.isfile(mp):
                m = load_json(mp)
                if m.get("id") != name:
                    raise SystemExit(f"错误：{mp} 的 id（{m.get('id')}）与目录名 {name} 不一致")
                manifests[name] = m

    ordered_ids = [i for i in prev_order if i in manifests]
    for i in sorted(manifests):
        if i not in ordered_ids:
            ordered_ids.append(i)

    catalog = {
        "schemaVersion": 1,
        "groups": groups,
        "packages": [catalog_entry_from_manifest(manifests[i]) for i in ordered_ids],
    }
    save_json(CATALOG_PATH, catalog)
    origins = regenerate_headers(catalog)
    return catalog, origins


def cmd_list(_args):
    cat = load_json(CATALOG_PATH)
    pkgs = cat.get("packages", [])
    print(f"共 {len(pkgs)} 个软件包（apps/catalog.json）：")
    for p in pkgs:
        flag = "默认装" if p.get("defaultInstalled") else "按需装"
        lock = " [系统必需]" if p.get("removable") is False else ""
        print(f"  {p['id']:<14} [{p.get('type','web'):<7}] [{p.get('group',''):<5}] {flag}{lock}  {p.get('name','')} — {p.get('summary','')}")


def cmd_add(args):
    app_id = args.id.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,31}", app_id):
        raise SystemExit("错误：id 只能用小写字母、数字和连字符（1-32 位）")
    pkg_dir = os.path.join(APPS_DIR, app_id)
    if os.path.exists(pkg_dir) and not args.force:
        raise SystemExit(f"错误：软件包 apps/{app_id}/ 已存在（加 --force 可覆盖）")

    u = urllib.parse.urlparse(args.url)
    if u.scheme != "https" or not u.netloc:
        raise SystemExit("错误：--url 必须是 https:// 开头的完整网址")
    origin = f"{u.scheme}://{u.netloc}"
    host = u.hostname or u.netloc

    is_third = args.group == "thirdparty"
    mode = "card" if is_third else args.mode
    default_installed = False if is_third else bool(args.default)
    embed = (not is_third) and (mode in ("iframe", "iframe-confirm"))

    domains = [host]
    tape_name = (args.tape_name or "").strip()
    if tape_name and "mcp.aihashrate.stream" not in domains:
        domains.append("mcp.aihashrate.stream")

    manifest = {
        "id": app_id,
        "name": args.name,
        "shortName": args.short_name or args.name[:6],
        "summary": args.summary or args.name,
        "icon": args.icon or args.name[:1],
        "version": args.version,
        "type": "web",
        "entry": "./js/site-runtime.js",
        "group": args.group,
        "defaultInstalled": default_installed,
        "removable": True,
        "source": args.url,
        "network": {
            "required": True,
            "domains": domains,
            "frameOrigins": [origin] if embed else [],
        },
        "window": {"width": 660 if is_third else 880, "height": 520 if is_third else 580},
        "web": {
            "mode": mode,
            "url": args.url,
            "corsReadable": bool(args.cors),
            "desc": args.desc or args.summary or args.name,
        },
    }
    if is_third:
        manifest["thirdParty"] = True
        manifest["web"]["thirdPartyNote"] = THIRD_PARTY_NOTE
        manifest["web"]["walletNote"] = args.wallet_note or THIRD_PARTY_WALLET_NOTE
    if tape_name:
        manifest["web"]["tapeName"] = tape_name
    if embed:
        manifest["sandbox"] = "allow-scripts allow-same-origin allow-forms allow-popups"
    if mode == "card":
        default_reason = (
            "第三方网站一律不在桌面窗口内嵌入（防止冒充桌面界面），点击按钮在新标签打开。"
            if is_third
            else "以状态卡片接入，点击按钮在新标签打开。"
        )
        manifest["web"]["embedReason"] = args.reason or default_reason

    os.makedirs(pkg_dir, exist_ok=True)
    save_json(os.path.join(pkg_dir, "manifest.json"), manifest)
    _, origins = sync_catalog_and_headers()
    print(f"已添加软件包：apps/{app_id}/manifest.json")
    print(f"已更新 apps/catalog.json 与 _headers（frame-src 白名单共 {len(origins)} 个源）")
    print("提示：请本机打开验证后，重新提交推送 GitHub 并部署 Cloudflare Pages（chaindesk）才会在线上生效。")


def cmd_remove(args):
    app_id = args.id.strip().lower()
    pkg_dir = os.path.join(APPS_DIR, app_id)
    mp = os.path.join(pkg_dir, "manifest.json")
    if not os.path.isdir(pkg_dir):
        raise SystemExit(f"错误：找不到软件包 apps/{app_id}/")
    if os.path.isfile(mp):
        m = load_json(mp)
        if m.get("removable") is False:
            raise SystemExit(f"错误：{app_id} 是系统必需软件包，不能移除")
    shutil.rmtree(pkg_dir)
    _, origins = sync_catalog_and_headers()
    print(f"已移除软件包：apps/{app_id}/")
    print(f"已更新 apps/catalog.json 与 _headers（frame-src 白名单共 {len(origins)} 个源）")
    print("提示：请本机确认后重新推送 GitHub 并部署 Cloudflare Pages（chaindesk）才会在线上生效。")


def cmd_sync(_args):
    cat, origins = sync_catalog_and_headers()
    print(f"同步完成：{len(cat['packages'])} 个软件包，_headers frame-src 共 {len(origins)} 个源：")
    for o in origins:
        print(f"  - {o}")


def main():
    p = argparse.ArgumentParser(description="21nand system 软件包目录与 _headers 同步工具")
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("list", help="列出目录中全部软件包").set_defaults(fn=cmd_list)
    sub.add_parser("sync", help="按 apps/*/manifest.json 重建 catalog.json 与 _headers").set_defaults(fn=cmd_sync)

    pa = sub.add_parser("add", help="添加一个网站软件包并自动更新目录与 _headers")
    pa.add_argument("id", help="软件包编号（小写字母/数字/连字符）")
    pa.add_argument("--name", required=True, help="显示名称")
    pa.add_argument("--url", required=True, help="站点完整 https:// 网址")
    pa.add_argument("--short-name", default="", help="桌面短名")
    pa.add_argument("--summary", default="", help="一句话说明")
    pa.add_argument("--desc", default="", help="详细介绍（状态卡用）")
    pa.add_argument("--icon", default="", help="图标文字（1-2 字）")
    pa.add_argument("--group", default="sites", choices=["core", "sites", "tape", "repos", "thirdparty"], help="分组（thirdparty 自动强制卡片、不默认装、不放开 frame-src）")
    pa.add_argument("--mode", default="iframe", choices=["iframe", "iframe-confirm", "card"], help="展示方式（thirdparty 一律强制 card）")
    pa.add_argument("--reason", default="", help="卡片模式下的不嵌入说明")
    pa.add_argument("--tape-name", default="", help="可选：对应的 .tape 链上名字（开启只读链上文件核查按钮）")
    pa.add_argument("--wallet-note", default="", help="可选：第三方卡片上的钱包安全提醒文案")
    pa.add_argument("--version", default="1.0.0", help="版本号")
    pa.add_argument("--default", dest="default", action="store_true", default=True, help="默认安装（默认开启）")
    pa.add_argument("--no-default", dest="default", action="store_false", help="不默认安装，需在软件管理点安装")
    pa.add_argument("--cors", action="store_true", help="目标站已开 CORS，探活可读状态码")
    pa.add_argument("--force", action="store_true", help="覆盖已存在的同 id 软件包")
    pa.set_defaults(fn=cmd_add)

    pr = sub.add_parser("remove", help="移除一个软件包并自动更新目录与 _headers")
    pr.add_argument("id", help="要移除的软件包编号")
    pr.set_defaults(fn=cmd_remove)

    args = p.parse_args()
    args.fn(args)


if __name__ == "__main__":
    main()
