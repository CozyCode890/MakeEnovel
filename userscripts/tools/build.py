#!/usr/bin/env python3
"""Build script for MakeEnovel Tampermonkey userscripts.

Usage:
  python userscripts/tools/build.py          Build all configured userscripts
  python userscripts/tools/build.py --check  Verify dist/*.user.js files are up to date
"""

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent  # d:\MakeEnovel\userscripts

TARGETS = {
    "webtruyendich": {
        "kind": "ns",
        "ns": "MakeEnovelNS",
        "test_flag": "__MAKEENOVEL_TEST__",
        "meta": "src/webtruyendich/meta.js",
        "output": "dist/webtruyendich-ebook.user.js",
        "modules": [
            "src/common/zip-writer.js",
            "src/common/epub-builder.js",
            "src/webtruyendich/cache-store.js",
            "src/webtruyendich/site-constants.js",
            "src/webtruyendich/site-cover.js",
            "src/webtruyendich/site-api.js",
            "src/webtruyendich/downloader.js",
            "src/webtruyendich/ui-styles.js",
            "src/webtruyendich/ui-storage.js",
            "src/webtruyendich/ui-template.js",
            "src/webtruyendich/ui-render.js",
            "src/webtruyendich/ui.js",
        ],
    },
    "webnovel-epub": {
        "kind": "ns",
        "ns": "WNEpub",
        "test_flag": "__WNEPUB_TEST__",
        "meta": "src/webnovel/epub/meta.js",
        "output": "dist/webnovel-epub.user.js",
        "modules": [
            "src/common/zip-writer.js",
            "src/webnovel/epub/text-cleaner.js",
            "src/webnovel/epub/harmony.js",
            "src/webnovel/epub/epub-builder.js",
            "src/webnovel/epub/cache-store.js",
            "src/webnovel/epub/site-dom.js",
            "src/webnovel/epub/site-unlock.js",
            "src/webnovel/epub/site-api.js",
            "src/webnovel/epub/downloader-scan.js",
            "src/webnovel/epub/downloader-unlock.js",
            "src/webnovel/epub/downloader.js",
            "src/webnovel/epub/ui-styles.js",
            "src/webnovel/epub/ui-views-setup.js",
            "src/webnovel/epub/ui-views.js",
            "src/webnovel/epub/ui-actions.js",
            "src/webnovel/epub/ui.js",
        ],
    },
    "webnovel-audio": {
        "kind": "wn-settings",
        "src_dir": "src/webnovel/audio",
        "meta_json": "src/webnovel/audio/meta.json",
        "settings_json": "src/webnovel/audio/settings.json",
        "output": "dist/webnovel-audio.user.js",
        "call_wn_start": True,
    },
    "webnovel-free-open": {
        "kind": "wn-settings",
        "src_dir": "src/webnovel/free-open",
        "meta_json": "src/webnovel/free-open/meta.json",
        "settings_json": "src/webnovel/free-open/settings.json",
        "output": "dist/webnovel-free-open.user.js",
        "call_wn_start": False,
    },
}


def read_normalized(path: Path) -> str:
    if not path.is_file():
        raise SystemExit(f"Error: missing required file {path.relative_to(ROOT).as_posix()}")
    text = path.read_text(encoding="utf-8")
    if text.startswith("\ufeff"):
        text = text[1:]
    return text.replace("\r\n", "\n").replace("\r", "\n")


def make_wrapper_open(ns: str, test_flag: str) -> str:
    return (
        "(function () {\n"
        "  'use strict';\n"
        f"  const {ns} = Object.create(null);\n"
        f"  if (typeof globalThis !== 'undefined' && globalThis.{test_flag}) {{\n"
        f"    globalThis.{ns} = {ns};\n"
        "  }"
    )


def compact_module_for_dist(text: str, ns: str | None = None) -> str:
    """Strip JSDoc block comments, // comments, blank lines, and redundant IIFE namespace
    boilerplate to keep dist/*.user.js lean while preserving readability."""
    text = re.sub(r"/\*\*[\s\S]*?\*/", "", text)
    if ns:
        for target_ns in ("MakeEnovelNS", "WNEpub"):
            ns_re = re.compile(
                rf"const NS = typeof {target_ns} !== 'undefined'\s*\?\s*{target_ns}\s*:\s*\(globalThis\.{target_ns} = globalThis\.{target_ns} \|\| Object\.create\(null\)\);"
            )
            text = ns_re.sub(f"const NS = {ns};", text)
    text = text.replace("'use strict';", "")
    out_lines = []
    in_template = False
    for line in text.split("\n"):
        if not in_template:
            stripped = line.strip()
            if not stripped or stripped.startswith("//"):
                continue
            out_lines.append(stripped)
        else:
            stripped = line.strip()
            if stripped.startswith("<") or stripped.startswith("</") or stripped.startswith("stroke-"):
                out_lines.append(stripped)
            elif stripped:
                out_lines.append(line)
        i = 0
        while i < len(line):
            if line[i] == "\\":
                i += 2
                continue
            if line[i] == "`":
                in_template = not in_template
            i += 1
    joined = "\n".join(out_lines)
    joined = re.sub(r">\n<", "><", joined)
    joined = re.sub(r"\n\}\n(?=\}\);|$)", "\n}", joined)
    joined = joined.replace("}\nelse ", "} else ").replace("}\ncatch ", "} catch ").replace("}\nfinally ", "} finally ")
    return joined


