#!/usr/bin/env python3
"""Audit Tampermonkey userscripts in MakeEnovel for code bloat, duplication,
dead code, dist/ sync, and runtime RAM/leak risks.

Usage:
  python .agents/skills/userscript-bloat-audit/scripts/audit_userscripts.py
  python .agents/skills/userscript-bloat-audit/scripts/audit_userscripts.py --json
  python .agents/skills/userscript-bloat-audit/scripts/audit_userscripts.py --strict
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

# Strict thresholds agreed for MakeEnovel
SRC_LINES_WARN = 250
SRC_LINES_RED = 500
FUNC_LINES_WARN = 50
FUNC_LINES_RED = 100
CSS_LINES_WARN = 120
CSS_LINES_RED = 250
DIST_KB_WARN = 60.0
DIST_KB_RED = 100.0

FUNC_DECL_RE = re.compile(r"(?:^|[^\w$])(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(", re.MULTILINE)
CSS_HINT_RE = re.compile(r"(:host\s*\{|\b(?:display|position|background|border-radius|flex-direction)\s*:)")


def find_repo_root() -> Path:
    here = Path(__file__).resolve()
    for parent in [here.parent, *here.parents]:
        if (parent / "userscripts").is_dir():
            return parent
    return Path.cwd()


def severity(val: float, warn: float, red: float) -> str:
    if val > red:
        return "RED"
    if val > warn:
        return "WARN"
    return "OK"


def strip_comments_and_strings_for_braces(text: str) -> str:
    """Replace string/template/comment contents with spaces (preserving newlines)
    so brace depth counting is accurate."""
    out: list[str] = []
    i = 0
    n = len(text)
    state = "code"
    while i < n:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if state == "code":
            if ch == "/" and nxt == "/":
                state = "line_comment"
                out.append("  ")
                i += 2
                continue
            if ch == "/" and nxt == "*":
                state = "block_comment"
                out.append("  ")
                i += 2
                continue
            if ch == "\\" and nxt in ("{", "}"):
                out.append("  ")
                i += 2
                continue
            if ch == "/" and nxt not in ("/", "*"):
                # Heuristic for JS regex literal: preceded by operator/punctuation/keyword
                prev_non_ws = ""
                for back in range(len(out) - 1, -1, -1):
                    if not out[back].isspace():
                        prev_non_ws = out[back]
                        break
                if prev_non_ws in ("", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "\n"):
                    j = i + 1
                    in_class = False
                    found_end = False
                    while j < n and text[j] != "\n":
                        if text[j] == "\\" and j + 1 < n:
                            j += 2
                            continue
                        if text[j] == "[":
                            in_class = True
                        elif text[j] == "]":
                            in_class = False
                        elif text[j] == "/" and not in_class:
                            found_end = True
                            break
                        j += 1
                    if found_end:
                        out.append(" " * (j - i + 1))
                        i = j + 1
                        continue
            if ch in ("'", '"', "`"):
                state = ch
                out.append(" ")
                i += 1
                continue
            out.append(ch)
            i += 1
        elif state == "line_comment":
            if ch == "\n":
                state = "code"
                out.append("\n")
            else:
                out.append(" ")
            i += 1
        elif state == "block_comment":
            if ch == "*" and nxt == "/":
                state = "code"
                out.append("  ")
                i += 2
            else:
                out.append("\n" if ch == "\n" else " ")
                i += 1
        else:  # string or template
            if ch == "\\" and i + 1 < n:
                out.append(" ")
                out.append("\n" if nxt == "\n" else " ")
                i += 2
                continue
            if ch == state:
                state = "code"
                out.append(" ")
                i += 1
                continue
            out.append("\n" if ch == "\n" else " ")
            i += 1
    return "".join(out)


def scan_functions(text: str, cleaned: str) -> list[dict]:
    results = []
    n = len(cleaned)
    for m in FUNC_DECL_RE.finditer(cleaned):
        name = m.group(1)
        start_line = cleaned.count("\n", 0, m.start()) + 1
        # Find opening brace of function body
        brace_idx = cleaned.find("{", m.end())
        if brace_idx == -1:
            continue
        depth = 0
        end_idx = brace_idx
        for idx in range(brace_idx, n):
            c = cleaned[idx]
            if c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    end_idx = idx
                    break
        end_line = cleaned.count("\n", 0, end_idx) + 1
        length = max(1, end_line - start_line + 1)
        results.append({
            "name": name,
            "startLine": start_line,
            "endLine": end_line,
            "lines": length,
            "severity": severity(length, FUNC_LINES_WARN, FUNC_LINES_RED),
        })
    return results


def scan_embedded_css(text: str) -> list[dict]:
    """Find template literals that contain CSS blocks and measure their line count."""
    blocks = []
    i = 0
    n = len(text)
    while i < n:
        if text[i] == "`":
            start = i
            i += 1
            while i < n:
                if text[i] == "\\" and i + 1 < n:
                    i += 2
                    continue
                if text[i] == "`":
                    break
                i += 1
            if i < n:
                content = text[start + 1 : i]
                line_count = content.count("\n") + 1
                if line_count >= 20 and len(CSS_HINT_RE.findall(content)) >= 3:
                    start_line = text.count("\n", 0, start) + 1
                    blocks.append({
                        "startLine": start_line,
                        "lines": line_count,
                        "severity": severity(line_count, CSS_LINES_WARN, CSS_LINES_RED),
                    })
        i += 1
    return blocks


def strip_comments_only(text: str) -> str:
    """Strip // and /* */ comments in a single pass so // .../*... never starts a block comment."""
    return re.sub(r"//[^\n]*|/\*[\s\S]*?\*/", " ", text)


