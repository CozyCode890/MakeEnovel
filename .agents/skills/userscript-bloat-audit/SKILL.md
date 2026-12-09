---
name: userscript-bloat-audit
description: >-
  Audit Tampermonkey userscripts in MakeEnovel (userscripts/src/ and userscripts/dist/)
  for code bloat, oversized files/functions, embedded CSS, cross-site duplication,
  dead code, dist sync drift, and runtime RAM/leak risks; automatically clean dead code
  and split RED-threshold modules, then rebuild and verify with automated tests.
  Use when the user asks to check if Tampermonkey code is bloated ("code phình"),
  audit userscript size/structure, clean up dead code, or refactor oversized userscripts.
---

# Userscript Bloat Audit (MakeEnovel)

Use this skill to audit `userscripts/` against the project's **strict** thresholds and automatically clean up dead code and split oversized (`RED`) modules while preserving behavior.

## Strict Thresholds

| Metric | WARN (Yellow) | RED (Action Required) |
|---|---:|---:|
| `userscripts/src/**/*.js` file size | `> 250` lines | `> 500` lines |
| Individual JS function length | `> 50` lines | `> 100` lines |
| Embedded CSS template block | `> 120` lines | `> 250` lines |
| `userscripts/dist/*.user.js` bundle size | `> 60 KB` | `> 100 KB` |

## Procedure

### Step 1: Run the Automated Audit
Execute the audit script from the repository root:

```powershell
python .agents/skills/userscript-bloat-audit/scripts/audit_userscripts.py
```

*(Add `--json` for structured output, or `--strict` to fail with exit code 1 when any `RED` finding exists.)*

### Step 2: Review All 4 Audit Pillars
Inspect the report across:
1. **Size & Structure**: Files (`> 500` lines), functions (`> 100` lines), embedded CSS (`> 250` lines), and `dist/*.user.js` size (`> 100 KB`).
2. **Cross-Site Duplication**: Shared helpers across `userscripts/src/<site>/` that belong in `userscripts/src/common/`.
3. **Dead Code & `dist/` Sync**: Unreferenced functions and `build.py --check` drift.
4. **Runtime RAM & Leak Risks**: Unrevoked `ObjectURL`, uncleared `setInterval`, large payloads in `localStorage`/`GM_setValue`, or `IndexedDB.getAll()` on chapter stores.

### Step 3: Auto-Refactor `RED` Violations & Dead Code
When any `RED` finding, dead function, or runtime RAM risk is found:
1. **Remove confirmed dead code** (verify no dynamic/global reference before deleting).
2. **Extract oversized embedded CSS** (`> 250` lines) into a dedicated module (e.g., `ui-styles.js`) exporting the CSS string on the shared namespace.
3. **Split oversized source files** (`> 500` lines) and functions (`> 100` lines) along clean responsibility boundaries — for example:
   - `ui.js` → `ui-styles.js` (CSS) + `ui-template.js` (Shadow DOM markup) + `ui-storage.js` (prefs/failed-chapter persistence) + `ui.js` (controller/events).
   - `site-api.js` → `site-constants.js` (models, languages, error patterns) + `site-cover.js` (cover fetch + WebP→JPEG) + `site-api.js` (network/stream parser).
   - Move cross-site helpers into `userscripts/src/common/`.
4. **Update `userscripts/tools/build.py`** module order so dependencies load before consumers, and keep all public namespace exports intact so existing tests and runtime behavior do not change.
5. **Fix runtime RAM risks** immediately (always `URL.revokeObjectURL`, `clearInterval`, IndexedDB cursors for summaries).

### Step 4: Mandatory Verification
After any refactor, run all three checks in order and fix any failure before finishing:

```powershell
python userscripts/tools/build.py
python userscripts/tools/build.py --check
python userscripts/tests/run_tests.py
```

Finally, re-run `audit_userscripts.py` and present a concise **Before / After** table summarizing the line/KB reductions and remaining warnings (if any).
