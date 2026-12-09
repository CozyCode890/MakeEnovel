#!/usr/bin/env python3
"""End-to-end headless browser + EPUB ZIP/XML verification for webnovel-epub-local."""

from __future__ import annotations

import base64
import functools
import http.server
import io
import json
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
PUBLIC_REPO_DIR = ROOT_DIR.parent / "webnovel-scripts"
COPYRIGHT_STRING = "Bản quyền thuộc về webnovel.vn - Công ty Cổ phần Top Talent (TOP TALENT JOINT STOCK COMPANY)"

CHROME_CANDIDATES = [
    shutil.which("chrome"),
    shutil.which("msedge"),
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


class TestServerHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args: object, report_box: dict, report_event: threading.Event, **kwargs: object) -> None:
        self._report_box = report_box
        self._report_event = report_event
        super().__init__(*args, **kwargs)

    def log_message(self, format: str, *args: object) -> None:
        pass

    def do_POST(self) -> None:
        if self.path != "/__test_report__":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0") or 0)
        raw = self.rfile.read(length).decode("utf-8")
        try:
            self._report_box["payload"] = json.loads(raw)
        except json.JSONDecodeError as exc:
            self._report_box["error"] = f"Invalid JSON in /__test_report__: {exc}"
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"ok":true}')
        self._report_event.set()


class ThreadingTCPServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True


def find_browser() -> str:
    for candidate in CHROME_CANDIDATES:
        if candidate and Path(candidate).is_file():
            return str(candidate)
    raise RuntimeError("Could not find Chrome or Edge executable for headless verification.")


def assert_no_timestamp_or_url(text: str, label: str) -> None:
    if re.search(r"20\d{2}-\d{2}-\d{2}", text):
        raise AssertionError(f"{label} unexpectedly contains a timestamp: {text!r}")
    if re.search(r"https?://", text, re.IGNORECASE):
        raise AssertionError(f"{label} unexpectedly contains a URL: {text!r}")


def run_browser_tests(browser_path: str) -> tuple[dict, bytes]:
    report_box: dict = {}
    report_event = threading.Event()
    handler = functools.partial(
        TestServerHandler,
        directory=str(ROOT_DIR),
        report_box=report_box,
        report_event=report_event,
    )

    with ThreadingTCPServer(("127.0.0.1", 0), handler) as httpd:
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            url = f"http://127.0.0.1:{port}/tests/test_suite.html?report=1"
            with tempfile.TemporaryDirectory(prefix="wnepub_chrome_") as user_data_dir:
                cmd = [
                    browser_path,
                    "--headless=new",
                    "--disable-gpu",
                    "--no-first-run",
                    "--no-default-browser-check",
                    f"--user-data-dir={user_data_dir}",
                    url,
                ]
                proc = subprocess.Popen(
                    cmd,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                )
                try:
                    finished = report_event.wait(timeout=30)
                    if not finished:
                        rc = proc.poll()
                        stderr_text = ""
                        if rc is not None and proc.stderr:
                            stderr_text = proc.stderr.read()
                        raise AssertionError(
                            f"Timed out waiting for test_suite.html report (proc rc={rc}). {stderr_text[:500]}"
                        )
                finally:
                    if proc.poll() is None:
                        proc.terminate()
                        try:
                            proc.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            proc.kill()
                            proc.wait(timeout=5)
        finally:
            httpd.shutdown()

    if "error" in report_box:
        raise AssertionError(report_box["error"])
    payload = report_box.get("payload") or {}
    if payload.get("testDone") != "1":
        raise AssertionError(f"Expected testDone='1', got {payload.get('testDone')!r}")

    results_json = json.loads(payload.get("resultsText") or "{}")
    epub_b64 = (payload.get("epubBase64") or "").strip()
    if not epub_b64:
        raise AssertionError("#epub-base64 is empty.")
    epub_bytes = base64.b64decode(epub_b64)
    return results_json, epub_bytes


