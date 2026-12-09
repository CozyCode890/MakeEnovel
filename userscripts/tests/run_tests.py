#!/usr/bin/env python3
"""Run MakeEnovel userscript test suites (webtruyendich + webnovel) in headless Chrome
and validate generated EPUB archives with Python zipfile + XML parser."""

import base64
import http.server
import io
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent  # d:\MakeEnovel\userscripts
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def find_browser() -> str:
    for path in CHROME_CANDIDATES:
        if os.path.isfile(path):
            return path
    raise SystemExit("Error: Chrome or Edge not found.")


def validate_epub(epub_b64: str, required_entries: set[str], label: str) -> None:
    assert epub_b64, f"[{label}] Missing generated EPUB base64 payload"
    epub_bytes = base64.b64decode(epub_b64)
    with zipfile.ZipFile(io.BytesIO(epub_bytes), "r") as zf:
        infos = zf.infolist()
        assert infos[0].filename == "mimetype", f"[{label}] mimetype must be first entry"
        assert infos[0].compress_type == zipfile.ZIP_STORED, f"[{label}] mimetype must be STORE"
        assert zf.read("mimetype") == b"application/epub+zip", f"[{label}] mimetype content mismatch"
        assert zf.testzip() is None, f"[{label}] CRC check failed in EPUB ZIP"

        names = set(zf.namelist())
        missing = required_entries - names
        assert not missing, f"[{label}] Missing EPUB entries: {missing}"
        for entry in names:
            if entry.endswith((".xml", ".opf", ".ncx", ".xhtml")):
                ET.fromstring(zf.read(entry))
    print(f"[{label}] [PASS] Python zipfile + CRC + XML validation ({len(epub_bytes)} bytes, {len(infos)} entries)")


def run_suite(browser: str, rel_url: str, report_path: str, label: str) -> dict:
    report_event = threading.Event()
    report_data = {}

    class TestHandler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(ROOT), **kwargs)

        def do_POST(self):
            if self.path == report_path:
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length).decode("utf-8")
                report_data.update(json.loads(raw))
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"OK")
                report_event.set()
            else:
                self.send_response(404)
                self.end_headers()

        def log_message(self, format, *args):
            pass

    httpd = socketserver.TCPServer(("127.0.0.1", 0), TestHandler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    temp_profile = tempfile.mkdtemp(prefix=f"{label}_test_")
    proc = None
    try:
        url = f"http://127.0.0.1:{port}/{rel_url}"
        cmd = [
            browser,
            "--headless=new",
            "--disable-gpu",
            f"--user-data-dir={temp_profile}",
            "--no-first-run",
            "--no-default-browser-check",
            url,
        ]
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if not report_event.wait(timeout=30):
            raise RuntimeError(f"[{label}] Timed out waiting for headless Chrome test report.")
        return report_data
    finally:
        if proc is not None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
        httpd.shutdown()
        httpd.server_close()
        shutil.rmtree(temp_profile, ignore_errors=True)


def main() -> int:
    browser = find_browser()

    # 1. WebTruyenDich suite
    wtd = run_suite(browser, "tests/test_suite.html", "/_report", "webtruyendich")
    print(f"[webtruyendich] {wtd.get('summary', 'NO SUMMARY')}")
    if wtd.get("failed", 1) != 0:
        print(wtd.get("output", ""))
        return 1
    validate_epub(
        wtd.get("epubBase64", ""),
        {
            "META-INF/container.xml", "OEBPS/style.css", "OEBPS/cover.jpg",
            "OEBPS/cover.xhtml", "OEBPS/ch_0001.xhtml", "OEBPS/ch_0002.xhtml",
            "OEBPS/nav.xhtml", "OEBPS/toc.ncx", "OEBPS/content.opf",
        },
        "webtruyendich",
    )

    # 2. WebNovel suite
    wn = run_suite(browser, "tests/webnovel/test_suite.html?report=1", "/__test_report__", "webnovel")
    wn_results = json.loads(wn.get("resultsText", "{}"))
    print(f"[webnovel] RESULT: {wn_results.get('passed', 0)} passed, {wn_results.get('failed', 1)} failed (total {wn_results.get('total', 0)})")
    if wn_results.get("failed", 1) != 0:
        for r in wn_results.get("results", []):
            if not r.get("passed"):
                print(f"  [FAIL] {r.get('name')}: {r.get('error')}")
        if wn_results.get("fatalError"):
            print(f"  [FATAL] {wn_results.get('fatalError')}")
        return 1
    validate_epub(
        wn.get("epubBase64", ""),
        {"META-INF/container.xml", "OEBPS/content.opf", "OEBPS/toc.ncx", "OEBPS/nav.xhtml"},
        "webnovel",
    )

    # 3. WebNovel Audio + Free-Open runtime smoke test
    sm = run_suite(browser, "tests/webnovel/smoke_scripts.html", "/__smoke_report__", "webnovel-scripts")
    print(f"[webnovel-scripts] RESULT: {sm.get('passed', 0)} passed, {sm.get('failed', 1)} failed (total {sm.get('total', 0)})")
    if sm.get("failed", 1) != 0:
        for r in sm.get("results", []):
            if not r.get("passed"):
                print(f"  [FAIL] {r.get('name')}: {r.get('error')}")
        return 1

    return 0


if __name__ == "__main__":
    sys.exit(main())
