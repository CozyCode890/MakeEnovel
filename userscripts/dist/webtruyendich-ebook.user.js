// ==UserScript==
// @name         WebTruyenDich Ebook Exporter (Batch + Cache)
// @namespace    local.makeenovel.webtruyendich
// @version      1.1.0
// @description  Tải và đóng gói Ebook EPUB/TXT trên webtruyendich.com theo từng đợt trên RAM, lưu cache IndexedDB, hỗ trợ Reader Cache & Ebook API.
// @homepageURL  https://github.com/CozyCode890/MakeEnovel
// @updateURL    https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webtruyendich-ebook.user.js
// @downloadURL  https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webtruyendich-ebook.user.js
// @match        https://webtruyendich.com/truyen/*
// @grant        GM_xmlhttpRequest
// @connect      cdn.jsdelivr.net
// @noframes
// @run-at       document-idle
// ==/UserScript==

/* Built by userscripts/tools/build.py — do not edit dist/ directly. */
(function () {
  'use strict';
  const MakeEnovelNS = Object.create(null);
  if (typeof globalThis !== 'undefined' && globalThis.__MAKEENOVEL_TEST__) {
    globalThis.MakeEnovelNS = MakeEnovelNS;
  }
(function () {
const NS = MakeEnovelNS;
const encoder = new TextEncoder();
let crcTable = null;
function getCrcTable() {
if (crcTable) return crcTable;
const table = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
let c = i;
for (let k = 0; k < 8; k++) {
c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
}
table[i] = c >>> 0;
}
crcTable = table;
return table;
}
function utf8Encode(str) {
return encoder.encode(str == null ? '' : String(str));
}
function toBytes(data) {
if (data == null) return new Uint8Array(0);
if (typeof data === 'string') return utf8Encode(data);
if (data instanceof Uint8Array) return data;
if (ArrayBuffer.isView(data)) {
return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}
if (data instanceof ArrayBuffer) return new Uint8Array(data);
return utf8Encode(String(data));
}
function crc32(data) {
const bytes = toBytes(data);
const table = getCrcTable();
let crc = 0xFFFFFFFF;
for (let i = 0; i < bytes.length; i++) {
crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
}
return (crc ^ 0xFFFFFFFF) >>> 0;
}
function getDosDateTime(date) {
const d = date instanceof Date ? date : new Date();
const year = d.getFullYear();
if (year < 1980) return { dosTime: 0x0000, dosDate: 0x5421 };
const dosTime = ((d.getHours() & 0x1F) << 11)
| ((d.getMinutes() & 0x3F) << 5)
| ((d.getSeconds() >> 1) & 0x1F);
const dosDate = (((year - 1980) & 0x7F) << 9)
| (((d.getMonth() + 1) & 0x0F) << 5)
| (d.getDate() & 0x1F);
return { dosTime, dosDate };
}
async function deflateRaw(bytes) {
if (typeof CompressionStream === 'undefined') return null;
try {
const cs = new CompressionStream('deflate-raw');
const writer = cs.writable.getWriter();
const reader = cs.readable.getReader();
const chunks = [];
let totalLen = 0;
const readAll = async () => {
while (true) {
const { value, done } = await reader.read();
if (done) break;
if (value && value.byteLength) {
chunks.push(value);
totalLen += value.byteLength;
}
}
};
await Promise.all([writer.write(bytes).then(() => writer.close()), readAll()]);
const out = new Uint8Array(totalLen);
let offset = 0;
for (let i = 0; i < chunks.length; i++) {
out.set(chunks[i], offset);
offset += chunks[i].byteLength;
}
return out;
} catch (_) {
return null;
}
}
function writeLocalEntry(out, view, offset, e) {
view.setUint32(offset, 0x04034B50, true);
view.setUint16(offset + 4, 20, true);
view.setUint16(offset + 6, 0x0800, true);
view.setUint16(offset + 8, e.method, true);
view.setUint16(offset + 10, e.dosTime, true);
view.setUint16(offset + 12, e.dosDate, true);
view.setUint32(offset + 14, e.crc, true);
view.setUint32(offset + 18, e.compressedSize, true);
view.setUint32(offset + 22, e.uncompressedSize, true);
view.setUint16(offset + 26, e.nameBytes.byteLength, true);
view.setUint16(offset + 28, 0, true);
let pos = offset + 30;
out.set(e.nameBytes, pos);
pos += e.nameBytes.byteLength;
out.set(e.payload, pos);
return pos + e.compressedSize;
}
function writeCentralEntry(out, view, offset, e, localOffset) {
view.setUint32(offset, 0x02014B50, true);
view.setUint16(offset + 4, 20, true);
view.setUint16(offset + 6, 20, true);
view.setUint16(offset + 8, 0x0800, true);
view.setUint16(offset + 10, e.method, true);
view.setUint16(offset + 12, e.dosTime, true);
view.setUint16(offset + 14, e.dosDate, true);
view.setUint32(offset + 16, e.crc, true);
view.setUint32(offset + 20, e.compressedSize, true);
view.setUint32(offset + 24, e.uncompressedSize, true);
view.setUint16(offset + 28, e.nameBytes.byteLength, true);
view.setUint16(offset + 30, 0, true);
view.setUint16(offset + 32, 0, true);
view.setUint16(offset + 34, 0, true);
view.setUint16(offset + 36, 0, true);
view.setUint32(offset + 38, 0, true);
view.setUint32(offset + 42, localOffset, true);
const pos = offset + 46;
out.set(e.nameBytes, pos);
return pos + e.nameBytes.byteLength;
}
function writeEndOfCentralDir(view, offset, count, centralDirSize, centralDirOffset) {
view.setUint32(offset, 0x06054B50, true);
view.setUint16(offset + 4, 0, true);
view.setUint16(offset + 6, 0, true);
view.setUint16(offset + 8, count, true);
view.setUint16(offset + 10, count, true);
view.setUint32(offset + 12, centralDirSize, true);
view.setUint32(offset + 16, centralDirOffset, true);
view.setUint16(offset + 20, 0, true);
}
function assembleZip(entries) {
let localSize = 0;
let centralSize = 0;
for (let i = 0; i < entries.length; i++) {
localSize += 30 + entries[i].nameBytes.byteLength + entries[i].compressedSize;
centralSize += 46 + entries[i].nameBytes.byteLength;
}
const out = new Uint8Array(localSize + centralSize + 22);
const view = new DataView(out.buffer);
const localOffsets = new Uint32Array(entries.length);
let offset = 0;
for (let i = 0; i < entries.length; i++) {
localOffsets[i] = offset;
offset = writeLocalEntry(out, view, offset, entries[i]);
}
const centralOffset = offset;
for (let i = 0; i < entries.length; i++) {
offset = writeCentralEntry(out, view, offset, entries[i], localOffsets[i]);
}
writeEndOfCentralDir(view, offset, entries.length, centralSize, centralOffset);
return out;
}
function create() {
const entries = [];
function pushEntry(path, raw, payload, method, date) {
const nameBytes = utf8Encode(String(path).replace(/^\/+/, ''));
const { dosTime, dosDate } = getDosDateTime(date);
entries.push({
nameBytes,
crc: crc32(raw),
method,
dosTime,
dosDate,
uncompressedSize: raw.byteLength,
compressedSize: payload.byteLength,
payload
});
}
function addStored(path, data, date) {
const raw = toBytes(data);
pushEntry(path, raw, raw, 0, date);
}
async function addDeflated(path, data, date) {
const raw = toBytes(data);
const deflated = await deflateRaw(raw);
if (deflated && deflated.byteLength < raw.byteLength) {
pushEntry(path, raw, deflated, 8, date);
} else {
pushEntry(path, raw, raw, 0, date);
}
}
async function addFile(path, data, options) {
const opts = options || {};
const raw = toBytes(data);
if (!opts.store && raw.byteLength >= 64) {
await addDeflated(path, raw, opts.date);
} else {
addStored(path, raw, opts.date);
}
}
return {
addFile,
addStored,
addDeflated,
toUint8Array: () => assembleZip(entries),
toBlob: (mimeType) => new Blob([assembleZip(entries)], { type: mimeType || 'application/zip' })
};
}
NS.ZipWriter = { create, crc32, utf8Encode };
})();
(function () {
const NS = MakeEnovelNS;
const ILLEGAL_XML_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
function stripIllegalXml(str) {
return String(str == null ? '' : str).replace(ILLEGAL_XML_RE, '');
}
function escapeXml(str) {
return stripIllegalXml(str)
.replace(/&/g, '&amp;')
.replace(/</g, '&lt;')
.replace(/>/g, '&gt;')
.replace(/"/g, '&quot;')
.replace(/'/g, '&#39;');
}
function contentToParagraphs(raw) {
if (!raw) return [];
let text = stripIllegalXml(raw)
.replace(/\r\n/g, '\n')
.replace(/\r/g, '\n')
.replace(/<br\s*\/?>/gi, '\n')
.replace(/<\/p>\s*<p[^>]*>/gi, '\n')
.replace(/<[^>]+>/g, '');
const lines = text.split('\n');
const paragraphs = [];
for (let i = 0; i < lines.length; i++) {
const line = lines[i].trim();
if (line) paragraphs.push(line);
}
return paragraphs;
}
function padChapterIndex(index) {
return String(index).padStart(4, '0');
}
function sanitizeFilename(name) {
const cleaned = String(name || 'ebook')
.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
.replace(/\s+/g, ' ')
.trim();
return cleaned || 'ebook';
}
function buildStyleCss() {
return [
'body {',
'  font-family: Georgia, "Times New Roman", serif;',
'  line-height: 1.7;',
'  margin: 1em 1.2em;',
'  color: #1a1a1a;',
'}',
'h1, h2 {',
'  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;',
'  line-height: 1.35;',
'  margin: 0 0 1em 0;',
'}',
'h2.chapter-title {',
'  font-size: 1.35em;',
'  border-bottom: 1px solid #d1d5db;',
'  padding-bottom: 0.4em;',
'}',
'p {',
'  margin: 0 0 0.85em 0;',
'  text-indent: 1.5em;',
'  text-align: justify;',
'}',
'.cover-wrap {',
'  text-align: center;',
'  margin: 0;',
'  padding: 0;',
'}',
'.cover-wrap img {',
'  max-width: 100%;',
'  max-height: 95vh;',
'  height: auto;',
'}'
].join('\n');
}
function buildCoverXhtml(title) {
return `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi"><head><meta charset="UTF-8"/><title>${escapeXml(title || 'Cover')}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><div class="cover-wrap"><img src="cover.jpg" alt="${escapeXml(title || 'Cover')}"/></div></body></html>`;
}
function buildChapterXhtml(chapterTitle, paragraphs, lang) {
const bodyHtml = paragraphs
.map((p) => `  <p>${escapeXml(p)}</p>`)
.join('\n');
return `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXml(lang || 'vi')}"><head><meta charset="UTF-8"/><title>${escapeXml(chapterTitle)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><h2 class="chapter-title">${escapeXml(chapterTitle)}</h2>
${bodyHtml}
</body></html>`;
}
function buildNavXhtml(bookTitle, chapterEntries, lang) {
const items = chapterEntries
.map((ch) => `      <li><a href="${ch.href}">${escapeXml(ch.title)}</a></li>`)
.join('\n');
return `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(lang || 'vi')}"><head><meta charset="UTF-8"/><title>${escapeXml(bookTitle)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><nav epub:type="toc" id="toc"><h1>Mục lục</h1><ol>
${items}
</ol></nav></body></html>`;
}
function buildTocNcx(uid, bookTitle, chapterEntries) {
const navPoints = chapterEntries
.map((ch, idx) => `    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}"><navLabel><text>${escapeXml(ch.title)}</text></navLabel><content src="${ch.href}"/></navPoint>`)
.join('\n');
return `<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${escapeXml(uid)}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${escapeXml(bookTitle)}</text></docTitle><navMap>
${navPoints}
</navMap></ncx>`;
}
function buildContentOpf({ uid, title, author, description, lang, modifiedIso, chapterEntries, hasCover }) {
const manifestItems = [
'    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
'    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
'    <item id="style" href="style.css" media-type="text/css"/>'
];
const spineItems = [];
if (hasCover) {
manifestItems.push('    <item id="cover-image" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>');
manifestItems.push('    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
spineItems.push('    <itemref idref="cover"/>');
}
for (let i = 0; i < chapterEntries.length; i++) {
const ch = chapterEntries[i];
manifestItems.push(`    <item id="${ch.id}" href="${ch.href}" media-type="application/xhtml+xml"/>`);
spineItems.push(`    <itemref idref="${ch.id}"/>`);
}
const coverMeta = hasCover ? '\n    <meta name="cover" content="cover-image"/>' : '';
const descXml = description
? `\n    <dc:description>${escapeXml(description)}</dc:description>`
: '';
const guideXml = hasCover
? `\n  <guide>\n    <reference type="cover" title="Cover" href="cover.xhtml"/>\n  </guide>`
: '';
return `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="${escapeXml(lang || 'vi')}"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="BookId">${escapeXml(uid)}</dc:identifier><dc:title>${escapeXml(title)}</dc:title><dc:creator>${escapeXml(author || 'Unknown')}</dc:creator><dc:language>${escapeXml(lang || 'vi')}</dc:language>${descXml}
<meta property="dcterms:modified">${escapeXml(modifiedIso)}</meta>${coverMeta}
</metadata><manifest>
${manifestItems.join('\n')}
</manifest><spine toc="ncx">
${spineItems.join('\n')}
</spine>${guideXml}
</package>`;
}
async function buildEpub(options) {
const {
novelId,
title,
author,
description,
lang = 'vi',
chapters = [],
coverBytes = null,
onProgress
} = options || {};
if (!NS.ZipWriter) {
throw new Error('ZipWriter module is not loaded');
}
const zip = NS.ZipWriter.create();
const uid = `urn:uuid:wtd-novel-${novelId || '0'}`;
const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const hasCover = Boolean(coverBytes && coverBytes.byteLength > 0);
await zip.addFile('mimetype', 'application/epub+zip', { store: true });
const containerXml = `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
await zip.addFile('META-INF/container.xml', containerXml);
await zip.addFile('OEBPS/style.css', buildStyleCss());
if (hasCover) {
await zip.addFile('OEBPS/cover.jpg', coverBytes, { store: true });
await zip.addFile('OEBPS/cover.xhtml', buildCoverXhtml(title));
}
const chapterEntries = [];
const total = chapters.length;
for (let i = 0; i < total; i++) {
const ch = chapters[i];
const idxStr = padChapterIndex(i + 1);
const id = `ch_${idxStr}`;
const href = `${id}.xhtml`;
const chTitle = (ch.title || `Chương ${ch.seq || i + 1}`).trim();
const paragraphs = contentToParagraphs(ch.content);
await zip.addFile(`OEBPS/${href}`, buildChapterXhtml(chTitle, paragraphs, lang));
chapterEntries.push({ id, href, title: chTitle });
if (typeof onProgress === 'function' && (i % 25 === 0 || i === total - 1)) {
onProgress(i + 1, total);
}
}
await zip.addFile('OEBPS/nav.xhtml', buildNavXhtml(title, chapterEntries, lang));
await zip.addFile('OEBPS/toc.ncx', buildTocNcx(uid, title, chapterEntries));
await zip.addFile('OEBPS/content.opf', buildContentOpf({
uid,
title,
author,
description,
lang,
modifiedIso,
chapterEntries,
hasCover
}));
return {
bytes: zip.toUint8Array(),
blob: zip.toBlob('application/epub+zip')
};
}
function buildTxt({ title, author, chapters = [] }) {
const parts = [];
if (title) parts.push(String(title).trim());
if (author) parts.push(`Tác giả: ${String(author).trim()}`);
parts.push('='.repeat(40));
parts.push('');
for (let i = 0; i < chapters.length; i++) {
const ch = chapters[i];
const chTitle = (ch.title || `Chương ${ch.seq || i + 1}`).trim();
const paragraphs = contentToParagraphs(ch.content);
parts.push(chTitle);
parts.push('');
for (let j = 0; j < paragraphs.length; j++) {
parts.push(paragraphs[j]);
}
parts.push('');
parts.push('');
}
const text = parts.join('\n');
return {
text,
blob: new Blob([text], { type: 'text/plain;charset=utf-8' })
};
}
function triggerDownload(blob, filename) {
const url = URL.createObjectURL(blob);
const a = document.createElement('a');
a.href = url;
a.download = sanitizeFilename(filename);
a.style.display = 'none';
document.body.appendChild(a);
a.click();
setTimeout(() => {
try { a.remove(); } catch (_) {}
try { URL.revokeObjectURL(url); } catch (_) {}
}, 3000);
}
NS.EpubBuilder = {
buildEpub,
buildTxt,
contentToParagraphs,
sanitizeFilename,
triggerDownload
};
})();
(function () {
const NS = MakeEnovelNS;
const DB_NAME = 'wtd_epub_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'chapters';
const INDEX_BY_SCOPE = 'by_scope';
const MIN_VALID_CHARS = 200;
let dbPromise = null;
let useMemoryFallback = false;
const memoryStore = new Map();
function normalizeScope(novelId, sourceId, targetLang) {
return {
novelId: Number(novelId),
sourceId: Number(sourceId),
targetLang: String(targetLang || 'vi').trim().toLowerCase()
};
}
function makeScopeKey(novelId, sourceId, targetLang) {
const s = normalizeScope(novelId, sourceId, targetLang);
return `${s.novelId}|${s.sourceId}|${s.targetLang}`;
}
function getMemoryScopeMap(scopeKey, createIfMissing) {
let map = memoryStore.get(scopeKey);
if (!map && createIfMissing) {
map = new Map();
memoryStore.set(scopeKey, map);
}
return map || null;
}
function openDatabase() {
if (useMemoryFallback) return Promise.resolve(null);
if (dbPromise) return dbPromise;
if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.open !== 'function') {
useMemoryFallback = true;
return Promise.resolve(null);
}
dbPromise = new Promise((resolve) => {
let req;
try {
req = indexedDB.open(DB_NAME, DB_VERSION);
} catch (_) {
useMemoryFallback = true;
dbPromise = null;
resolve(null);
return;
}
req.onupgradeneeded = () => {
try {
const db = req.result;
let store;
if (!db.objectStoreNames.contains(STORE_NAME)) {
store = db.createObjectStore(STORE_NAME, {
keyPath: ['novelId', 'sourceId', 'targetLang', 'chapterUrl']
});
} else {
store = req.transaction.objectStore(STORE_NAME);
}
if (!store.indexNames.contains(INDEX_BY_SCOPE)) {
store.createIndex(INDEX_BY_SCOPE, ['novelId', 'sourceId', 'targetLang'], { unique: false });
}
} catch (_) {
}
};
req.onsuccess = () => {
const db = req.result;
db.onversionchange = () => {
try { db.close(); } catch (_) {}
dbPromise = null;
};
db.onclose = () => {
dbPromise = null;
};
resolve(db);
};
req.onerror = () => {
useMemoryFallback = true;
dbPromise = null;
resolve(null);
};
req.onblocked = () => {
useMemoryFallback = true;
dbPromise = null;
resolve(null);
};
});
return dbPromise;
}
function requestToPromise(req) {
return new Promise((resolve, reject) => {
req.onsuccess = () => resolve(req.result);
req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
});
}
function transactionComplete(tx) {
return new Promise((resolve, reject) => {
tx.oncomplete = () => resolve();
tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
});
}
async function withStore(mode, fn, fallbackFn) {
const db = await openDatabase();
if (!db) return fallbackFn();
try {
const tx = db.transaction(STORE_NAME, mode);
const store = tx.objectStore(STORE_NAME);
return await fn(store, tx);
} catch (_) {
useMemoryFallback = true;
dbPromise = null;
return fallbackFn();
}
}
async function putChapter(record) {
if (!record || !record.chapterUrl) return null;
const s = normalizeScope(record.novelId, record.sourceId, record.targetLang);
if (!Number.isFinite(s.novelId) || !Number.isFinite(s.sourceId)) return null;
const content = String(record.content || '');
const item = {
novelId: s.novelId,
sourceId: s.sourceId,
targetLang: s.targetLang,
chapterUrl: String(record.chapterUrl),
seq: Number.isFinite(Number(record.seq)) ? Number(record.seq) : 0,
title: String(record.title || ''),
content,
charCount: content.trim().length,
translator: String(record.translator || ''),
updatedAt: Date.now()
};
const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);
const toMemory = () => {
const map = getMemoryScopeMap(scopeKey, true);
map.set(item.chapterUrl, { ...item });
return item;
};
return withStore(
'readwrite',
async (store, tx) => {
store.put(item);
await transactionComplete(tx);
return item;
},
toMemory
);
}
async function getChapter(novelId, sourceId, targetLang, chapterUrl) {
const s = normalizeScope(novelId, sourceId, targetLang);
const url = String(chapterUrl || '');
if (!url) return null;
const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);
const fromMemory = () => {
const map = getMemoryScopeMap(scopeKey, false);
const rec = map ? map.get(url) : null;
return rec ? { ...rec } : null;
};
return withStore(
'readonly',
async (store) => {
const res = await requestToPromise(store.get([s.novelId, s.sourceId, s.targetLang, url]));
return res || null;
},
fromMemory
);
}
async function getCachedSummary(novelId, sourceId, targetLang, minValidChars) {
const s = normalizeScope(novelId, sourceId, targetLang);
const threshold = Number.isFinite(minValidChars) ? minValidChars : MIN_VALID_CHARS;
const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);
const buildSummary = () => ({
totalCount: 0,
validCount: 0,
maxSeq: 0,
validUrls: new Set(),
allUrls: new Set()
});
const ingest = (summary, rec) => {
if (!rec || !rec.chapterUrl) return;
summary.totalCount += 1;
summary.allUrls.add(rec.chapterUrl);
const len = Number.isFinite(rec.charCount)
? rec.charCount
: String(rec.content || '').trim().length;
if (len >= threshold) {
summary.validCount += 1;
summary.validUrls.add(rec.chapterUrl);
if (Number.isFinite(rec.seq) && rec.seq > summary.maxSeq) {
summary.maxSeq = rec.seq;
}
}
};
const fromMemory = () => {
const summary = buildSummary();
const map = getMemoryScopeMap(scopeKey, false);
if (map) {
for (const rec of map.values()) {
ingest(summary, rec);
}
}
return summary;
};
return withStore(
'readonly',
async (store) => {
const summary = buildSummary();
const index = store.index(INDEX_BY_SCOPE);
const range = IDBKeyRange.only([s.novelId, s.sourceId, s.targetLang]);
await new Promise((resolve, reject) => {
const req = index.openCursor(range);
req.onsuccess = () => {
const cursor = req.result;
if (cursor) {
ingest(summary, cursor.value);
cursor.continue();
} else {
resolve();
}
};
req.onerror = () => reject(req.error || new Error('Cursor failed'));
});
return summary;
},
fromMemory
);
}
async function getOrderedChapters(novelId, sourceId, targetLang, orderedChapters, minValidChars) {
const s = normalizeScope(novelId, sourceId, targetLang);
const threshold = Number.isFinite(minValidChars) ? minValidChars : MIN_VALID_CHARS;
const out = [];
for (let i = 0; i < orderedChapters.length; i++) {
const ch = orderedChapters[i];
const rec = await getChapter(s.novelId, s.sourceId, s.targetLang, ch.slug);
if (!rec) continue;
const len = Number.isFinite(rec.charCount)
? rec.charCount
: String(rec.content || '').trim().length;
if (len < threshold) continue;
out.push({
seq: ch.seq != null ? ch.seq : rec.seq,
title: ch.title || rec.title,
content: rec.content,
chapterUrl: ch.slug
});
}
return out;
}
async function clearScope(novelId, sourceId, targetLang) {
const s = normalizeScope(novelId, sourceId, targetLang);
const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);
memoryStore.delete(scopeKey);
await withStore(
'readwrite',
async (store, tx) => {
const index = store.index(INDEX_BY_SCOPE);
const range = IDBKeyRange.only([s.novelId, s.sourceId, s.targetLang]);
const req = index.openCursor(range);
req.onsuccess = () => {
const cursor = req.result;
if (cursor) {
cursor.delete();
cursor.continue();
}
};
await transactionComplete(tx);
},
() => undefined
);
}
function isUsingMemoryFallback() {
return useMemoryFallback;
}
NS.CacheStore = {
MIN_VALID_CHARS,
putChapter,
getChapter,
getCachedSummary,
getOrderedChapters,
clearScope,
isUsingMemoryFallback
};
})();
(function () {
const NS = MakeEnovelNS;
const MIN_VALID_CHARS = 200;
const READER_IDLE_TIMEOUT_MS = 75000;
const READER_TTFB_TIMEOUT_MS = 30000;
const META_CACHE_PREFIX = 'wtd_novel_meta_v1:';
const ERROR_PREFIXES = [
'[__STREAM_ERROR__]:',
'[STREAM ERROR]:',
'[PROMPT ERROR]:',
'[TRANSLATE ERROR]:',
'[ERROR]:'
];
const ERROR_PATTERNS = [
'[__STREAM_ERROR__]',
'[STREAM ERROR]',
'[PROMPT ERROR]',
'[TRANSLATE ERROR]',
'[ERROR]',
'SERVER QUÁ TẢI',
'Truyện này chưa có memory',
'Vui lòng đăng nhập',
'Load failed',
'Loading...',
'Unexpected token',
'Failed to fetch',
'The model is overloaded',
'network error',
'TRANSLATE ERROR',
'You exceeded your current quota',
'quota exceeded',
'RESOURCE_EXHAUSTED',
'Rate limit exceeded',
'API key not valid',
'All API keys have exhausted',
'Prompt blocked by PROHIBITED_CONTENT',
'CAPTCHA',
'This model is currently experiencing high demand',
'Rất tiếc, đã xảy ra lỗi hệ thống',
'An internal error has occurred',
'Sorry, an error occurred'
];
const ERROR_JSON_RE = /"error"\s*:/i;
const TRANSLATORS = [
{ id: 'gemini-4', label: 'Gemini 4 (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
{ id: 'gemini-4-pro', label: 'Gemini 4 Pro (AI)', supportsMemory: true, supportsKey: true, supportsFree: false },
{ id: 'gemini-3.8', label: 'Gemini 3.8 (Free AI)', supportsMemory: true, supportsKey: false, supportsFree: true },
{ id: 'gemini-3.8-turbo', label: 'Gemini 3.8 Turbo (Free AI)', supportsMemory: true, supportsKey: false, supportsFree: true },
{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
{ id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
{ id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
{ id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
{ id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
{ id: 'gemma-4-31b-it', label: 'Gemma 4 31B IT (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
{ id: 'google', label: 'Google Dịch (không AI Memory)', supportsMemory: false, supportsKey: true, supportsFree: true }
];
const TARGET_LANGS = (
'vi:Tiếng Việt|en:English|ko:한국어|ja:日本語|zh:中文|th:ไทย|fr:Français|de:Deutsch|es:Español|'
+ 'pt:Português|ru:Русский|id:Bahasa Indonesia|it:Italiano|ar:العربية|hi:हिन्दी|tr:Türkçe|'
+ 'pl:Polski|nl:Nederlands|tl:Filipino|ms:Bahasa Melayu|my:မြန်မာ'
).split('|').map((item) => {
const [code, name] = item.split(':');
return { code, label: `${name} (${code})` };
});
NS.SiteConstants = {
MIN_VALID_CHARS,
READER_IDLE_TIMEOUT_MS,
READER_TTFB_TIMEOUT_MS,
META_CACHE_PREFIX,
ERROR_PREFIXES,
ERROR_PATTERNS,
ERROR_JSON_RE,
TRANSLATORS,
TARGET_LANGS
};
})();
(function () {
const NS = MakeEnovelNS;
function fetchBlobWithGm(url) {
return new Promise((resolve, reject) => {
if (typeof GM_xmlhttpRequest !== 'function') {
reject(new Error('GM_xmlhttpRequest unavailable'));
return;
}
GM_xmlhttpRequest({
method: 'GET',
url,
responseType: 'blob',
onload: (resp) => {
if (resp.status >= 200 && resp.status < 300 && resp.response) {
resolve(resp.response);
} else {
reject(new Error(`GM_xmlhttpRequest HTTP ${resp.status}`));
}
},
onerror: () => reject(new Error('GM_xmlhttpRequest network error'))
});
});
}
async function decodeImageSource(blob) {
if (typeof createImageBitmap === 'function') {
const bitmap = await createImageBitmap(blob);
return {
source: bitmap,
width: bitmap.width,
height: bitmap.height,
cleanup: () => { try { bitmap.close(); } catch (_) {} }
};
}
const objUrl = URL.createObjectURL(blob);
const img = await new Promise((resolve, reject) => {
const el = new Image();
el.onload = () => resolve(el);
el.onerror = () => {
URL.revokeObjectURL(objUrl);
reject(new Error('Image decode failed'));
};
el.src = objUrl;
});
return {
source: img,
width: img.naturalWidth || img.width,
height: img.naturalHeight || img.height,
cleanup: () => { try { URL.revokeObjectURL(objUrl); } catch (_) {} }
};
}
async function convertBlobToJpegBytes(blob) {
const decoded = await decodeImageSource(blob);
try {
if (!decoded.width || !decoded.height) return null;
const canvas = document.createElement('canvas');
canvas.width = decoded.width;
canvas.height = decoded.height;
const ctx = canvas.getContext('2d');
ctx.fillStyle = '#ffffff';
ctx.fillRect(0, 0, decoded.width, decoded.height);
ctx.drawImage(decoded.source, 0, 0, decoded.width, decoded.height);
const jpegBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
if (!jpegBlob) return null;
return new Uint8Array(await jpegBlob.arrayBuffer());
} finally {
decoded.cleanup();
}
}
async function fetchCoverAsJpeg(coverUrl) {
if (!coverUrl) return null;
try {
let blob = null;
try {
const res = await fetch(coverUrl, { mode: 'cors' });
if (res.ok) blob = await res.blob();
} catch (_) {}
if (!blob) blob = await fetchBlobWithGm(coverUrl);
return blob ? await convertBlobToJpegBytes(blob) : null;
} catch (_) {
return null;
}
}
NS.SiteCover = { fetchCoverAsJpeg };
})();
(function () {
const NS = MakeEnovelNS;
const C = NS.SiteConstants;
function getTranslatorsForMode(apiMode, isFree) {
if (apiMode === 'reader' && isFree) {
return C.TRANSLATORS.filter((t) => t.supportsFree);
}
return C.TRANSLATORS.filter((t) => t.supportsKey);
}
function detectPageMode(pathname) {
const p = String(pathname || (typeof location !== 'undefined' ? location.pathname : ''));
const ebookMatch = p.match(/^\/truyen\/([^/]+)\/ebook\/?$/i);
if (ebookMatch) {
return { mode: 'ebook', slug: decodeURIComponent(ebookMatch[1]), chapterSlug: null };
}
const novelMatch = p.match(/^\/truyen\/([^/]+)\/?$/i);
if (novelMatch) {
return { mode: 'novel', slug: decodeURIComponent(novelMatch[1]), chapterSlug: null };
}
const chapterMatch = p.match(/^\/truyen\/([^/]+)\/(.+?)\/?$/i);
if (chapterMatch) {
const restParts = chapterMatch[2].split('/').filter(Boolean);
const lastSeg = restParts[restParts.length - 1] || '';
return { mode: 'chapter', slug: decodeURIComponent(chapterMatch[1]), chapterSlug: decodeURIComponent(lastSeg) };
}
return { mode: 'other', slug: null, chapterSlug: null };
}
function hasHumanPass(cookieStr) {
const raw = typeof cookieStr === 'string'
? cookieStr
: (typeof document !== 'undefined' ? document.cookie : '');
const m = raw.match(/(?:^|;\s*)cf_pass_exp=(\d+)/);
if (!m) return false;
const exp = Number(m[1]);
return Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000) + 10;
}
function unwrapAstroValue(v) {
if (!Array.isArray(v) || v.length !== 2) return v;
const [tag, val] = v;
if (tag === 1 && Array.isArray(val)) return val.map(unwrapAstroValue);
if (tag === 0 && val && typeof val === 'object' && !Array.isArray(val)) {
const out = {};
for (const k of Object.keys(val)) out[k] = unwrapAstroValue(val[k]);
return out;
}
return val;
}
function parseAstroIslandProps(island) {
if (!island) return null;
const rawProps = island.getAttribute('props');
if (!rawProps) return null;
try {
const parsed = JSON.parse(rawProps);
const out = {};
for (const k of Object.keys(parsed)) out[k] = unwrapAstroValue(parsed[k]);
return out;
} catch (_) {
return null;
}
}
function extractNovelProps(doc) {
const rootDoc = doc || document;
const ebookIsland = rootDoc.querySelector('astro-island[component-url*="EbookBuilder"]');
let merged = {};
if (ebookIsland) {
merged = parseAstroIslandProps(ebookIsland) || {};
} else {
const islands = rootDoc.querySelectorAll('astro-island[props]');
for (let i = 0; i < islands.length; i++) {
const p = parseAstroIslandProps(islands[i]);
if (p) Object.assign(merged, p);
}
}
const novelId = Number(merged.novelId ?? merged.novel_id);
if (!Number.isFinite(novelId) || novelId <= 0) return null;
const imgEl = rootDoc.querySelector('img[src*="/thumb/"], img[src*="cdn.jsdelivr.net"]');
const ogImg = rootDoc.querySelector('meta[property="og:image"]');
const coverUrl = (imgEl && imgEl.getAttribute('src')) || (ogImg && ogImg.getAttribute('content')) || '';
const defaultSourceId = Number(merged.defaultSourceId ?? merged.sourceId ?? merged.source_id);
return {
novelId,
novelTitle: String(merged.novelTitle || merged.novel_title || ''),
novelSlug: String(merged.novelSlug || merged.novel_slug || ''),
author: String(merged.author || ''),
description: String(merged.description || ''),
locale: String(merged.locale || 'vi'),
defaultSourceId: Number.isFinite(defaultSourceId) && defaultSourceId > 0 ? defaultSourceId : 4,
defaultSourceName: String(merged.defaultSourceName || merged.sourceName || ''),
sources: Array.isArray(merged.sources) ? merged.sources : [],
coverUrl
};
}
async function loadNovelPropsForPage(pageInfo, doc) {
const fromDom = extractNovelProps(doc || document);
if (fromDom && fromDom.novelTitle && fromDom.sources.length > 0) return fromDom;
const slug = pageInfo && pageInfo.slug;
if (!slug) return fromDom;
const sourceOverride = fromDom && fromDom.defaultSourceId ? { defaultSourceId: fromDom.defaultSourceId } : {};
try {
const cachedRaw = sessionStorage.getItem(C.META_CACHE_PREFIX + slug);
if (cachedRaw) {
const cached = JSON.parse(cachedRaw);
if (cached && Number.isFinite(cached.novelId) && cached.novelId > 0) {
return { ...cached, ...sourceOverride };
}
}
} catch (_) {}
try {
const res = await fetch(`/truyen/${encodeURIComponent(slug)}/ebook`, { method: 'GET', credentials: 'include' });
if (res.ok) {
const parsedDoc = new DOMParser().parseFromString(await res.text(), 'text/html');
const fromEbook = extractNovelProps(parsedDoc);
if (fromEbook && Number.isFinite(fromEbook.novelId)) {
try { sessionStorage.setItem(C.META_CACHE_PREFIX + slug, JSON.stringify(fromEbook)); } catch (_) {}
return { ...fromEbook, ...sourceOverride };
}
}
} catch (_) {}
return fromDom;
}
function readSiteTranslatorPrefs() {
const defaults = { translator: 'gemini-4', isFree: true, useMemory: true, targetLang: '' };
try {
const raw = localStorage.getItem('novels_translator_prefs_v2');
if (!raw) return defaults;
const parsed = JSON.parse(raw);
const validIds = new Set(C.TRANSLATORS.map((t) => t.id));
const translator = validIds.has(parsed.translator) ? parsed.translator : defaults.translator;
const isFree = typeof parsed.isFree === 'boolean' ? parsed.isFree : defaults.isFree;
const useMemory = translator === 'google' ? false : (typeof parsed.useMemory === 'boolean' ? parsed.useMemory : true);
return { translator, isFree, useMemory, targetLang: typeof parsed.targetLang === 'string' ? parsed.targetLang : '' };
} catch (_) {
return defaults;
}
}
async function fetchMe() {
const res = await fetch('/api/me', { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include' });
if (!res.ok) return { authenticated: false, username: '', geminiKeys: 0, maxConcurrency: 1 };
const data = await res.json().catch(() => ({}));
const username = typeof data.username === 'string' ? data.username.trim() : '';
const geminiKeys = Number(data?.api_key_counts?.gemini) || 0;
return {
authenticated: Boolean(username),
username,
geminiKeys,
maxConcurrency: Math.min(Math.max(1, geminiKeys || 1), 10),
raw: data
};
}
function decodeTocRows(rows) {
if (!Array.isArray(rows)) return [];
const list = [];
for (let i = 0; i < rows.length; i++) {
const r = rows[i];
if (!Array.isArray(r) || r.length < 5) continue;
const flags = Number(r[4]) || 0;
const slug = String(r[2] || '');
if (!slug || (flags & 1) !== 0 || (flags & 4) === 0) continue;
const seq = r[1] != null ? Number(r[1]) : (i + 1);
list.push({
id: Number(r[0]),
seq,
slug,
title: String(r[3] || `Chương ${seq}`),
flags,
isVip: (flags & 2) !== 0,
isTranslated: (flags & 8) !== 0
});
}
return list;
}
async function fetchToc(novelId, sourceId, signal) {
const url = `/data/toc.json?novelId=${encodeURIComponent(novelId)}&sourceId=${encodeURIComponent(sourceId)}`;
const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include', signal });
if (!res.ok) throw new Error(`Không thể tải mục lục (HTTP ${res.status})`);
const data = await res.json();
const chapters = decodeTocRows(data.rows);
return {
sourceId: Number(data.sourceId || sourceId),
sourceName: String(data.sourceName || ''),
totalRaw: Number(data.total || chapters.length),
etag: data.etag || '',
chapters
};
}
function makeApiError(message, options) {
const opts = options || {};
const err = new Error(message);
err.code = opts.code || '';
err.status = opts.status || 0;
err.fatal = Boolean(opts.fatal);
err.captchaRequired = Boolean(opts.captchaRequired);
err.retryAfterSec = Number(opts.retryAfterSec) || 0;
return err;
}
function validateChapterContent(text, minValidChars) {
const threshold = Number.isFinite(minValidChars) ? Math.max(1, minValidChars) : C.MIN_VALID_CHARS;
const trimmed = String(text || '').trim();
if (trimmed.length < threshold) {
return { ok: false, reason: `Nội dung quá ngắn (${trimmed.length} < ${threshold} ký tự)`, fatal: false };
}
if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
try {
const obj = JSON.parse(trimmed);
if (obj && (obj.code === 'ALL_KEYS_EXHAUSTED' || obj.error || obj.detail)) {
const isCaptcha = obj.code === 'CAPTCHA_REQUIRED' || obj.code === 'CAPTCHA_FAILED';
return {
ok: false,
reason: obj.detail || obj.error || obj.code || 'Lỗi JSON từ server',
code: obj.code || '',
fatal: obj.code === 'ALL_KEYS_EXHAUSTED' || isCaptcha,
captchaRequired: isCaptcha
};
}
} catch (_) {}
}
const lower = trimmed.toLowerCase();
for (let i = 0; i < C.ERROR_PATTERNS.length; i++) {
const pat = C.ERROR_PATTERNS[i];
if (lower.includes(pat.toLowerCase())) {
const isCaptcha = pat === 'CAPTCHA';
const fatal = isCaptcha || pat === 'All API keys have exhausted' || pat === 'Vui lòng đăng nhập';
return { ok: false, reason: `Phát hiện lỗi trong nội dung: ${pat}`, fatal, captchaRequired: isCaptcha };
}
}
if (C.ERROR_JSON_RE.test(trimmed)) {
return { ok: false, reason: 'Phát hiện chuỗi JSON error trong nội dung', fatal: false };
}
return { ok: true, content: trimmed };
}
function classifyStreamLine(rawLine, onStatus) {
const line = rawLine.replace(/\r$/, '');
if (line.startsWith('@@STATUS:')) {
try {
const evt = JSON.parse(line.slice(9));
if (typeof onStatus === 'function') onStatus(evt);
} catch (_) {}
return { skip: true };
}
if (line.trim() === '[END]') return { skip: true };
const hasPrefix = C.ERROR_PREFIXES.some((p) => line.startsWith(p));
if (hasPrefix || line.includes('You exceeded your current quota')) {
const isAllKeys = line.includes('ALL_KEYS_EXHAUSTED') || line.includes('All API keys have exhausted');
const isCaptcha = /captcha/i.test(line);
throw makeApiError(line.trim() || 'Stream error', {
code: isAllKeys ? 'ALL_KEYS_EXHAUSTED' : (isCaptcha ? 'CAPTCHA_REQUIRED' : 'STREAM_ERROR'),
fatal: isAllKeys || isCaptcha,
captchaRequired: isCaptcha
});
}
return { skip: false, line };
}
function finalizeProse(proseLines, minValidChars) {
const joined = proseLines.join('\n').replace(/\r?\n*\[END\]\s*$/u, '').trim();
const check = validateChapterContent(joined, minValidChars);
if (!check.ok) {
throw makeApiError(check.reason, { code: check.code || 'CORRUPTED', fatal: check.fatal, captchaRequired: check.captchaRequired });
}
return check.content;
}
function parseStreamLines(rawText, onStatus, minValidChars) {
const lines = String(rawText || '').split('\n');
const proseLines = [];
for (let i = 0; i < lines.length; i++) {
const item = classifyStreamLine(lines[i], onStatus);
if (!item.skip) proseLines.push(item.line);
}
return finalizeProse(proseLines, minValidChars);
}
function extractHttpErrorInfo(res, errJson) {
const detailObj = (errJson && typeof errJson.detail === 'object' && errJson.detail !== null) ? errJson.detail : null;
const detail = (detailObj && (detailObj.message || detailObj.detail || detailObj.error))
|| (typeof errJson?.detail === 'string' ? errJson.detail : '')
|| errJson?.message || errJson?.error || `HTTP ${res.status}`;
const code = (detailObj && detailObj.code) || errJson?.code || '';
const retryAfterSec = Number(
(detailObj && (detailObj.retry_after ?? detailObj.min_wait_seconds))
?? errJson?.retry_after ?? errJson?.min_wait_seconds ?? res.headers.get('Retry-After') ?? 0
) || 0;
return { detail, code, retryAfterSec };
}
async function readWithTimeout(reader, timeoutMs) {
if (!timeoutMs || timeoutMs <= 0) return reader.read();
let timer = null;
try {
return await Promise.race([
reader.read(),
new Promise((_, reject) => {
timer = setTimeout(() => {
reject(makeApiError(`Quá thời gian chờ phản hồi (${Math.round(timeoutMs / 1000)}s)`, { code: 'IDLE_TIMEOUT', fatal: false }));
}, timeoutMs);
})
]);
} finally {
if (timer) clearTimeout(timer);
}
}
async function readStreamResponse(res, options) {
const { onStatus, idleTimeoutMs = 0, ttfbTimeoutMs = 0, minValidChars } = options || {};
if (!res.body || typeof res.body.getReader !== 'function') {
return parseStreamLines(await res.text(), onStatus, minValidChars);
}
const reader = res.body.getReader();
const decoder = new TextDecoder('utf-8');
let buffer = '';
const proseLines = [];
let receivedFirst = false;
const handleLine = async (rawLine) => {
try {
const item = classifyStreamLine(rawLine, onStatus);
if (!item.skip) proseLines.push(item.line);
} catch (err) {
try { await reader.cancel(); } catch (_) {}
throw err;
}
};
try {
while (true) {
const timeout = !receivedFirst && ttfbTimeoutMs > 0 ? ttfbTimeoutMs : idleTimeoutMs;
const { value, done } = await readWithTimeout(reader, timeout);
if (done) break;
receivedFirst = true;
buffer += decoder.decode(value, { stream: true });
let nlIdx = buffer.indexOf('\n');
while (nlIdx !== -1) {
await handleLine(buffer.slice(0, nlIdx));
buffer = buffer.slice(nlIdx + 1);
nlIdx = buffer.indexOf('\n');
}
}
buffer += decoder.decode();
if (buffer.length > 0) await handleLine(buffer);
} finally {
try { reader.releaseLock(); } catch (_) {}
}
return finalizeProse(proseLines, minValidChars);
}
async function syncChapterMemory(payload, signal) {
try {
await fetch('/api/syncChapterMemory', {
method: 'POST',
headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
credentials: 'include',
body: JSON.stringify(payload),
signal
});
} catch (_) {}
}
async function fetchChapterStream(payload, options) {
const { signal, onStatus, minValidChars } = options || {};
if (payload.use_memory) await syncChapterMemory(payload, signal);
const res = await fetch('/api/getChapterStreamEbook', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
credentials: 'include',
body: JSON.stringify(payload),
signal
});
if (!res.ok) {
let errJson = null;
try { errJson = await res.json(); } catch (_) {}
const { detail, code, retryAfterSec } = extractHttpErrorInfo(res, errJson);
const fatal = code === 'ALL_KEYS_EXHAUSTED' || [400, 401, 403, 404].includes(res.status);
throw makeApiError(detail, { code, status: res.status, fatal, retryAfterSec });
}
return readStreamResponse(res, { onStatus, minValidChars });
}
async function fetchChapterReaderStream(payload, options) {
const {
signal,
onStatus,
minValidChars,
idleTimeoutMs = C.READER_IDLE_TIMEOUT_MS,
ttfbTimeoutMs = C.READER_TTFB_TIMEOUT_MS
} = options || {};
const res = await fetch('/api/getChapterStream', {
method: 'POST',
headers: { 'Content-Type': 'application/json' },
credentials: 'include',
body: JSON.stringify({
novel_id: payload.novel_id,
source_id: payload.source_id,
chapter_url: payload.chapter_url,
translator: payload.translator,
is_free: Boolean(payload.is_free),
use_memory: Boolean(payload.use_memory),
target_lang: payload.target_lang,
is_retranslate: false
}),
signal
});
if (!res.ok) {
let errJson = null;
try { errJson = await res.json(); } catch (_) {}
const { detail, code, retryAfterSec } = extractHttpErrorInfo(res, errJson);
const isCaptcha = res.status === 403 && (code === 'CAPTCHA_REQUIRED' || code === 'CAPTCHA_FAILED' || /captcha/i.test(detail));
const isFatal = isCaptcha || code === 'ALL_KEYS_EXHAUSTED' || [400, 401, 403, 404].includes(res.status);
throw makeApiError(detail, { code: isCaptcha ? 'CAPTCHA_REQUIRED' : code, status: res.status, fatal: isFatal, captchaRequired: isCaptcha, retryAfterSec });
}
const cacheStatus = String(res.headers.get('X-Translation-Cache') || '').toUpperCase();
const content = await readStreamResponse(res, { onStatus, minValidChars, idleTimeoutMs, ttfbTimeoutMs });
return { content, cacheStatus };
}
NS.SiteApi = {
MIN_VALID_CHARS: C.MIN_VALID_CHARS,
READER_IDLE_TIMEOUT_MS: C.READER_IDLE_TIMEOUT_MS,
READER_TTFB_TIMEOUT_MS: C.READER_TTFB_TIMEOUT_MS,
TRANSLATORS: C.TRANSLATORS,
TARGET_LANGS: C.TARGET_LANGS,
getTranslatorsForMode,
detectPageMode,
hasHumanPass,
unwrapAstroValue,
extractNovelProps,
loadNovelPropsForPage,
readSiteTranslatorPrefs,
fetchMe,
decodeTocRows,
fetchToc,
validateChapterContent,
parseStreamLines,
syncChapterMemory,
fetchChapterStream,
fetchChapterReaderStream,
fetchCoverAsJpeg: (url) => NS.SiteCover.fetchCoverAsJpeg(url)
};
})();
(function () {
const NS = MakeEnovelNS;
const DEFAULT_BATCH_SIZE = 50;
const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_HIT_DELAY_MS = 300;
const RETRY_AFTER_BUFFER_SEC = 2;
function sleepAbortable(ms, signal) {
if (ms <= 0) return Promise.resolve();
return new Promise((resolve, reject) => {
if (signal && signal.aborted) {
reject(new DOMException('Aborted', 'AbortError'));
return;
}
const timer = setTimeout(() => {
if (signal) signal.removeEventListener('abort', onAbort);
resolve();
}, ms);
const onAbort = () => {
clearTimeout(timer);
reject(new DOMException('Aborted', 'AbortError'));
};
if (signal) signal.addEventListener('abort', onAbort, { once: true });
});
}
async function sleepWithCountdown(totalMs, reason, signal, onWaitCountdown, stepMs) {
const tick = Number.isFinite(stepMs) && stepMs > 0 ? stepMs : 1000;
if (totalMs <= 0) return;
let remainingMs = totalMs;
while (remainingMs > 0) {
if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
if (typeof onWaitCountdown === 'function') {
onWaitCountdown(Math.ceil(remainingMs / 1000), reason);
}
const chunk = Math.min(tick, remainingMs);
await sleepAbortable(chunk, signal);
remainingMs -= chunk;
}
if (typeof onWaitCountdown === 'function') onWaitCountdown(0, '');
}
function isAbortError(err) {
return Boolean(err && (err.name === 'AbortError' || err.code === 20));
}
function selectChaptersByMode(allChapters, options) {
const opts = options || {};
const list = Array.isArray(allChapters) ? allChapters : [];
const mode = opts.rangeMode || 'all';
if (mode === 'retryFailed' && Array.isArray(opts.failedChapters)) return opts.failedChapters.slice();
if (mode === 'resume') {
const maxCachedSeq = Number(opts.maxCachedSeq) || 0;
return maxCachedSeq <= 0 ? list.slice() : list.filter((ch) => Number(ch.seq) > maxCachedSeq);
}
if (mode === 'range') {
const lo = Math.min(Number(opts.fromSeq) || 1, Number(opts.toSeq) || Infinity);
const hi = Math.max(Number(opts.fromSeq) || 1, Number(opts.toSeq) || Infinity);
return list.filter((ch) => Number(ch.seq) >= lo && Number(ch.seq) <= hi);
}
return list.slice();
}
function chunkArray(items, size) {
const n = Math.max(1, Number(size) || DEFAULT_BATCH_SIZE);
const out = [];
for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
return out;
}
function computeRetryDelayMs(err, attempt, cfg) {
const hasRetryAfter = err && Number(err.retryAfterSec) > 0;
if (hasRetryAfter) {
return { ms: (Number(err.retryAfterSec) + cfg.retryBufferSec) * 1000, useCountdown: true };
}
const exp = Math.pow(2, attempt + 1) * cfg.baseDelayMs;
const ms = Math.min(exp + Math.random() * exp, 15000);
return { ms, useCountdown: Boolean(err && (err.status === 429 || err.status === 503)) };
}
async function fetchChapterOnce(chapter, cfg, signal) {
const payload = {
novel_id: cfg.novelId,
source_id: cfg.sourceId,
chapter_url: chapter.slug,
translator: cfg.translator,
is_free: cfg.isFree,
use_memory: cfg.useMemory,
target_lang: cfg.targetLang
};
const handleStatus = (evt) => {
if (!evt) return;
if (evt.wait_seconds && Number(evt.wait_seconds) > 0) {
cfg.onWaitCountdown(Math.ceil(Number(evt.wait_seconds)), evt.event || 'Chờ làm mượt');
} else if (evt.event === 'resumed' || evt.event === 'part_progress') {
cfg.onWaitCountdown(0, '');
}
if (evt.event) {
const detail = evt.key_info ? ` (${evt.key_info})` : (evt.wait_seconds ? ` (chờ ${evt.wait_seconds}s)` : '');
cfg.onLog(`[#${chapter.seq}] ${evt.event}${detail}`);
}
};
let content = '';
let cacheStatus = '';
if (cfg.apiMode === 'reader') {
const res = await cfg.siteApi.fetchChapterReaderStream(payload, { signal, onStatus: handleStatus, minValidChars: cfg.minValidChars });
content = res.content;
cacheStatus = res.cacheStatus || '';
} else {
content = await cfg.siteApi.fetchChapterStream(payload, { signal, onStatus: handleStatus, minValidChars: cfg.minValidChars });
}
cfg.onWaitCountdown(0, '');
await cfg.cacheStore.putChapter({
novelId: cfg.novelId,
sourceId: cfg.sourceId,
targetLang: cfg.targetLang,
chapterUrl: chapter.slug,
seq: chapter.seq,
title: chapter.title,
content,
translator: cfg.translator
});
return { cacheStatus };
}
async function fetchChapterWithRetry(chapter, cfg, signal) {
let lastErr = null;
for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
try {
return await fetchChapterOnce(chapter, cfg, signal);
} catch (err) {
if (isAbortError(err) || signal.aborted) throw err;
lastErr = err;
if (err && (err.fatal || err.captchaRequired)) throw err;
if (attempt < cfg.maxRetries) {
const { ms, useCountdown } = computeRetryDelayMs(err, attempt, cfg);
const reason = err && err.status === 429 ? 'Rate limit 429' : (err && err.status === 503 ? 'Server bận 503' : 'Thử lại');
const cleanMsg = String(err.message || '').replace(/\s*\|\s*raw:\s*\{[\s\S]*$/i, '').trim();
cfg.onLog(`[#${chapter.seq}] ${cleanMsg} — ${reason} (${attempt + 1}/${cfg.maxRetries}) sau ${(ms / 1000).toFixed(1)}s...`);
if (useCountdown) {
await sleepWithCountdown(ms, reason, signal, cfg.onWaitCountdown, cfg.countdownStepMs);
} else {
await sleepAbortable(ms, signal);
}
}
}
}
throw lastErr || new Error('Tải chương thất bại');
}
async function executeBatch(batch, batchNum, cfg, rt, controller) {
const signal = controller.signal;
let cursor = 0;
const workerCount = Math.min(cfg.concurrency, batch.length);
const worker = async () => {
while (!signal.aborted && !rt.fatalError) {
const idx = cursor++;
if (idx >= batch.length) break;
const ch = batch[idx];
try {
const { cacheStatus } = await fetchChapterWithRetry(ch, cfg, signal);
rt.completedCount += 1;
if (cfg.apiMode === 'reader') {
const isHit = cacheStatus === 'HIT' || cacheStatus === 'COALESCE';
if (isHit) {
rt.cacheHitCount += 1;
cfg.onLog(`[#${ch.seq}] [CACHE ${cacheStatus}] ${ch.title}`);
} else {
rt.cacheMissCount += 1;
cfg.onLog(`[#${ch.seq}] [LÀM MƯỢT] ${ch.title}`);
}
rt.emit('running', batchNum);
if (isHit && cfg.hitDelayMs > 0 && !signal.aborted) {
await sleepAbortable(cfg.hitDelayMs, signal);
}
} else {
cfg.onLog(`[#${ch.seq}] Đã lưu cache: ${ch.title}`);
rt.emit('running', batchNum);
}
} catch (err) {
if (isAbortError(err) || signal.aborted) break;
if (err && err.captchaRequired) {
rt.fatalError = err;
rt.captchaChapter = ch;
cfg.onLog(`[CẦN XÁC MINH] Gặp 403 CAPTCHA ở chương #${ch.seq} — Đã tạm dừng an toàn.`);
controller.abort();
break;
}
if (err && err.fatal) {
rt.fatalError = err;
cfg.onLog(`[LỖI NGHIÊM TRỌNG] ${err.message} — Dừng tải an toàn.`);
controller.abort();
break;
}
rt.failedCount += 1;
rt.failedChapters.push({ ...ch, lastError: err ? err.message : 'Lỗi không xác định' });
cfg.onLog(`[#${ch.seq}] Thất bại sau ${cfg.maxRetries} lần thử: ${err ? err.message : 'Lỗi'}`);
rt.emit('running', batchNum);
}
}
};
const workers = [];
for (let w = 0; w < workerCount; w++) workers.push(worker());
await Promise.all(workers);
}
function normalizeRunConfig(options) {
const opts = options || {};
const siteApi = opts.siteApi || NS.SiteApi;
const apiMode = opts.apiMode === 'reader' ? 'reader' : 'ebook';
const translator = String(opts.translator || 'gemini-4');
return {
cacheStore: opts.cacheStore || NS.CacheStore,
siteApi,
apiMode,
novelId: Number(opts.novelId),
sourceId: Number(opts.sourceId),
translator,
isFree: apiMode === 'reader' ? Boolean(opts.isFree) : false,
useMemory: translator === 'google' ? false : Boolean(opts.useMemory),
targetLang: String(opts.targetLang || 'vi'),
skipCached: opts.skipCached !== false,
minValidChars: Number.isFinite(opts.minValidChars) ? Math.max(1, opts.minValidChars) : (siteApi.MIN_VALID_CHARS || 200),
batchSize: Math.max(1, Number(opts.batchSize) || DEFAULT_BATCH_SIZE),
concurrency: Math.min(Math.max(1, Number(opts.concurrency) || 1), apiMode === 'reader' ? 3 : 10),
maxRetries: Number.isFinite(opts.maxRetries) ? opts.maxRetries : DEFAULT_MAX_RETRIES,
baseDelayMs: Number.isFinite(opts.baseDelayMs) ? opts.baseDelayMs : 1000,
hitDelayMs: Number.isFinite(opts.hitDelayMs) ? opts.hitDelayMs : (apiMode === 'reader' ? DEFAULT_HIT_DELAY_MS : 0),
retryBufferSec: Number.isFinite(opts.retryBufferSec) ? opts.retryBufferSec : RETRY_AFTER_BUFFER_SEC,
countdownStepMs: Number.isFinite(opts.countdownStepMs) ? opts.countdownStepMs : 1000,
externalSignal: opts.signal || null,
onProgress: typeof opts.onProgress === 'function' ? opts.onProgress : () => {},
onLog: typeof opts.onLog === 'function' ? opts.onLog : () => {},
onWaitCountdown: typeof opts.onWaitCountdown === 'function' ? opts.onWaitCountdown : () => {},
chapters: Array.isArray(opts.chapters) ? opts.chapters.slice() : []
};
}
async function runDownload(options) {
const cfg = normalizeRunConfig(options);
const totalSelected = cfg.chapters.length;
const summary = await cfg.cacheStore.getCachedSummary(cfg.novelId, cfg.sourceId, cfg.targetLang, cfg.minValidChars);
const pending = [];
let skippedCount = 0;
for (let i = 0; i < cfg.chapters.length; i++) {
if (cfg.skipCached && summary.validUrls.has(cfg.chapters[i].slug)) skippedCount += 1;
else pending.push(cfg.chapters[i]);
}
const batches = chunkArray(pending, cfg.batchSize);
const totalBatches = batches.length;
const rt = {
completedCount: 0,
failedCount: 0,
cacheHitCount: 0,
cacheMissCount: 0,
failedChapters: [],
fatalError: null,
captchaChapter: null,
emit(phase, currentBatch) {
const processedTotal = skippedCount + rt.completedCount + rt.failedCount;
const percent = totalSelected > 0 ? Math.min(100, Math.round((processedTotal / totalSelected) * 100)) : 100;
cfg.onProgress({
phase, apiMode: cfg.apiMode, totalSelected, skippedCount, pendingTotal: pending.length,
completedCount: rt.completedCount, failedCount: rt.failedCount,
cacheHitCount: rt.cacheHitCount, cacheMissCount: rt.cacheMissCount,
processedTotal, percent, currentBatch, totalBatches,
failedChapters: rt.failedChapters.slice(), fatalError: rt.fatalError, captchaChapter: rt.captchaChapter
});
}
};
if (skippedCount > 0) cfg.onLog(`Đã bỏ qua ${skippedCount} chương đã lưu hợp lệ trong cache IndexedDB.`);
if (pending.length === 0) {
rt.emit('completed', 0);
return { status: 'completed', totalSelected, skippedCount, completedCount: 0, failedCount: 0, cacheHitCount: 0, cacheMissCount: 0, failedChapters: [], fatalError: null, captchaChapter: null };
}
rt.emit('running', 1);
const controller = new AbortController();
const onExternalAbort = () => controller.abort();
if (cfg.externalSignal) {
if (cfg.externalSignal.aborted) controller.abort();
else cfg.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
}
try {
for (let bIdx = 0; bIdx < batches.length; bIdx++) {
if (controller.signal.aborted || rt.fatalError) break;
const batchNum = bIdx + 1;
cfg.onLog(`--- Đợt ${batchNum}/${totalBatches} (${batches[bIdx].length} chương • ${cfg.apiMode === 'reader' ? 'Reader Cache' : 'Ebook API'}) ---`);
rt.emit('running', batchNum);
await executeBatch(batches[bIdx], batchNum, cfg, rt, controller);
batches[bIdx] = null;
}
} finally {
cfg.onWaitCountdown(0, '');
if (cfg.externalSignal) cfg.externalSignal.removeEventListener('abort', onExternalAbort);
}
let status = 'completed';
if (rt.fatalError && rt.fatalError.captchaRequired) status = 'captcha_required';
else if (rt.fatalError) status = 'fatal';
else if (cfg.externalSignal && cfg.externalSignal.aborted) status = 'paused';
else if (rt.failedCount > 0) status = 'completed_with_errors';
rt.emit(status, totalBatches);
return {
status, totalSelected, skippedCount,
completedCount: rt.completedCount, failedCount: rt.failedCount,
cacheHitCount: rt.cacheHitCount, cacheMissCount: rt.cacheMissCount,
failedChapters: rt.failedChapters, fatalError: rt.fatalError, captchaChapter: rt.captchaChapter
};
}
NS.Downloader = { DEFAULT_BATCH_SIZE, DEFAULT_MAX_RETRIES, DEFAULT_HIT_DELAY_MS, selectChaptersByMode, chunkArray, runDownload };
})();
(function () {
const NS = MakeEnovelNS;
const RING_RADIUS = 24;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const CSS = `:host{all:initial;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a}
*,*::before,*::after{box-sizing:border-box}
.wtd-bubble-wrap{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center}
.wtd-bubble-pill{display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 18px;border:0;border-radius:9999px;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;font:600 14px inherit;cursor:pointer;box-shadow:0 10px 28px rgba(37,99,235,.38);transition:transform .16s}
.wtd-bubble-pill:hover{transform:translateY(-2px);filter:brightness(1.05)}
.wtd-bubble-badge{background:rgba(255,255,255,.22);color:#fff;padding:2px 8px;border-radius:9999px;font-size:11.5px;font-weight:700}
.wtd-bubble-ring{position:relative;width:62px;height:62px;padding:0;border:0;border-radius:50%;background:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 10px 28px rgba(15,23,42,.28);transition:transform .16s}
.wtd-bubble-ring:hover{transform:scale(1.05)}
.wtd-bubble-ring svg{width:62px;height:62px;transform:rotate(-90deg)}
.wtd-ring-track{fill:none;stroke:#e2e8f0;stroke-width:5}
.wtd-ring-progress{fill:none;stroke:#2563eb;stroke-width:5;stroke-linecap:round;transition:stroke-dashoffset .25s,stroke .2s}
.wtd-bubble-ring.is-paused .wtd-ring-progress{stroke:#d97706}
.wtd-bubble-ring.is-error .wtd-ring-progress{stroke:#dc2626}
.wtd-bubble-ring.is-done .wtd-ring-progress{stroke:#16a34a}
.wtd-ring-text{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;font:800 13px/1.05 inherit;color:#0f172a;pointer-events:none}
.wtd-ring-sub{font-size:9px;font-weight:700;color:#64748b;margin-top:2px}
.wtd-backdrop{position:fixed;inset:0;z-index:2147483001;background:rgba(15,23,42,.58);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px}
.wtd-backdrop.is-hidden,.wtd-hidden{display:none!important}
.wtd-modal{width:100%;max-width:600px;max-height:92vh;background:#fff;color:#0f172a;border-radius:16px;border:1px solid #e2e8f0;box-shadow:0 24px 64px rgba(15,23,42,.36);display:flex;flex-direction:column;overflow:hidden}
.wtd-header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 18px;background:#f8fafc;border-bottom:1px solid #e2e8f0}
.wtd-header-title{margin:0;font-size:16px;font-weight:700;display:flex;align-items:center;gap:8px}
.wtd-header-actions{display:flex;gap:6px}
.wtd-icon-btn{width:30px;height:30px;border:0;border-radius:8px;background:transparent;color:#475569;font-size:18px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.wtd-icon-btn:hover{background:#e2e8f0;color:#0f172a}
.wtd-body{padding:16px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:13px;font-size:13.5px;line-height:1.45}
.wtd-card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px}
.wtd-book-title{margin:0 0 3px;font-size:15.5px;font-weight:700}
.wtd-book-meta{margin:0;font-size:12.5px;color:#475569;display:flex;flex-wrap:wrap;gap:6px 12px}
.wtd-cache-bar{margin-top:10px;padding-top:10px;border-top:1px dashed #cbd5e1;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px;color:#1e293b}
.wtd-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media(max-width:520px){.wtd-grid-2{grid-template-columns:1fr}}
.wtd-field{display:flex;flex-direction:column;gap:4px}
.wtd-field label{font-size:12px;font-weight:600;color:#475569}
.wtd-input,.wtd-select{width:100%;height:36px;padding:0 10px;border:1.5px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;font:13.5px inherit}
.wtd-input:focus,.wtd-select:focus{outline:none;border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.14)}
.wtd-input:disabled,.wtd-select:disabled{background:#f1f5f9;color:#94a3b8;cursor:not-allowed}
.wtd-seg-2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.wtd-seg-group{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.wtd-seg-btn{padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-size:12.5px;font-weight:600;cursor:pointer;text-align:center}
.wtd-seg-btn:hover:not(:disabled){border-color:#93c5fd;background:#f8fafc}
.wtd-seg-btn.is-active{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.wtd-seg-btn:disabled{opacity:.5;cursor:not-allowed}
.wtd-checks{display:flex;flex-wrap:wrap;gap:10px 18px}
.wtd-check{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#1e293b;cursor:pointer;user-select:none}
.wtd-check input[type="checkbox"]{width:15px;height:15px;accent-color:#2563eb;cursor:pointer}
.wtd-alert{padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.45;display:flex;flex-direction:column;gap:8px}
.wtd-alert.is-warn{background:#fffbeb;border:1px solid #fde68a;color:#92400e}
.wtd-alert.is-error{background:#fef2f2;border:1px solid #fecaca;color:#991b1b}
.wtd-alert.is-ok{background:#f0fdf4;border:1px solid #bbf7d0;color:#166534}
.wtd-alert-actions{display:flex;flex-wrap:wrap;gap:8px}
.wtd-progress-wrap{display:flex;flex-direction:column;gap:8px}
.wtd-progress-track{width:100%;height:10px;background:#e2e8f0;border-radius:9999px;overflow:hidden}
.wtd-progress-fill{height:100%;width:0%;background:linear-gradient(90deg,#2563eb,#3b82f6);border-radius:9999px;transition:width .25s}
.wtd-progress-fill.is-paused{background:#d97706}
.wtd-progress-fill.is-error{background:#dc2626}
.wtd-progress-fill.is-done{background:#16a34a}
.wtd-stats-row{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12.5px;color:#334155;font-weight:500}
.wtd-log-box{max-height:120px;overflow-y:auto;background:#0f172a;color:#e2e8f0;border-radius:8px;padding:8px 10px;font:11.5px/1.45 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.wtd-footer{padding:12px 18px;background:#f8fafc;border-top:1px solid #e2e8f0;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
.wtd-btn{height:36px;padding:0 14px;border-radius:8px;font:600 13px inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1.5px solid transparent}
.wtd-btn:disabled{opacity:.5;cursor:not-allowed}
.wtd-btn-primary{background:#2563eb;color:#fff}.wtd-btn-primary:hover:not(:disabled){background:#1d4ed8}
.wtd-btn-warn{background:#d97706;color:#fff}.wtd-btn-warn:hover:not(:disabled){background:#b45309}
.wtd-btn-danger-outline{background:#fff;color:#dc2626;border-color:#fecaca;height:28px;padding:0 10px;font-size:12px}
.wtd-btn-danger-outline:hover:not(:disabled){background:#fef2f2;border-color:#f87171}
.wtd-btn-secondary{background:#fff;color:#1e293b;border-color:#cbd5e1}.wtd-btn-secondary:hover:not(:disabled){background:#f1f5f9}`;
NS.UiStyles = { CSS, RING_RADIUS, RING_CIRCUMFERENCE };
})();
(function () {
const NS = MakeEnovelNS;
const PREFS_KEY = 'wtd_epub_prefs_v1';
const FAILED_PREFIX = 'wtd_epub_failed_v1:';
function loadPrefs(fallback) {
try {
const raw = localStorage.getItem(PREFS_KEY);
if (!raw) return { ...fallback };
return { ...fallback, ...JSON.parse(raw) };
} catch (_) {
return { ...fallback };
}
}
function savePrefs(prefs) {
try {
localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
} catch (_) {}
}
function makeFailedKey(novelId, sourceId, targetLang) {
return `${FAILED_PREFIX}${Number(novelId)}:${Number(sourceId)}:${String(targetLang || 'vi').toLowerCase()}`;
}
function loadFailedChapters(novelId, sourceId, targetLang) {
try {
const raw = localStorage.getItem(makeFailedKey(novelId, sourceId, targetLang));
if (!raw) return [];
const parsed = JSON.parse(raw);
return Array.isArray(parsed) ? parsed.filter((c) => c && c.slug) : [];
} catch (_) {
return [];
}
}
function saveFailedChapters(novelId, sourceId, targetLang, chapters) {
const key = makeFailedKey(novelId, sourceId, targetLang);
try {
if (!Array.isArray(chapters) || chapters.length === 0) {
localStorage.removeItem(key);
return;
}
const compact = chapters.map((c) => ({
id: c.id,
seq: c.seq,
slug: c.slug,
title: c.title,
lastError: c.lastError || ''
}));
localStorage.setItem(key, JSON.stringify(compact));
} catch (_) {}
}
function mergeFailedChapters(existing, incoming, validUrls) {
const map = new Map();
const valid = validUrls instanceof Set ? validUrls : new Set();
const addList = (arr) => {
if (!Array.isArray(arr)) return;
for (let i = 0; i < arr.length; i++) {
const c = arr[i];
if (!c || !c.slug || valid.has(c.slug)) continue;
map.set(c.slug, c);
}
};
addList(existing);
addList(incoming);
return Array.from(map.values()).sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
}
NS.UiStorage = {
loadPrefs,
savePrefs,
loadFailedChapters,
saveFailedChapters,
mergeFailedChapters
};
})();
(function () {
const NS = MakeEnovelNS;
const HOST_ID = 'wtd-ebook-exporter-host';
function createShadowRoot() {
let host = document.getElementById(HOST_ID);
if (host) host.remove();
host = document.createElement('div');
host.id = HOST_ID;
document.body.appendChild(host);
const shadow = host.attachShadow({ mode: 'open' });
const style = document.createElement('style');
style.textContent = NS.UiStyles.CSS;
shadow.appendChild(style);
return shadow;
}
function buildBubbleHtml() {
const { RING_RADIUS, RING_CIRCUMFERENCE } = NS.UiStyles;
return `
<button type="button" class="wtd-bubble-pill" id="wtd-pill-btn" title="Mở công cụ tải Ebook (Batch + Cache)"><span>📘</span><span>Tải Ebook</span><span class="wtd-bubble-badge wtd-hidden" id="wtd-pill-badge"></span></button><button type="button" class="wtd-bubble-ring wtd-hidden" id="wtd-ring-btn" title="Bấm để mở bảng chi tiết"><svg viewBox="0 0 60 60" aria-hidden="true"><circle class="wtd-ring-track" cx="30" cy="30" r="${RING_RADIUS}"></circle><circle class="wtd-ring-progress" id="wtd-ring-circle" cx="30" cy="30" r="${RING_RADIUS}"
stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
stroke-dashoffset="${RING_CIRCUMFERENCE.toFixed(2)}"></circle></svg><span class="wtd-ring-text"><span id="wtd-ring-pct">0%</span><span class="wtd-ring-sub" id="wtd-ring-sub">Tải</span></span></button>`;
}
function buildModalHtml() {
return `
<div class="wtd-modal" role="dialog" aria-modal="true" aria-label="Tải Ebook WebTruyenDich"><div class="wtd-header"><h2 class="wtd-header-title"><span>📘</span><span>Tải Ebook (Batch + Cache)</span></h2><div class="wtd-header-actions"><button type="button" class="wtd-icon-btn" id="wtd-min-btn" title="Thu nhỏ về bong bóng">−</button><button type="button" class="wtd-icon-btn" id="wtd-close-btn" title="Đóng">×</button></div></div><div class="wtd-body"><div class="wtd-card"><div class="wtd-book-title" id="wtd-book-title"></div><div class="wtd-book-meta"><span id="wtd-book-author"></span><span id="wtd-auth-status">Đang kiểm tra tài khoản...</span><span id="wtd-pass-status"></span></div><div class="wtd-cache-bar"><span id="wtd-cache-text">Đang tải mục lục &amp; cache...</span><button type="button" class="wtd-btn wtd-btn-danger-outline" id="wtd-clear-cache-btn">Xóa cache</button></div></div><div class="wtd-field"><label>Chế độ tải</label><div class="wtd-seg-2" id="wtd-api-mode-group"><button type="button" class="wtd-seg-btn" data-api-mode="reader">Reader Cache (ưu tiên cache server)</button><button type="button" class="wtd-seg-btn" data-api-mode="ebook">Ebook API (đa luồng API key)</button></div></div><div class="wtd-alert is-warn wtd-hidden" id="wtd-auth-warn">
            Bạn chưa đăng nhập trên webtruyendich.com hoặc chưa có Gemini API key. Ở chế độ Ebook API (hoặc Reader tắt Miễn phí), hãy đăng nhập trước khi tải.
</div><div class="wtd-alert is-warn wtd-hidden" id="wtd-captcha-box"><div id="wtd-captcha-msg">Phiên xác minh người thật đã hết hạn (403 CAPTCHA). Các chương đã tải vẫn được giữ an toàn trong IndexedDB.</div><div class="wtd-alert-actions"><button type="button" class="wtd-btn wtd-btn-warn" id="wtd-open-verify-btn">Mở 1 chương ở tab mới để xác minh</button></div></div><div class="wtd-alert is-warn wtd-hidden" id="wtd-wait-box"></div><div class="wtd-alert is-error wtd-hidden" id="wtd-fatal-box"></div><div class="wtd-alert is-ok wtd-hidden" id="wtd-notice-box"></div><div class="wtd-grid-2"><div class="wtd-field"><label for="wtd-source">Nguồn truyện</label><select class="wtd-select" id="wtd-source"></select></div><div class="wtd-field"><label for="wtd-translator">Bộ dịch</label><select class="wtd-select" id="wtd-translator"></select></div></div><div class="wtd-grid-2"><div class="wtd-field"><label for="wtd-lang">Ngôn ngữ đích</label><select class="wtd-select" id="wtd-lang"></select></div><div class="wtd-field" style="justify-content:flex-end;gap:6px;padding-bottom:4px"><label class="wtd-check" id="wtd-free-wrap"><input type="checkbox" id="wtd-is-free"/><span>Chế độ miễn phí (is_free)</span></label><label class="wtd-check"><input type="checkbox" id="wtd-use-memory"/><span>Dùng AI Memory (giữ tên riêng)</span></label></div></div><div class="wtd-field"><label>Phạm vi chương</label><div class="wtd-seg-group" id="wtd-range-group"><button type="button" class="wtd-seg-btn is-active" data-mode="all">Tất cả chương</button><button type="button" class="wtd-seg-btn" data-mode="resume" id="wtd-resume-tab">Tiếp tục từ cuối</button><button type="button" class="wtd-seg-btn" data-mode="range">Chọn khoảng</button></div></div><div class="wtd-grid-2 wtd-hidden" id="wtd-range-inputs"><div class="wtd-field"><label for="wtd-from-seq">Từ chương (seq)</label><input type="number" class="wtd-input" id="wtd-from-seq" min="1" value="1"/></div><div class="wtd-field"><label for="wtd-to-seq">Đến chương (seq)</label><input type="number" class="wtd-input" id="wtd-to-seq" min="1" value="1"/></div></div><div class="wtd-grid-2"><div class="wtd-field"><label for="wtd-batch-size">Chương / đợt RAM</label><input type="number" class="wtd-input" id="wtd-batch-size" min="5" max="500" value="50"/></div><div class="wtd-field"><label for="wtd-concurrency" id="wtd-concurrency-label">Luồng song song</label><input type="number" class="wtd-input" id="wtd-concurrency" min="1" max="10" value="1"/></div></div><div class="wtd-grid-2"><div class="wtd-field"><label for="wtd-min-chars">Ký tự tối thiểu (hạ xuống ~50 cho chương ngắn)</label><input type="number" class="wtd-input" id="wtd-min-chars" min="10" max="1000" value="200"/></div><div class="wtd-field"><label for="wtd-format">Định dạng xuất</label><select class="wtd-select" id="wtd-format"><option value="epub">EPUB (.epub)</option><option value="txt">TXT (.txt)</option></select></div></div><div class="wtd-checks"><label class="wtd-check"><input type="checkbox" id="wtd-skip-cached"/><span>Bỏ qua chương đã lưu hợp lệ</span></label><label class="wtd-check"><input type="checkbox" id="wtd-embed-cover"/><span>Nhúng ảnh bìa (JPEG)</span></label><label class="wtd-check"><input type="checkbox" id="wtd-auto-export"/><span>Tự xuất file khi tải xong</span></label></div><div class="wtd-progress-wrap wtd-hidden" id="wtd-progress-section"><div class="wtd-progress-track"><div class="wtd-progress-fill" id="wtd-progress-fill"></div></div><div class="wtd-stats-row"><span id="wtd-stats-left">Đợt 0/0</span><span id="wtd-stats-right">0%</span></div><div class="wtd-log-box" id="wtd-log-box"></div></div></div><div class="wtd-footer"><button type="button" class="wtd-btn wtd-btn-secondary" id="wtd-export-btn">Xuất từ Cache</button><button type="button" class="wtd-btn wtd-btn-secondary wtd-hidden" id="wtd-retry-failed-btn">Tải lại chương lỗi (0)</button><button type="button" class="wtd-btn wtd-btn-warn wtd-hidden" id="wtd-pause-btn">Tạm dừng</button><button type="button" class="wtd-btn wtd-btn-primary" id="wtd-start-btn">Bắt đầu tải</button></div></div>`;
}
const EL_MAP = {
pillBtn: 'pill-btn', pillBadge: 'pill-badge', ringBtn: 'ring-btn', ringCircle: 'ring-circle',
ringPct: 'ring-pct', ringSub: 'ring-sub', minBtn: 'min-btn', closeBtn: 'close-btn',
bookTitleEl: 'book-title', bookAuthorEl: 'book-author', authStatusEl: 'auth-status',
passStatusEl: 'pass-status', cacheTextEl: 'cache-text', clearCacheBtn: 'clear-cache-btn',
apiModeGroup: 'api-mode-group', authWarnEl: 'auth-warn', captchaBoxEl: 'captcha-box',
captchaMsgEl: 'captcha-msg', openVerifyBtn: 'open-verify-btn', waitBoxEl: 'wait-box',
fatalBoxEl: 'fatal-box', noticeBoxEl: 'notice-box', sourceSelect: 'source',
translatorSelect: 'translator', langSelect: 'lang', freeWrap: 'free-wrap',
isFreeChk: 'is-free', useMemoryChk: 'use-memory', rangeGroup: 'range-group',
resumeTabBtn: 'resume-tab', rangeInputsEl: 'range-inputs', fromSeqInput: 'from-seq',
toSeqInput: 'to-seq', batchSizeInput: 'batch-size', concurrencyLabel: 'concurrency-label',
concurrencyInput: 'concurrency', minCharsInput: 'min-chars', formatSelect: 'format',
skipCachedChk: 'skip-cached', embedCoverChk: 'embed-cover', autoExportChk: 'auto-export',
progressSection: 'progress-section', progressFill: 'progress-fill', statsLeft: 'stats-left',
statsRight: 'stats-right', logBox: 'log-box', exportBtn: 'export-btn',
retryFailedBtn: 'retry-failed-btn', pauseBtn: 'pause-btn', startBtn: 'start-btn'
};
function mountDom(shadow) {
const bubbleWrap = document.createElement('div');
bubbleWrap.className = 'wtd-bubble-wrap';
bubbleWrap.innerHTML = buildBubbleHtml();
const backdrop = document.createElement('div');
backdrop.className = 'wtd-backdrop is-hidden';
backdrop.innerHTML = buildModalHtml();
shadow.appendChild(bubbleWrap);
shadow.appendChild(backdrop);
const els = { backdrop };
const keys = Object.keys(EL_MAP);
for (let i = 0; i < keys.length; i++) {
els[keys[i]] = shadow.querySelector(`#wtd-${EL_MAP[keys[i]]}`);
}
return els;
}
NS.UiTemplate = { createShadowRoot, mountDom };
})();
(function () {
const NS = MakeEnovelNS;
function getRetryTargetChapters(state) {
if (state.failedChapters.length > 0) {
return { list: state.failedChapters.slice(), isFromGaps: false };
}
if (state.cacheSummary.validCount > 0 && state.cacheSummary.maxSeq > 0 && state.toc.length > 0) {
const gaps = state.toc.filter((ch) => (
Number(ch.seq) <= state.cacheSummary.maxSeq
&& !state.cacheSummary.validUrls.has(ch.slug)
));
if (gaps.length > 0) return { list: gaps, isFromGaps: true };
}
return { list: [], isFromGaps: false };
}
function renderBubble(state, els) {
const { RING_CIRCUMFERENCE } = NS.UiStyles;
const showRing = state.phase !== 'idle';
els.pillBtn.classList.toggle('wtd-hidden', showRing);
els.ringBtn.classList.toggle('wtd-hidden', !showRing);
if (state.cacheSummary.validCount > 0 && state.toc.length > 0) {
els.pillBadge.textContent = `${state.cacheSummary.validCount}/${state.toc.length}`;
els.pillBadge.classList.remove('wtd-hidden');
} else {
els.pillBadge.classList.add('wtd-hidden');
}
if (!showRing) return;
const pct = Math.max(0, Math.min(100, Number(state.progress.percent) || 0));
els.ringCircle.setAttribute('stroke-dashoffset', (RING_CIRCUMFERENCE * (1 - pct / 100)).toFixed(2));
els.ringPct.textContent = `${pct}%`;
els.ringBtn.classList.remove('is-paused', 'is-error', 'is-done');
if (state.phase === 'captcha_required') {
els.ringBtn.classList.add('is-error');
els.ringSub.textContent = 'Xác minh';
} else if (state.phase === 'paused') {
els.ringBtn.classList.add('is-paused');
els.ringSub.textContent = 'Dừng';
} else if (state.phase === 'fatal' || state.phase === 'completed_with_errors') {
els.ringBtn.classList.add('is-error');
els.ringSub.textContent = 'Lỗi';
} else if (state.phase === 'completed') {
els.ringBtn.classList.add('is-done');
els.ringSub.textContent = 'Xong';
} else if (state.phase === 'exporting') {
els.ringSub.textContent = 'Đóng gói';
} else if (state.waitSeconds > 0) {
els.ringBtn.classList.add('is-paused');
els.ringSub.textContent = `Chờ ${state.waitSeconds}s`;
} else {
els.ringSub.textContent = `${state.progress.completedCount + state.progress.skippedCount}/${state.progress.totalSelected}`;
}
els.ringBtn.title = `Tiến độ: ${pct}% (${state.progress.completedCount + state.progress.skippedCount}/${state.progress.totalSelected}) — Bấm để mở`;
}
function renderStatusAndAlerts(state, els) {
const isReader = state.apiMode === 'reader';
if (state.loadingInit) {
els.authStatusEl.textContent = 'Đang kiểm tra tài khoản...';
els.cacheTextEl.textContent = 'Đang tải mục lục & kiểm tra cache...';
} else {
els.authStatusEl.textContent = state.me.authenticated
? `Tài khoản: ${state.me.username} (${state.me.geminiKeys} Gemini key)`
: 'Chưa đăng nhập';
const maxSeq = state.cacheSummary.maxSeq;
els.cacheTextEl.textContent = `Cache IndexedDB: ${state.cacheSummary.validCount}/${state.toc.length} chương${maxSeq > 0 ? ` • Chương cuối: #${maxSeq}` : ''}`;
}
els.passStatusEl.textContent = isReader
? (NS.SiteApi.hasHumanPass() ? '• Xác minh: Còn hạn' : '• Xác minh: Chưa có cf_pass_exp')
: '';
const needsAuth = !state.loadingInit && !state.me.authenticated && !(isReader && state.isFree);
els.authWarnEl.classList.toggle('wtd-hidden', !needsAuth);
const showCaptcha = state.phase === 'captcha_required';
els.captchaBoxEl.classList.toggle('wtd-hidden', !showCaptcha);
if (showCaptcha && state.captchaChapter) {
els.captchaMsgEl.textContent = `Phiên xác minh người thật đã hết hạn (403 CAPTCHA) tại chương #${state.captchaChapter.seq}. Hãy mở 1 chương ở tab mới để xác minh thủ công rồi quay lại bấm "Tiếp tục tải".`;
}
const showWait = state.waitSeconds > 0 && state.phase === 'running';
els.waitBoxEl.classList.toggle('wtd-hidden', !showWait);
if (showWait) {
els.waitBoxEl.textContent = `Đang thích nghi khoảng chờ (${state.waitReason || 'server'}) — tiếp tục sau ${state.waitSeconds}s...`;
}
els.fatalBoxEl.classList.toggle('wtd-hidden', !state.fatalMessage);
if (state.fatalMessage) els.fatalBoxEl.textContent = state.fatalMessage;
els.noticeBoxEl.classList.toggle('wtd-hidden', !state.statusNotice);
if (state.statusNotice) els.noticeBoxEl.textContent = state.statusNotice;
}
function renderFormControls(state, els) {
const isRunning = state.phase === 'running' || state.phase === 'exporting';
const isReader = state.apiMode === 'reader';
els.apiModeGroup.querySelectorAll('.wtd-seg-btn').forEach((btn) => {
btn.classList.toggle('is-active', btn.dataset.apiMode === state.apiMode);
btn.disabled = isRunning;
});
els.freeWrap.classList.toggle('wtd-hidden', !isReader);
els.isFreeChk.disabled = isRunning;
const isGoogle = state.translator === 'google';
els.useMemoryChk.disabled = isRunning || isGoogle;
if (isGoogle) els.useMemoryChk.checked = false;
els.concurrencyLabel.textContent = isReader ? 'Luồng song song (1–3)' : 'Luồng song song (1–10)';
els.concurrencyInput.max = isReader ? '3' : '10';
els.concurrencyInput.value = String(isReader ? state.readerConcurrency : state.ebookConcurrency);
els.rangeGroup.querySelectorAll('.wtd-seg-btn').forEach((btn) => {
btn.classList.toggle('is-active', btn.dataset.mode === state.rangeMode);
btn.disabled = isRunning;
});
els.resumeTabBtn.textContent = state.cacheSummary.maxSeq > 0
? `Tiếp tục (#${state.cacheSummary.maxSeq + 1}→)`
: 'Tiếp tục từ cuối';
els.rangeInputsEl.classList.toggle('wtd-hidden', state.rangeMode !== 'range');
const controls = [
els.sourceSelect, els.translatorSelect, els.langSelect, els.fromSeqInput,
els.toSeqInput, els.batchSizeInput, els.concurrencyInput, els.minCharsInput,
els.formatSelect, els.skipCachedChk, els.autoExportChk
];
for (let i = 0; i < controls.length; i++) controls[i].disabled = isRunning;
els.embedCoverChk.disabled = isRunning || state.format === 'txt';
els.clearCacheBtn.disabled = isRunning || state.cacheSummary.totalCount === 0;
}
function renderProgressAndFooter(state, els) {
const isRunning = state.phase === 'running' || state.phase === 'exporting';
const showProgress = state.phase !== 'idle' || state.logs.length > 0;
els.progressSection.classList.toggle('wtd-hidden', !showProgress);
els.progressFill.style.width = `${state.progress.percent}%`;
els.progressFill.classList.remove('is-paused', 'is-error', 'is-done');
if (state.phase === 'paused' || state.phase === 'captcha_required') els.progressFill.classList.add('is-paused');
else if (state.phase === 'fatal' || state.phase === 'completed_with_errors') els.progressFill.classList.add('is-error');
else if (state.phase === 'completed') els.progressFill.classList.add('is-done');
const hitSuffix = state.apiMode === 'reader'
? ` (HIT: ${state.progress.cacheHitCount}, Làm mượt: ${state.progress.cacheMissCount})`
: '';
els.statsLeft.textContent = `Đợt ${state.progress.currentBatch}/${state.progress.totalBatches} • Xong: ${state.progress.completedCount}${hitSuffix} • Bỏ qua: ${state.progress.skippedCount} • Lỗi: ${state.progress.failedCount}`;
els.statsRight.textContent = `${state.progress.percent}%`;
els.startBtn.classList.toggle('wtd-hidden', isRunning);
els.startBtn.disabled = state.loadingInit || state.toc.length === 0;
els.startBtn.textContent = (state.phase === 'paused' || state.phase === 'captcha_required') ? 'Tiếp tục tải' : 'Bắt đầu tải';
els.pauseBtn.classList.toggle('wtd-hidden', !isRunning);
els.pauseBtn.disabled = state.phase === 'exporting';
const retryInfo = getRetryTargetChapters(state);
els.retryFailedBtn.classList.toggle('wtd-hidden', isRunning || retryInfo.list.length === 0);
els.retryFailedBtn.disabled = state.loadingInit;
els.retryFailedBtn.textContent = retryInfo.isFromGaps
? `Tải lại chương thiếu/lỗi (${retryInfo.list.length})`
: `Tải lại chương lỗi (${retryInfo.list.length})`;
els.exportBtn.disabled = isRunning || state.loadingInit || state.cacheSummary.validCount === 0;
}
function renderAll(state, els) {
els.backdrop.classList.toggle('is-hidden', !state.modalOpen);
renderBubble(state, els);
renderStatusAndAlerts(state, els);
renderFormControls(state, els);
renderProgressAndFooter(state, els);
}
NS.UiRender = { getRetryTargetChapters, renderAll };
})();
(function () {
const NS = MakeEnovelNS;
function mountNovelShortcut(slug) {
const shadow = NS.UiTemplate.createShadowRoot();
const wrap = document.createElement('div');
wrap.className = 'wtd-bubble-wrap';
const btn = document.createElement('button');
btn.className = 'wtd-bubble-pill';
btn.type = 'button';
btn.title = 'Mở trang tạo Ebook (Batch + Cache)';
btn.innerHTML = '<span>📘</span><span>Mở Tải Ebook</span>';
btn.addEventListener('click', () => {
location.href = `/truyen/${encodeURIComponent(slug)}/ebook`;
});
wrap.appendChild(btn);
shadow.appendChild(wrap);
}
function createInitialState(novelProps, pageInfo) {
const { SiteApi, UiStorage } = NS;
const info = pageInfo || { mode: 'ebook', slug: novelProps.novelSlug, chapterSlug: null };
const sitePrefs = SiteApi.readSiteTranslatorPrefs();
const defaultLang = sitePrefs.targetLang || novelProps.locale || 'vi';
const saved = UiStorage.loadPrefs({
batchSize: 50,
ebookConcurrency: 3,
readerConcurrency: 1,
minValidChars: 200,
format: 'epub',
embedCover: true,
skipCached: true,
autoExport: true,
isFree: sitePrefs.isFree,
translator: sitePrefs.translator || 'gemini-4',
useMemory: sitePrefs.useMemory,
targetLang: defaultLang
});
const sourceId = novelProps.defaultSourceId || (novelProps.sources[0] && novelProps.sources[0].sourceId) || 4;
const targetLang = saved.targetLang || defaultLang;
return {
modalOpen: false,
loadingInit: true,
pageInfo: info,
apiMode: info.mode === 'chapter' ? 'reader' : 'ebook',
isFree: Boolean(saved.isFree),
me: { authenticated: false, username: '', geminiKeys: 0, maxConcurrency: 1 },
sourceId,
toc: [],
cacheSummary: { totalCount: 0, validCount: 0, maxSeq: 0, validUrls: new Set() },
rangeMode: 'all',
fromSeq: 1,
toSeq: 1,
translator: saved.translator,
useMemory: saved.translator === 'google' ? false : Boolean(saved.useMemory),
targetLang,
batchSize: Number(saved.batchSize) || 50,
ebookConcurrency: Math.min(10, Math.max(1, Number(saved.ebookConcurrency) || 1)),
readerConcurrency: Math.min(3, Math.max(1, Number(saved.readerConcurrency) || 1)),
minValidChars: Math.min(1000, Math.max(10, Number(saved.minValidChars) || 200)),
format: saved.format === 'txt' ? 'txt' : 'epub',
embedCover: saved.embedCover !== false,
skipCached: saved.skipCached !== false,
autoExport: saved.autoExport !== false,
phase: 'idle',
progress: { percent: 0, totalSelected: 0, skippedCount: 0, completedCount: 0, failedCount: 0, cacheHitCount: 0, cacheMissCount: 0, currentBatch: 0, totalBatches: 0 },
waitSeconds: 0,
waitReason: '',
failedChapters: UiStorage.loadFailedChapters(novelProps.novelId, sourceId, targetLang),
captchaChapter: null,
fatalMessage: '',
statusNotice: '',
logs: [],
abortController: null
};
}
function populateSelects(state, els, novelProps) {
els.bookTitleEl.textContent = novelProps.novelTitle || novelProps.novelSlug;
els.bookAuthorEl.textContent = novelProps.author ? `Tác giả: ${novelProps.author}` : '';
const sources = novelProps.sources.length > 0
? novelProps.sources
: [{ sourceId: state.sourceId, sourceName: novelProps.defaultSourceName || `Nguồn #${state.sourceId}`, chapterCount: 0 }];
sources.forEach((s) => {
const opt = document.createElement('option');
opt.value = String(s.sourceId);
opt.textContent = `${s.sourceName || `Nguồn ${s.sourceId}`}${s.chapterCount ? ` (${s.chapterCount} chương)` : ''}`;
if (Number(s.sourceId) === Number(state.sourceId)) opt.selected = true;
els.sourceSelect.appendChild(opt);
});
NS.SiteApi.TARGET_LANGS.forEach((l) => {
const opt = document.createElement('option');
opt.value = l.code;
opt.textContent = l.label;
if (l.code === state.targetLang) opt.selected = true;
els.langSelect.appendChild(opt);
});
els.isFreeChk.checked = state.isFree;
els.useMemoryChk.checked = state.useMemory;
els.batchSizeInput.value = String(state.batchSize);
els.minCharsInput.value = String(state.minValidChars);
els.formatSelect.value = state.format;
els.skipCachedChk.checked = state.skipCached;
els.embedCoverChk.checked = state.embedCover;
els.autoExportChk.checked = state.autoExport;
}
function populateTranslators(state, els) {
const list = NS.SiteApi.getTranslatorsForMode(state.apiMode, state.isFree);
if (!list.some((t) => t.id === state.translator)) {
state.translator = list[0] ? list[0].id : 'gemini-4';
}
els.translatorSelect.innerHTML = '';
list.forEach((t) => {
const opt = document.createElement('option');
opt.value = t.id;
opt.textContent = t.label;
if (t.id === state.translator) opt.selected = true;
els.translatorSelect.appendChild(opt);
});
}
function persistPrefs(state) {
NS.UiStorage.savePrefs({
batchSize: state.batchSize,
ebookConcurrency: state.ebookConcurrency,
readerConcurrency: state.readerConcurrency,
minValidChars: state.minValidChars,
format: state.format,
embedCover: state.embedCover,
skipCached: state.skipCached,
autoExport: state.autoExport,
isFree: state.isFree,
translator: state.translator,
useMemory: state.useMemory,
targetLang: state.targetLang
});
}
async function runExport(ctx) {
const { state, els, novelProps, render, appendLog } = ctx;
const { CacheStore, Downloader, EpubBuilder, SiteApi } = NS;
const targetList = state.rangeMode === 'range'
? Downloader.selectChaptersByMode(state.toc, { rangeMode: 'range', fromSeq: state.fromSeq, toSeq: state.toSeq })
: state.toc.slice();
if (targetList.length === 0) return;
const prevPhase = state.phase;
state.phase = 'exporting';
state.statusNotice = '';
state.fatalMessage = '';
appendLog(`Đang đọc chương từ IndexedDB để đóng gói ${state.format.toUpperCase()}...`);
render();
try {
const chapters = await CacheStore.getOrderedChapters(novelProps.novelId, state.sourceId, state.targetLang, targetList, state.minValidChars);
if (chapters.length === 0) {
state.fatalMessage = 'Chưa có chương hợp lệ nào trong cache cho khoảng đã chọn.';
state.phase = prevPhase === 'exporting' ? 'idle' : prevPhase;
render();
return;
}
const baseName = EpubBuilder.sanitizeFilename(novelProps.novelSlug || novelProps.novelTitle || 'ebook');
const rangeSuffix = state.rangeMode === 'range' ? `_c${state.fromSeq}-${state.toSeq}` : '';
if (state.format === 'txt') {
const { blob } = EpubBuilder.buildTxt({ title: novelProps.novelTitle, author: novelProps.author, chapters });
EpubBuilder.triggerDownload(blob, `${baseName}${rangeSuffix}.txt`);
state.statusNotice = `Đã xuất file TXT gồm ${chapters.length} chương!`;
} else {
let coverBytes = null;
if (state.embedCover && novelProps.coverUrl) {
appendLog('Đang tải & chuyển ảnh bìa sang JPEG...');
coverBytes = await SiteApi.fetchCoverAsJpeg(novelProps.coverUrl);
if (!coverBytes) appendLog('Không tải được ảnh bìa, tiếp tục đóng gói EPUB không ảnh bìa.');
}
const { blob } = await EpubBuilder.buildEpub({
novelId: novelProps.novelId, title: novelProps.novelTitle, author: novelProps.author,
description: novelProps.description, lang: state.targetLang, chapters, coverBytes,
onProgress: (done, total) => { state.progress.percent = Math.round((done / total) * 100); render(); }
});
EpubBuilder.triggerDownload(blob, `${baseName}${rangeSuffix}.epub`);
state.statusNotice = `Đã xuất file EPUB gồm ${chapters.length} chương${coverBytes ? ' (kèm ảnh bìa)' : ''}!`;
}
appendLog(state.statusNotice);
state.phase = 'completed';
} catch (err) {
state.fatalMessage = `Lỗi khi đóng gói file: ${err ? err.message : err}`;
appendLog(state.fatalMessage);
state.phase = 'fatal';
} finally {
render();
}
}
async function runStartDownload(ctx, modeOverride) {
const { state, novelProps, render, appendLog } = ctx;
const { CacheStore, Downloader, UiRender, UiStorage } = NS;
state.fatalMessage = '';
state.statusNotice = '';
state.captchaChapter = null;
state.waitSeconds = 0;
state.waitReason = '';
const effectiveMode = modeOverride || state.rangeMode;
const retryInfo = effectiveMode === 'retryFailed' ? UiRender.getRetryTargetChapters(state) : { list: [] };
const chapters = Downloader.selectChaptersByMode(state.toc, {
rangeMode: effectiveMode, fromSeq: state.fromSeq, toSeq: state.toSeq,
maxCachedSeq: state.cacheSummary.maxSeq, failedChapters: retryInfo.list
});
if (chapters.length === 0) {
state.statusNotice = 'Không có chương nào cần tải trong phạm vi đã chọn.';
render();
return;
}
const prevFailed = state.failedChapters.slice();
const controller = new AbortController();
state.abortController = controller;
state.phase = 'running';
state.progress = { percent: 0, totalSelected: chapters.length, skippedCount: 0, completedCount: 0, failedCount: 0, cacheHitCount: 0, cacheMissCount: 0, currentBatch: 0, totalBatches: 0 };
render();
const result = await Downloader.runDownload({
apiMode: state.apiMode, isFree: state.isFree, novelId: novelProps.novelId, sourceId: state.sourceId,
translator: state.translator, useMemory: state.useMemory, targetLang: state.targetLang, chapters,
skipCached: effectiveMode === 'retryFailed' ? false : state.skipCached, minValidChars: state.minValidChars,
batchSize: state.batchSize, concurrency: state.apiMode === 'reader' ? state.readerConcurrency : state.ebookConcurrency,
signal: controller.signal,
onWaitCountdown: (sec, reason) => { state.waitSeconds = sec; state.waitReason = reason || ''; render(); },
onProgress: (p) => {
state.progress = { percent: p.percent, totalSelected: p.totalSelected, skippedCount: p.skippedCount, completedCount: p.completedCount, failedCount: p.failedCount, cacheHitCount: p.cacheHitCount || 0, cacheMissCount: p.cacheMissCount || 0, currentBatch: p.currentBatch, totalBatches: p.totalBatches };
state.failedChapters = UiStorage.mergeFailedChapters(prevFailed, p.failedChapters || [], state.cacheSummary.validUrls);
render();
},
onLog: appendLog
});
state.abortController = null;
state.waitSeconds = 0;
state.waitReason = '';
state.phase = result.status;
state.captchaChapter = result.captchaChapter || null;
state.cacheSummary = await CacheStore.getCachedSummary(novelProps.novelId, state.sourceId, state.targetLang, state.minValidChars);
state.failedChapters = UiStorage.mergeFailedChapters(prevFailed, result.failedChapters || [], state.cacheSummary.validUrls);
UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, state.failedChapters);
if (result.status === 'fatal' && result.fatalError) {
state.fatalMessage = `Đã dừng an toàn do lỗi nghiêm trọng: ${result.fatalError.message}. Các chương đã tải vẫn được lưu trong IndexedDB — bạn có thể bấm "Xuất từ Cache" ngay.`;
} else if (result.status === 'paused') {
state.statusNotice = 'Đã tạm dừng. Toàn bộ chương đã tải được lưu trong IndexedDB, bạn có thể bấm "Tiếp tục tải" bất cứ lúc nào.';
} else if (result.status === 'completed_with_errors') {
state.statusNotice = `Hoàn tất tải với ${result.failedCount} chương lỗi. Bạn có thể bấm "Tải lại chương lỗi" hoặc "Xuất từ Cache".`;
} else if (result.status === 'completed') {
const hitText = state.apiMode === 'reader' ? ` • HIT: ${result.cacheHitCount}, Làm mượt: ${result.cacheMissCount}` : '';
state.statusNotice = `Hoàn tất! (Mới tải: ${result.completedCount}${hitText}, Bỏ qua từ cache: ${result.skippedCount}).`;
if (state.autoExport) { await runExport(ctx); return; }
}
render();
}
function bindEvents(ctx) {
const { state, els, novelProps, render, appendLog, refreshCacheSummary, loadTocAndCache } = ctx;
const hideModal = () => { state.modalOpen = false; render(); };
els.pillBtn.addEventListener('click', () => { state.modalOpen = true; render(); });
els.ringBtn.addEventListener('click', () => { state.modalOpen = !state.modalOpen; render(); });
els.minBtn.addEventListener('click', hideModal);
els.closeBtn.addEventListener('click', () => { state.modalOpen = false; if (state.phase === 'completed') state.phase = 'idle'; render(); });
els.backdrop.addEventListener('click', (e) => { if (e.target === els.backdrop) hideModal(); });
els.apiModeGroup.addEventListener('click', (e) => {
const btn = e.target.closest('.wtd-seg-btn');
if (!btn || btn.disabled) return;
const next = btn.dataset.apiMode === 'reader' ? 'reader' : 'ebook';
if (next === state.apiMode) return;
state.apiMode = next;
populateTranslators(state, els);
render();
});
els.isFreeChk.addEventListener('change', () => { state.isFree = els.isFreeChk.checked; populateTranslators(state, els); persistPrefs(state); render(); });
els.openVerifyBtn.addEventListener('click', () => {
const url = state.pageInfo.mode === 'chapter' ? location.href : `/truyen/${encodeURIComponent(novelProps.novelSlug || state.pageInfo.slug || '')}`;
window.open(url, '_blank', 'noopener');
});
els.sourceSelect.addEventListener('change', async () => { state.sourceId = Number(els.sourceSelect.value); state.failedChapters = []; await loadTocAndCache(); });
els.translatorSelect.addEventListener('change', () => { state.translator = els.translatorSelect.value; if (state.translator === 'google') { state.useMemory = false; els.useMemoryChk.checked = false; } persistPrefs(state); render(); });
els.langSelect.addEventListener('change', async () => { state.targetLang = els.langSelect.value; state.failedChapters = []; persistPrefs(state); await refreshCacheSummary(); });
els.useMemoryChk.addEventListener('change', () => { state.useMemory = els.useMemoryChk.checked; persistPrefs(state); });
els.rangeGroup.addEventListener('click', (e) => {
const btn = e.target.closest('.wtd-seg-btn');
if (!btn || btn.disabled) return;
state.rangeMode = btn.dataset.mode;
render();
});
els.fromSeqInput.addEventListener('change', () => { state.fromSeq = Math.max(1, Number(els.fromSeqInput.value) || 1); });
els.toSeqInput.addEventListener('change', () => { state.toSeq = Math.max(1, Number(els.toSeqInput.value) || 1); });
els.batchSizeInput.addEventListener('change', () => { state.batchSize = Math.min(500, Math.max(5, Number(els.batchSizeInput.value) || 50)); els.batchSizeInput.value = String(state.batchSize); persistPrefs(state); });
els.concurrencyInput.addEventListener('change', () => {
const maxC = state.apiMode === 'reader' ? 3 : 10;
const val = Math.min(maxC, Math.max(1, Number(els.concurrencyInput.value) || 1));
if (state.apiMode === 'reader') state.readerConcurrency = val; else state.ebookConcurrency = val;
els.concurrencyInput.value = String(val);
persistPrefs(state);
});
els.minCharsInput.addEventListener('change', async () => { state.minValidChars = Math.min(1000, Math.max(10, Number(els.minCharsInput.value) || 200)); els.minCharsInput.value = String(state.minValidChars); persistPrefs(state); await refreshCacheSummary(); });
els.formatSelect.addEventListener('change', () => { state.format = els.formatSelect.value === 'txt' ? 'txt' : 'epub'; persistPrefs(state); render(); });
els.skipCachedChk.addEventListener('change', () => { state.skipCached = els.skipCachedChk.checked; persistPrefs(state); });
els.embedCoverChk.addEventListener('change', () => { state.embedCover = els.embedCoverChk.checked; persistPrefs(state); });
els.autoExportChk.addEventListener('change', () => { state.autoExport = els.autoExportChk.checked; persistPrefs(state); });
els.clearCacheBtn.addEventListener('click', async () => {
if (!confirm(`Xóa toàn bộ ${state.cacheSummary.totalCount} chương đã lưu trong IndexedDB của truyện này (${state.targetLang})?`)) return;
await NS.CacheStore.clearScope(novelProps.novelId, state.sourceId, state.targetLang);
state.failedChapters = [];
NS.UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, []);
state.statusNotice = 'Đã xóa cache của truyện này.';
appendLog(state.statusNotice);
await refreshCacheSummary();
});
els.startBtn.addEventListener('click', () => runStartDownload(ctx));
els.retryFailedBtn.addEventListener('click', () => runStartDownload(ctx, 'retryFailed'));
els.pauseBtn.addEventListener('click', () => { if (state.abortController) { appendLog('Đang tạm dừng các luồng tải...'); state.abortController.abort(); } });
els.exportBtn.addEventListener('click', () => runExport(ctx));
}
function mountEbookApp(novelProps, pageInfo) {
const { SiteApi, CacheStore, UiTemplate, UiRender, UiStorage } = NS;
const shadow = UiTemplate.createShadowRoot();
const els = UiTemplate.mountDom(shadow);
const state = createInitialState(novelProps, pageInfo);
populateSelects(state, els, novelProps);
populateTranslators(state, els);
const render = () => UiRender.renderAll(state, els);
const appendLog = (msg) => {
const d = new Date();
const ts = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
state.logs.push(`[${ts}] ${msg}`);
if (state.logs.length > 60) state.logs.splice(0, state.logs.length - 60);
els.logBox.textContent = state.logs.join('\n');
els.logBox.scrollTop = els.logBox.scrollHeight;
};
const refreshCacheSummary = async () => {
state.cacheSummary = await CacheStore.getCachedSummary(novelProps.novelId, state.sourceId, state.targetLang, state.minValidChars);
const stored = UiStorage.loadFailedChapters(novelProps.novelId, state.sourceId, state.targetLang);
state.failedChapters = UiStorage.mergeFailedChapters(stored, state.failedChapters, state.cacheSummary.validUrls);
UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, state.failedChapters);
render();
};
const loadTocAndCache = async () => {
state.loadingInit = true;
state.fatalMessage = '';
render();
try {
const [me, tocData] = await Promise.all([SiteApi.fetchMe(), SiteApi.fetchToc(novelProps.novelId, state.sourceId)]);
state.me = me;
state.toc = tocData.chapters;
if (state.toc.length > 0) {
state.fromSeq = state.toc[0].seq || 1;
state.toSeq = state.toc[state.toc.length - 1].seq || state.toc.length;
els.fromSeqInput.value = String(state.fromSeq);
els.toSeqInput.value = String(state.toSeq);
}
if (state.ebookConcurrency > (me.maxConcurrency || 1) && me.authenticated) {
state.ebookConcurrency = me.maxConcurrency || 1;
}
state.cacheSummary = await CacheStore.getCachedSummary(novelProps.novelId, state.sourceId, state.targetLang, state.minValidChars);
const stored = UiStorage.loadFailedChapters(novelProps.novelId, state.sourceId, state.targetLang);
state.failedChapters = UiStorage.mergeFailedChapters(stored, [], state.cacheSummary.validUrls);
UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, state.failedChapters);
} catch (err) {
state.fatalMessage = `Lỗi khởi tạo: ${err ? err.message : err}`;
} finally {
state.loadingInit = false;
render();
}
};
bindEvents({ state, els, novelProps, render, appendLog, refreshCacheSummary, loadTocAndCache });
render();
loadTocAndCache();
}
async function bootstrap() {
if (typeof document === 'undefined' || typeof location === 'undefined' || !NS.SiteApi) return;
const info = NS.SiteApi.detectPageMode(location.pathname);
if (info.mode === 'novel' && info.slug) {
mountNovelShortcut(info.slug);
return;
}
if (info.mode === 'ebook' || info.mode === 'chapter') {
const props = await NS.SiteApi.loadNovelPropsForPage(info, document);
if (props && Number.isFinite(props.novelId) && props.novelId > 0) {
mountEbookApp(props, info);
}
}
}
NS.UI = { bootstrap, mountNovelShortcut, mountEbookApp };
if (typeof globalThis === 'undefined' || !globalThis.__MAKEENOVEL_TEST__) {
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
else bootstrap();
}
})();
})();