def verify_epub_archive(epub_bytes: bytes) -> dict:
    zf = zipfile.ZipFile(io.BytesIO(epub_bytes), "r")
    bad_file = zf.testzip()
    if bad_file is not None:
        raise AssertionError(f"ZIP CRC verification failed on entry: {bad_file}")

    infos = zf.infolist()
    if not infos:
        raise AssertionError("EPUB ZIP is empty.")

    # 1. mimetype must be entry 0, ZIP_STORED, exact bytes
    first = infos[0]
    if first.filename != "mimetype":
        raise AssertionError(f"Entry 0 must be 'mimetype', got {first.filename!r}")
    if first.compress_type != zipfile.ZIP_STORED:
        raise AssertionError(f"'mimetype' compress_type must be ZIP_STORED (0), got {first.compress_type}")
    mimetype_bytes = zf.read("mimetype")
    if mimetype_bytes != b"application/epub+zip":
        raise AssertionError(f"Unexpected mimetype bytes: {mimetype_bytes!r}")

    # 2. Parse all XML/XHTML/OPF/NCX entries with ElementTree
    xml_suffixes = (".xml", ".xhtml", ".opf", ".ncx")
    parsed_docs: dict[str, ET.Element] = {}
    raw_texts: dict[str, str] = {}
    for info in infos:
        if info.filename.lower().endswith(xml_suffixes):
            text = zf.read(info.filename).decode("utf-8")
            raw_texts[info.filename] = text
            parsed_docs[info.filename] = ET.fromstring(text)

    # 3. Validate copyright in META-INF/copyright.txt, content.opf, and XML comments
    copyright_txt = zf.read("META-INF/copyright.txt").decode("utf-8")
    if COPYRIGHT_STRING not in copyright_txt:
        raise AssertionError("META-INF/copyright.txt missing exact copyright string.")
    assert_no_timestamp_or_url(copyright_txt, "META-INF/copyright.txt")

    opf_root = parsed_docs["OEBPS/content.opf"]
    opf_ns = {"opf": "http://www.idpf.org/2007/opf", "dc": "http://purl.org/dc/elements/1.1/"}

    dc_rights = opf_root.find(".//dc:rights", opf_ns)
    if dc_rights is None or (dc_rights.text or "").strip() != COPYRIGHT_STRING:
        raise AssertionError(f"<dc:rights> mismatch: {dc_rights.text if dc_rights is not None else None!r}")
    assert_no_timestamp_or_url(dc_rights.text or "", "<dc:rights>")

    wn_copyright = None
    for meta_el in opf_root.findall(".//opf:meta", opf_ns):
        if meta_el.attrib.get("property") == "wn:copyright":
            wn_copyright = meta_el
            break
    if wn_copyright is None or (wn_copyright.text or "").strip() != COPYRIGHT_STRING:
        raise AssertionError("<meta property='wn:copyright'> missing or mismatch.")
    assert_no_timestamp_or_url(wn_copyright.text or "", "<meta property='wn:copyright'>")

    comment_files = ["OEBPS/content.opf", "OEBPS/nav.xhtml", "OEBPS/toc.ncx", "OEBPS/title.xhtml"]
    ch_files = sorted(name for name in raw_texts if re.match(r"^OEBPS/ch_\d+\.xhtml$", name))
    if len(ch_files) != 3:
        raise AssertionError(f"Expected 3 chapter XHTML files, got {ch_files}")
    comment_files.extend(ch_files)

    comment_re = re.compile(r"<!--(.*?)-->", re.DOTALL)
    for fname in comment_files:
        comments = comment_re.findall(raw_texts[fname])
        if not comments or not any(COPYRIGHT_STRING in c for c in comments):
            raise AssertionError(f"{fname} missing XML watermark comment with copyright string.")
        for c in comments:
            assert_no_timestamp_or_url(c, f"XML comment in {fname}")

    # 4. Ensure chapter <body> visible text has NO watermark (TTS cleanliness)
    xhtml_ns = {"x": "http://www.w3.org/1999/xhtml"}
    for ch_file in ch_files:
        ch_root = parsed_docs[ch_file]
        body_el = ch_root.find("x:body", xhtml_ns)
        if body_el is None:
            raise AssertionError(f"{ch_file} missing <body>")
        body_text = "".join(body_el.itertext())
        if "Top Talent" in body_text or "Bản quyền thuộc về" in body_text:
            raise AssertionError(f"{ch_file} <body> leaked watermark text: {body_text!r}")

    # 5. Validate OEBPS/title.xhtml
    title_text = "".join(parsed_docs["OEBPS/title.xhtml"].itertext())
    for expected in ("Truyện Kiểm Thử 😀", "Tác Giả Test", "Mô tả truyện dòng 1.", "Top Talent", "Bản quyền"):
        if expected not in title_text:
            raise AssertionError(f"OEBPS/title.xhtml missing expected text: {expected!r}")

    # 6. Validate OEBPS/content.opf spine & manifest
    nav_itemref = None
    for itemref in opf_root.findall(".//opf:spine/opf:itemref", opf_ns):
        if itemref.attrib.get("idref") == "nav":
            nav_itemref = itemref
            break
    if nav_itemref is None or nav_itemref.attrib.get("linear") != "no":
        raise AssertionError("OEBPS/content.opf missing <itemref idref='nav' linear='no'/>")

    for item in opf_root.findall(".//opf:manifest/opf:item", opf_ns):
        href = item.attrib.get("href", "")
        if "copyright.txt" in href:
            raise AssertionError(f"OEBPS/content.opf manifest must not list {href!r}")

    # 7. Validate OEBPS/cover.jpg exists and has JPEG magic bytes
    cover_bytes = zf.read("OEBPS/cover.jpg")
    if not cover_bytes.startswith(b"\xff\xd8\xff"):
        raise AssertionError("OEBPS/cover.jpg does not start with JPEG magic bytes FF D8 FF.")

    # 8. Validate chapter content fidelity (emoji, astral CJK, ad removal, dedup header, VIP order)
    ch1_body = parsed_docs["OEBPS/ch_00001.xhtml"].find("x:body", xhtml_ns)
    ch1_ps = ["".join(p.itertext()) for p in ch1_body.findall("x:p", xhtml_ns)]
    ch1_full = "\n".join(ch1_ps)
    if "😀" not in ch1_full or "𠀀" not in ch1_full:
        raise AssertionError(f"ch_00001.xhtml missing emoji/astral char: {ch1_full!r}")
    if "BASTORYPUSH" in ch1_full or "STORYPUSH" in ch1_full:
        raise AssertionError(f"ch_00001.xhtml leaked ad text: {ch1_full!r}")
    if any(p.startswith("Chương 1: Khởi đầu mới") for p in ch1_ps):
        raise AssertionError(f"ch_00001.xhtml did not strip duplicate Chương 1 header: {ch1_ps!r}")

    ch2_body = parsed_docs["OEBPS/ch_00002.xhtml"].find("x:body", xhtml_ns)
    ch2_ps = ["".join(p.itertext()) for p in ch2_body.findall("x:p", xhtml_ns)]
    expected_vip = ["Dòng thứ nhất.", "Dòng thứ hai.", "Dòng thứ ba."]
    if ch2_ps != expected_vip:
        raise AssertionError(f"ch_00002.xhtml VIP order mismatch: got {ch2_ps!r}, expected {expected_vip!r}")

    ch3_body = parsed_docs["OEBPS/ch_00003.xhtml"].find("x:body", xhtml_ns)
    ch3_text = "".join(ch3_body.itertext())
    if "không tải được hoặc chưa được mở khóa" not in ch3_text:
        raise AssertionError(f"ch_00003.xhtml missing placeholder notice: {ch3_text!r}")

    return {
        "entries": [i.filename for i in infos],
        "xml_validated_count": len(parsed_docs),
        "cover_bytes": len(cover_bytes),
        "epub_bytes": len(epub_bytes),
    }