REPO_SLUG = "CozyCode890/MakeEnovel"
RAW_BASE = f"https://raw.githubusercontent.com/{REPO_SLUG}/main/userscripts/"


def build_wn_header(meta: dict, output_rel: str) -> str:
    hdr = meta.get("header") or {}
    raw_url = RAW_BASE + output_rel
    rows = [
        ("name", meta["name"]),
        ("namespace", meta["namespace"]),
        ("version", meta["version"]),
        ("description", meta["description"]),
        ("homepageURL", f"https://github.com/{REPO_SLUG}"),
        ("updateURL", raw_url),
        ("downloadURL", raw_url),
    ]
    for key, default in (
        ("match", "https://webnovel.vn/*"),
        ("run-at", "document-end"),
        ("grant", "none"),
        ("inject-into", "page"),
    ):
        val = hdr.get(key, default)
        if isinstance(val, (list, tuple)):
            for item in val:
                if item is not None and item is not False:
                    rows.append((key, str(item)))
        elif val is not None and val is not False:
            rows.append((key, str(val)))
    if "noframes" not in hdr or hdr["noframes"] is not False:
        rows.append(("noframes", None))
    width = max(len(k) for k, _ in rows) + 2
    lines = ["// ==UserScript=="]
    for key, value in rows:
        tag = "@" + key
        lines.append(f"// {tag}" if value is None else f"// {tag.ljust(width)}{value}")
    lines.append("// ==/UserScript==")
    return "\n".join(lines)


def generate_bundle(target_cfg: dict) -> bytes:
    if target_cfg.get("kind") == "wn-settings":
        meta = json.loads(read_normalized(ROOT / target_cfg["meta_json"]))
        settings_path = ROOT / target_cfg["settings_json"]
        settings = json.loads(read_normalized(settings_path)) if settings_path.is_file() else {"schema": 1, "id": meta["id"], "items": []}
        src_dir = ROOT / target_cfg["src_dir"]
        if "files" in meta:
            files = meta["files"]
        else:
            core_files = meta.get("coreFiles") or ["core.js"]
            files = list(core_files) + list(meta.get("modules") or [])
        meta_js = {"id": meta["id"], "version": meta["version"], "minApp": meta.get("minApp", 1)}
        parts = [
            build_wn_header(meta, target_cfg["output"]),
            "",
            "/* Built by userscripts/tools/build.py — do not edit dist/ directly. */",
            "(function () {",
            "  'use strict';",
            "  var WN_META = " + json.dumps(meta_js, ensure_ascii=False) + ";",
            "  var WN_SETTINGS = " + json.dumps(settings, ensure_ascii=False) + ";",
        ]
        for fname in files:
            parts.append(compact_module_for_dist(read_normalized(src_dir / fname).strip("\n")))
        if target_cfg.get("call_wn_start"):
            parts.append("  WN.start();")
        parts.append("})();")
        return ("\n".join(parts) + "\n").encode("utf-8")

    ns = target_cfg.get("ns", "MakeEnovelNS")
    test_flag = target_cfg.get("test_flag", "__MAKEENOVEL_TEST__")
    meta = read_normalized(ROOT / target_cfg["meta"]).rstrip("\n")
    parts = [
        meta,
        "",
        "/* Built by userscripts/tools/build.py — do not edit dist/ directly. */",
        make_wrapper_open(ns, test_flag),
    ]
    for rel in target_cfg["modules"]:
        content = compact_module_for_dist(read_normalized(ROOT / rel).strip("\n"), ns)
        parts.append(content)
    bundle = "\n".join(parts) + "\n})();\n"
    return bundle.encode("utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build MakeEnovel Tampermonkey userscripts.")
    parser.add_argument(
        "--check",
        action="store_true",
        help="Verify dist/*.user.js matches generated output without writing.",
    )
    args = parser.parse_args(argv)

    exit_code = 0
    for name, cfg in TARGETS.items():
        expected = generate_bundle(cfg)
        out_path = ROOT / cfg["output"]
        if args.check:
            if not out_path.is_file():
                print(f"[{name}] Out of date: {cfg['output']} does not exist")
                exit_code = 1
                continue
            actual = out_path.read_bytes()
            if actual != expected:
                print(f"[{name}] Out of date: {cfg['output']} differs from src/")
                exit_code = 1
                continue
            print(f"[{name}] OK: {cfg['output']} is up to date ({len(expected)} bytes)")
        else:
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(expected)
            print(f"[{name}] Built {cfg['output']} ({len(expected)} bytes)")

    return exit_code


if __name__ == "__main__":
    sys.exit(main())