def scan_dead_functions(dir_text: str, funcs: list[dict]) -> list[dict]:
    no_comments = strip_comments_only(dir_text)
    dead = []
    for f in funcs:
        name = f["name"]
        if re.search(rf"\breturn\s+(?:async\s+)?function\s+{re.escape(name)}\b", no_comments):
            continue
        count = len(re.findall(rf"\b{re.escape(name)}\b", no_comments))
        if count <= 1:
            dead.append({"name": name, "line": f["startLine"]})
    return dead


def scan_ram_risks(text: str, cleaned: str) -> list[dict]:
    risks = []
    if "createObjectURL" in cleaned and "revokeObjectURL" not in cleaned:
        risks.append({
            "severity": "RED",
            "rule": "unrevoked-object-url",
            "message": "Uses URL.createObjectURL without URL.revokeObjectURL in file.",
        })
    if "setInterval(" in cleaned and "clearInterval(" not in cleaned:
        risks.append({
            "severity": "WARN",
            "rule": "uncleared-interval",
            "message": "Uses setInterval without clearInterval in file.",
        })
    if re.search(r"\b(?:GM_setValue|localStorage\.setItem)\s*\([^)]*(?:content|chapters|prose)\b", cleaned, re.I):
        risks.append({
            "severity": "WARN",
            "rule": "large-sync-storage",
            "message": "Potential large chapter payload written to localStorage/GM_setValue (prefer IndexedDB).",
        })
    if re.search(r"\b(?:store|index)\.getAll\s*\(", cleaned):
        risks.append({
            "severity": "WARN",
            "rule": "idb-getall-ram-spike",
            "message": "IndexedDB getAll() loads full records into RAM; prefer openCursor() for summaries.",
        })
    return risks


def scan_cross_site_duplication(src_root: Path, files_meta: list[dict]) -> list[dict]:
    """Detect duplicated function names or normalized 8-line blocks across site directories."""
    findings = []
    site_funcs: dict[str, set[str]] = defaultdict(set)
    block_owners: dict[str, set[str]] = defaultdict(set)

    for fm in files_meta:
        rel = Path(fm["relPath"])
        parts = rel.parts
        # Expect src/<site>/<file>.js
        if len(parts) < 3 or parts[1] == "common":
            continue
        site = parts[1]
        for fn in fm["allFunctions"]:
            if len(fn["name"]) >= 6:
                site_funcs[fn["name"]].add(f"{site}/{rel.name}")

        norm_lines = [
            re.sub(r"\s+", " ", ln).strip()
            for ln in fm["_cleaned"].splitlines()
            if len(ln.strip()) >= 12
        ]
        for idx in range(0, max(0, len(norm_lines) - 7)):
            window = "\n".join(norm_lines[idx : idx + 8])
            block_owners[window].add(site)

    for fn_name, locs in sorted(site_funcs.items()):
        sites = {loc.split("/")[0] for loc in locs}
        if len(sites) >= 2:
            findings.append({
                "type": "duplicate_function_name",
                "name": fn_name,
                "locations": sorted(locs),
                "severity": "WARN",
            })

    dup_site_pairs: dict[tuple[str, ...], int] = defaultdict(int)
    for sites in block_owners.values():
        if len(sites) >= 2:
            dup_site_pairs[tuple(sorted(sites))] += 1

    for pair, count in sorted(dup_site_pairs.items()):
        if count >= 3:
            findings.append({
                "type": "duplicate_code_blocks",
                "sites": list(pair),
                "blockCount": count,
                "severity": "WARN",
            })

    return findings