def check_public_repo_clean() -> None:
    if not PUBLIC_REPO_DIR.exists():
        return
    proc = subprocess.run(
        ["git", "-C", str(PUBLIC_REPO_DIR), "status", "--short"],
        capture_output=True,
        text=True,
        encoding="utf-8",
        check=True,
    )
    if proc.stdout.strip():
        raise AssertionError(f"Public repo {PUBLIC_REPO_DIR} is not clean:\n{proc.stdout}")


def main() -> int:
    browser = find_browser()
    js_results, epub_bytes = run_browser_tests(browser)

    print(f"Browser: {browser}")
    print(
        f"JS Tests: {js_results.get('passed')}/{js_results.get('total')} passed "
        f"(failed={js_results.get('failed')})"
    )
    for item in js_results.get("results", []):
        status = "PASS" if item.get("passed") else "FAIL"
        print(f"  [{status}] {item.get('name')}")
        if not item.get("passed"):
            print(f"         {item.get('error')}")

    if js_results.get("failed", 1) != 0 or js_results.get("total", 0) == 0:
        print("FAIL: JS unit/integration tests failed.", file=sys.stderr)
        return 1

    epub_summary = verify_epub_archive(epub_bytes)
    print(
        f"EPUB ZIP/XML Validation: PASS "
        f"(size={epub_summary['epub_bytes']}B, entries={len(epub_summary['entries'])}, "
        f"xml_docs={epub_summary['xml_validated_count']}, cover_jpg={epub_summary['cover_bytes']}B)"
    )

    check_public_repo_clean()
    print("Public repo cleanliness (webnovel-scripts): PASS (clean)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