def check_dist_sync(repo_root: Path) -> dict:
    build_py = repo_root / "userscripts" / "tools" / "build.py"
    if not build_py.is_file():
        return {"status": "SKIPPED", "detail": "userscripts/tools/build.py not found"}
    res = subprocess.run(
        [sys.executable, str(build_py), "--check"],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    output = (res.stdout + res.stderr).strip()
    return {
        "status": "OK" if res.returncode == 0 else "RED",
        "detail": output,
    }


def run_audit(repo_root: Path) -> dict:
    us_root = repo_root / "userscripts"
    src_root = us_root / "src"
    dist_root = us_root / "dist"

    src_files = []
    if src_root.is_dir():
        all_js = sorted(src_root.rglob("*.js"))
        dir_texts: dict[Path, str] = defaultdict(str)
        file_texts: dict[Path, str] = {}
        for p in all_js:
            t = p.read_text(encoding="utf-8", errors="replace")
            file_texts[p] = t
            dir_texts[p.parent] += "\n" + t

        for p in all_js:
            text = file_texts[p]
            cleaned = strip_comments_and_strings_for_braces(text)
            lines = text.count("\n") + (0 if text.endswith("\n") else 1) if text else 0
            kb = round(p.stat().st_size / 1024.0, 1)
            funcs = scan_functions(text, cleaned)
            long_funcs = [f for f in funcs if f["severity"] != "OK"]
            css_blocks = scan_embedded_css(text)
            dead_funcs = scan_dead_functions(dir_texts[p.parent], funcs)
            ram_risks = scan_ram_risks(text, cleaned)
            src_files.append({
                "relPath": p.relative_to(us_root).as_posix(),
                "lines": lines,
                "kb": kb,
                "severity": severity(lines, SRC_LINES_WARN, SRC_LINES_RED),
                "longFunctions": long_funcs,
                "cssBlocks": css_blocks,
                "deadFunctions": dead_funcs,
                "ramRisks": ram_risks,
                "allFunctions": funcs,
                "_cleaned": cleaned,
            })

    dist_files = []
    if dist_root.is_dir():
        for p in sorted(dist_root.glob("*.user.js")):
            text = p.read_text(encoding="utf-8", errors="replace")
            lines = text.count("\n") + (0 if text.endswith("\n") else 1) if text else 0
            kb = round(p.stat().st_size / 1024.0, 1)
            dist_files.append({
                "relPath": p.relative_to(us_root).as_posix(),
                "lines": lines,
                "kb": kb,
                "severity": severity(kb, DIST_KB_WARN, DIST_KB_RED),
            })

    duplications = scan_cross_site_duplication(src_root, src_files)
    dist_sync = check_dist_sync(repo_root)

    # Strip internal fields before returning
    clean_src = []
    red_count = 0
    warn_count = 0

    for sf in src_files:
        if sf["severity"] == "RED":
            red_count += 1
        elif sf["severity"] == "WARN":
            warn_count += 1
        for lf in sf["longFunctions"]:
            if lf["severity"] == "RED":
                red_count += 1
            elif lf["severity"] == "WARN":
                warn_count += 1
        for cb in sf["cssBlocks"]:
            if cb["severity"] == "RED":
                red_count += 1
            elif cb["severity"] == "WARN":
                warn_count += 1
        warn_count += len(sf["deadFunctions"])
        for rr in sf["ramRisks"]:
            if rr["severity"] == "RED":
                red_count += 1
            else:
                warn_count += 1
        sf_copy = {k: v for k, v in sf.items() if k not in ("_cleaned", "allFunctions")}
        clean_src.append(sf_copy)

    for df in dist_files:
        if df["severity"] == "RED":
            red_count += 1
        elif df["severity"] == "WARN":
            warn_count += 1

    if dist_sync["status"] == "RED":
        red_count += 1
    warn_count += len(duplications)

    return {
        "thresholds": {
            "srcLines": {"warn": SRC_LINES_WARN, "red": SRC_LINES_RED},
            "funcLines": {"warn": FUNC_LINES_WARN, "red": FUNC_LINES_RED},
            "cssLines": {"warn": CSS_LINES_WARN, "red": CSS_LINES_RED},
            "distKb": {"warn": DIST_KB_WARN, "red": DIST_KB_RED},
        },
        "summary": {"red": red_count, "warn": warn_count},
        "srcFiles": clean_src,
        "distFiles": dist_files,
        "distSync": dist_sync,
        "duplications": duplications,
    }


def print_markdown(report: dict) -> None:
    s = report["summary"]
    print(f"# Userscript Bloat Audit — RED: {s['red']} | WARN: {s['warn']}\n")

    print("## 1. Source Files (`userscripts/src/**/*.js`)")
    print("| File | Lines | KB | Status | Long Funcs (>50L) | Embedded CSS (>120L) | Dead Funcs | RAM Risks |")
    print("|---|---:|---:|---|---:|---:|---:|---:|")
    for f in report["srcFiles"]:
        css_flagged = [c for c in f["cssBlocks"] if c["severity"] != "OK"]
        print(
            f"| `{f['relPath']}` | {f['lines']} | {f['kb']} | **{f['severity']}** | "
            f"{len(f['longFunctions'])} | {len(css_flagged)} | {len(f['deadFunctions'])} | {len(f['ramRisks'])} |"
        )

    print("\n## 2. Dist Bundles (`userscripts/dist/*.user.js`)")
    print("| Bundle | Lines | KB | Status |")
    print("|---|---:|---:|---|")
    for d in report["distFiles"]:
        print(f"| `{d['relPath']}` | {d['lines']} | {d['kb']} | **{d['severity']}** |")
    print(f"\n- `build.py --check`: **{report['distSync']['status']}** — {report['distSync']['detail']}")

    print("\n## 3. Detailed Findings")
    any_detail = False
    for f in report["srcFiles"]:
        items = []
        for lf in f["longFunctions"]:
            items.append(f"  - [{lf['severity']}] Function `{lf['name']}` (L{lf['startLine']}-L{lf['endLine']}): {lf['lines']} lines")
        for cb in f["cssBlocks"]:
            if cb["severity"] != "OK":
                items.append(f"  - [{cb['severity']}] Embedded CSS block at L{cb['startLine']}: {cb['lines']} lines")
        for df in f["deadFunctions"]:
            items.append(f"  - [WARN] Possible dead function `{df['name']}` at L{df['line']}")
        for rr in f["ramRisks"]:
            items.append(f"  - [{rr['severity']}] RAM risk ({rr['rule']}): {rr['message']}")
        if items:
            any_detail = True
            print(f"- `{f['relPath']}`:")
            for it in items:
                print(it)

    if report["duplications"]:
        any_detail = True
        print("- Cross-site duplication (consider moving to `userscripts/src/common/`):")
        for dup in report["duplications"]:
            if dup["type"] == "duplicate_function_name":
                print(f"  - [WARN] Shared function name `{dup['name']}` in {', '.join(dup['locations'])}")
            else:
                print(f"  - [WARN] {dup['blockCount']} similar 8-line blocks across {', '.join(dup['sites'])}")

    if not any_detail:
        print("- None. All checks clean!")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Audit MakeEnovel Tampermonkey userscripts for bloat.")
    parser.add_argument("--json", action="store_true", help="Output JSON instead of Markdown.")
    parser.add_argument("--strict", action="store_true", help="Exit with code 1 if any RED finding exists.")
    args = parser.parse_args(argv)

    repo_root = find_repo_root()
    report = run_audit(repo_root)

    if args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print_markdown(report)

    if args.strict and report["summary"]["red"] > 0:
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
