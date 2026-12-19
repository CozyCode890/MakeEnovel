// ==UserScript==
// @name         WebNovel.vn EPUB Exporter (Local)
// @namespace    local.webnovel.epub
// @version      1.0.0
// @description  Xuất truyện từ webnovel.vn sang file EPUB (hỗ trợ chọn khoảng chương, xác nhận mở chương VIP, tối ưu cho Lazibook).
// @homepageURL  https://github.com/CozyCode890/MakeEnovel
// @updateURL    https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-epub.user.js
// @downloadURL  https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-epub.user.js
// @match        https://webnovel.vn/*
// @grant        GM_xmlhttpRequest
// @connect      cdn.webnovel.vn
// @noframes
// @run-at       document-idle
// ==/UserScript==

/* Built by userscripts/tools/build.py — do not edit dist/ directly. */
(function () {
  'use strict';
  const WNEpub = Object.create(null);
  if (typeof globalThis !== 'undefined' && globalThis.__WNEPUB_TEST__) {
    globalThis.WNEpub = WNEpub;
  }
(function () {
const NS = WNEpub;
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
const NS = WNEpub;
const GENERIC_TITLE = /^\s*(?:ch(?:ươ|uo|ư)ng\s*\d+(?:[.,]\d+)?\s*[:：.\-–—]?)?\s*$/iu;
const CHAPTER_LINE = /^\s*ch(?:ươ|uo|ư)ng\s*(\d+(?:[.,]\d+)?)(?:\s*[:：.\-–—]\s*(.*))?\s*$/iu;
const HEADER = /^\s*ch(?:ươ|uo|ư)ng\s*(\d+(?:[.,]\d+)?)\s*[:：.\-–—]?\s*(.*?)\s*$/iu;
const TRIM_CTRL = /^[\s\u0000-\u0020]+|[\s\u0000-\u0020]+$/g;
const INLINE = new Set([
'A', 'ABBR', 'B', 'CITE', 'CODE', 'EM', 'FONT', 'I', 'MARK',
'Q', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U'
]);
const JUNK_SELECTOR = '.bastorypush, .storypush, .unlock__full, .unlock__chapter, script, style, iframe, .ads';
function stripInvalidXmlChars(str) {
if (str == null) return '';
const s = String(str);
let out = '';
for (const ch of s) {
const cp = ch.codePointAt(0);
if (
cp === 0x9 ||
cp === 0xA ||
cp === 0xD ||
(cp >= 0x20 && cp <= 0xD7FF) ||
(cp >= 0xE000 && cp <= 0xFFFD) ||
(cp >= 0x10000 && cp <= 0x10FFFF)
) {
out += ch;
}
}
return out;
}
function escapeXml(str) {
return stripInvalidXmlChars(str)
.replace(/&/g, '&amp;')
.replace(/</g, '&lt;')
.replace(/>/g, '&gt;')
.replace(/"/g, '&quot;')
.replace(/'/g, '&#39;');
}
function normalizeText(str) {
if (str == null) return '';
return stripInvalidXmlChars(String(str).normalize('NFC'));
}
function titleFrom(bodyText, chapterKey) {
if (!bodyText) return null;
const chapter = parseFloat(String(chapterKey).replace(',', '.'));
if (Number.isNaN(chapter)) return null;
const lines = String(bodyText).normalize('NFC').split(/\r?\n/);
let seen = 0;
for (let i = 0; i < lines.length; i++) {
const line = lines[i];
if (!line.trim()) continue;
if (++seen > 8) break;
const m = HEADER.exec(line);
if (!m) continue;
const num = parseFloat(m[1].replace(',', '.'));
if (num !== chapter) continue;
const title = m[2].trim().slice(0, 200);
return title || null;
}
return null;
}
function resolveChapterTitle(rawTitle, bodyText, chapterKey) {
let resolved = rawTitle == null ? '' : String(rawTitle).trim();
if (!resolved || GENERIC_TITLE.test(resolved)) {
const extracted = titleFrom(bodyText, chapterKey);
if (extracted) resolved = extracted;
}
const prefix = 'Chương ' + String(chapterKey);
let displayTitle;
if (!resolved || GENERIC_TITLE.test(resolved)) {
displayTitle = prefix;
} else if (CHAPTER_LINE.test(resolved)) {
displayTitle = resolved;
} else {
displayTitle = prefix + ': ' + resolved;
}
return stripInvalidXmlChars(displayTitle);
}
function cleanParagraphsFromLines(lines, chapterNumber) {
if (!Array.isArray(lines)) return [];
const targetNum = chapterNumber != null && chapterNumber !== ''
? Number(typeof chapterNumber === 'string' ? chapterNumber.replace(',', '.') : chapterNumber)
: NaN;
let checkedFirst = false;
const out = [];
for (let i = 0; i < lines.length; i++) {
const raw = lines[i];
if (raw == null) continue;
let line = String(raw).normalize('NFC').replace(TRIM_CTRL, '');
line = stripInvalidXmlChars(line).replace(TRIM_CTRL, '');
if (!line) continue;
if (!checkedFirst) {
checkedFirst = true;
if (!Number.isNaN(targetNum)) {
const m = CHAPTER_LINE.exec(line);
if (m && parseFloat(m[1].replace(',', '.')) === targetNum) {
continue;
}
}
}
out.push(line);
}
return out;
}
function extractVipLines(rootEl, win) {
const lines = [];
const ps = rootEl.querySelectorAll('p');
for (let i = 0; i < ps.length; i++) {
const p = ps[i];
let spans = [];
const children = p.children;
for (let j = 0; j < children.length; j++) {
const c = children[j];
if (c.tagName === 'SPAN' && c.hasAttribute('data-banquyen')) {
spans.push(c);
}
}
if (!spans.length) continue;
const cs = win.getComputedStyle(p);
if (cs.display === 'flex' && cs.flexDirection === 'column' && spans.length >= 2) {
const keyed = spans.map((s, idx) => ({
el: s,
order: parseInt(win.getComputedStyle(s).order, 10) || 0,
idx
}));
keyed.sort((a, b) => a.order - b.order || a.idx - b.idx);
spans = keyed.map(k => k.el);
}
for (let j = 0; j < spans.length; j++) {
const txt = spans[j].textContent;
if (txt && txt.trim()) {
lines.push(txt);
}
}
}
return lines;
}
function extractVipFromDetachedDoc(doc, content) {
const hostDoc = typeof document !== 'undefined' ? document : doc;
const host = hostDoc.createElement('div');
host.style.cssText = 'position:fixed; left:-99999px; top:-99999px; width:800px; visibility:hidden; pointer-events:none;';
const shadow = host.attachShadow({ mode: 'open' });
const styles = doc.querySelectorAll('style');
for (let i = 0; i < styles.length; i++) {
const st = styles[i];
if (st.textContent && st.textContent.indexOf('data-banquyen') !== -1) {
shadow.appendChild(hostDoc.importNode(st, true));
}
}
const clonedContent = hostDoc.importNode(content, true);
shadow.appendChild(clonedContent);
(hostDoc.body || hostDoc.documentElement).appendChild(host);
const win = hostDoc.defaultView || window;
try {
return extractVipLines(clonedContent, win);
} finally {
host.remove();
}
}
function extractInlineText(el) {
let out = '';
const children = el.childNodes;
for (let i = 0; i < children.length; i++) {
const ch = children[i];
if (ch.nodeType === 3) {
out += ch.nodeValue || '';
} else if (ch.nodeType === 1) {
if (ch.tagName === 'BR') {
out += '\n';
} else if (ch.tagName !== 'SCRIPT' && ch.tagName !== 'STYLE') {
out += extractInlineText(ch);
}
}
}
return out;
}
function extractNormalLines(content) {
const cloned = content.cloneNode(true);
const junk = cloned.querySelectorAll(JUNK_SELECTOR);
for (let i = 0; i < junk.length; i++) {
junk[i].remove();
}
const rawLines = [];
let cur = '';
let brCount = 0;
function pushSplitLines(text) {
const parts = text.split(/\r?\n/);
for (let i = 0; i < parts.length; i++) {
const trimmed = parts[i].trim();
if (trimmed) rawLines.push(trimmed);
}
}
function flushCur() {
if (cur) {
pushSplitLines(cur);
cur = '';
}
brCount = 0;
}
const nodes = cloned.childNodes;
for (let i = 0; i < nodes.length; i++) {
const node = nodes[i];
if (node.nodeType === 3) {
const txt = node.nodeValue || '';
if (txt.trim()) {
if (brCount === 1 && cur) cur += '\n';
cur += txt;
brCount = 0;
} else if (cur && brCount === 0) {
cur += txt;
}
continue;
}
if (node.nodeType !== 1) continue;
const tag = node.tagName;
if (tag === 'BR') {
if (!cur.trim()) {
cur = '';
brCount = 0;
continue;
}
brCount++;
if (brCount >= 2) flushCur();
continue;
}
if (INLINE.has(tag)) {
const txt = extractInlineText(node);
if (txt.trim()) {
if (brCount === 1 && cur) cur += '\n';
cur += txt;
brCount = 0;
} else if (cur && brCount === 0) {
cur += txt;
}
continue;
}
flushCur();
if (tag === 'P' && !node.classList.contains('storypush') && !node.classList.contains('bastorypush')) {
pushSplitLines(extractInlineText(node));
}
}
flushCur();
return rawLines;
}
function hasLockedScriptFlag(doc) {
const scripts = doc.querySelectorAll ? doc.querySelectorAll('script') : [];
for (let i = 0; i < scripts.length; i++) {
const txt = scripts[i].textContent;
if (txt && /\bIS_LOCKED_CHAPTER\s*=\s*true\b/.test(txt)) {
return true;
}
}
return false;
}
function parseUnlockButton(btn) {
if (!btn) {
return {
xuCost: 0,
priceKnown: false,
isFreeClick: false,
requiresLogin: false,
buttonText: ''
};
}
const rawAttr = btn.getAttribute ? btn.getAttribute('data-xu') : null;
const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
const requiresLogin = /đăng\s*nhập/i.test(text);
let xuCost = 0;
let priceKnown = false;
if (rawAttr !== null && String(rawAttr).trim() !== '') {
const attrNum = parseFloat(String(rawAttr).trim().replace(',', '.'));
if (Number.isFinite(attrNum) && attrNum >= 0) {
xuCost = attrNum;
priceKnown = true;
}
}
const textMatch = text.match(/(\d+(?:[.,]\d+)?)\s*xu\b/i);
if (textMatch) {
const parsedTextXu = parseFloat(textMatch[1].replace(',', '.'));
if (Number.isFinite(parsedTextXu) && parsedTextXu >= 0) {
xuCost = parsedTextXu;
priceKnown = true;
}
}
if (!priceKnown && /\(\s*0\s*đ\s*\)/i.test(text)) {
xuCost = 0;
priceKnown = true;
}
const isFreeClick = !requiresLogin && priceKnown && xuCost === 0;
return {
xuCost: priceKnown ? xuCost : 0,
priceKnown,
isFreeClick,
requiresLogin,
buttonText: text
};
}
function extractChapterFromDoc(doc, opts) {
opts = opts || {};
if (!doc) {
return {
isLocked: false,
isFreeClick: false,
priceKnown: true,
requiresLogin: false,
xuCost: 0,
unlockButtonText: '',
title: '',
paragraphs: [],
hasContent: false
};
}
let title = '';
const chapEl = doc.querySelector ? doc.querySelector('.reader__chapter') : null;
if (chapEl && chapEl.textContent) {
title = chapEl.textContent.replace(/\s+/g, ' ').trim();
}
if (!title && doc.title) {
title = String(doc.title).split(' - ')[0].trim();
}
title = stripInvalidXmlChars(title);
const unlockBtn = doc.getElementById ? doc.getElementById('click-to-show') : null;
if (unlockBtn) {
const btnInfo = parseUnlockButton(unlockBtn);
return {
isLocked: true,
isFreeClick: btnInfo.isFreeClick,
priceKnown: btnInfo.priceKnown,
requiresLogin: btnInfo.requiresLogin,
xuCost: btnInfo.xuCost,
unlockButtonText: btnInfo.buttonText,
title,
paragraphs: [],
hasContent: false
};
}
const content = doc.getElementById ? doc.getElementById('chapter-c') : null;
const lockedByScript = hasLockedScriptFlag(doc);
if (!content) {
return {
isLocked: lockedByScript,
isFreeClick: false,
priceKnown: !lockedByScript,
requiresLogin: false,
xuCost: 0,
unlockButtonText: '',
title,
paragraphs: [],
hasContent: false
};
}
let rawLines;
if (content.querySelector('p > span[data-banquyen]')) {
rawLines = opts.liveWindow
? extractVipLines(content, opts.liveWindow)
: extractVipFromDetachedDoc(doc, content);
} else {
rawLines = extractNormalLines(content);
}
if (lockedByScript && rawLines.length === 0) {
return {
isLocked: true,
isFreeClick: false,
priceKnown: false,
requiresLogin: false,
xuCost: 0,
unlockButtonText: '',
title,
paragraphs: [],
hasContent: false
};
}
const paragraphs = cleanParagraphsFromLines(
rawLines,
opts.chapterNumber != null ? opts.chapterNumber : null
);
return {
isLocked: false,
isFreeClick: false,
priceKnown: true,
requiresLogin: false,
xuCost: 0,
unlockButtonText: '',
title,
paragraphs,
hasContent: paragraphs.length > 0
};
}
function sanitizeFileName(name, maxLen = 100) {
if (name == null) return 'webnovel-book';
let s = stripInvalidXmlChars(String(name).normalize('NFC'))
.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
.replace(/\s+/g, ' ')
.replace(/^[.\s]+|[.\s]+$/g, '');
if (maxLen > 0 && s.length > maxLen) {
s = s.slice(0, maxLen).replace(/^[.\s]+|[.\s]+$/g, '');
}
return s || 'webnovel-book';
}
NS.TextCleaner = {
stripInvalidXmlChars,
escapeXml,
normalizeText,
titleFrom,
resolveChapterTitle,
cleanParagraphsFromLines,
parseUnlockButton,
extractChapterFromDoc,
sanitizeFileName,
GENERIC_TITLE,
CHAPTER_LINE,
HEADER
};
})();
(function () {
const NS = WNEpub;
const UNLOCK_LOCK_ATTR = 'data-wn-unlock-lock';
const UNLOCK_IFRAME_ATTR = 'data-wn-unlock-iframe';
const UNLOCK_OWNER_ATTR = 'data-wn-unlock-owner';
const BG_BUSY_ATTR = 'data-wn-bg-busy';
const BG_BUSY_KEY = 'wn.harmony.bg_busy';
const LOCK_TTL_MS = 15000;
const BUSY_TTL_MS = 30000;
const BUSY_HEARTBEAT_MS = 10000;
const INSTANCE_ID = Math.random().toString(36).slice(2, 10);
let leaseCounter = 0;
const activeLeases = new Map();
let heartbeatTimer = null;
let unloadHooksInstalled = false;
function markUnlockIframe(iframe, owner = 'epub') {
if (!iframe || typeof iframe.setAttribute !== 'function') return;
const resolvedOwner = String(owner || 'epub');
try {
iframe.setAttribute(UNLOCK_IFRAME_ATTR, '1');
iframe.setAttribute(UNLOCK_OWNER_ATTR, resolvedOwner);
} catch (_) {}
}
function isUnlockLockedByOther(btn, owner = 'epub') {
if (!btn || typeof btn.getAttribute !== 'function') return false;
const resolvedOwner = String(owner || 'epub');
try {
const raw = btn.getAttribute(UNLOCK_LOCK_ATTR);
if (typeof raw !== 'string' || !raw) return false;
const sep = raw.lastIndexOf(':');
if (sep <= 0) return false;
const lockOwner = raw.slice(0, sep);
const lockTs = Number(raw.slice(sep + 1));
if (!lockOwner || !Number.isFinite(lockTs) || lockTs <= 0) return false;
if (lockOwner === resolvedOwner) return false;
return (Date.now() - lockTs) < LOCK_TTL_MS;
} catch (_) {
return false;
}
}
function claimUnlockLock(btn, owner = 'epub') {
if (!btn || typeof btn.setAttribute !== 'function' || typeof btn.getAttribute !== 'function') {
return false;
}
const resolvedOwner = String(owner || 'epub');
try {
if (isUnlockLockedByOther(btn, resolvedOwner)) {
return false;
}
btn.setAttribute(UNLOCK_LOCK_ATTR, resolvedOwner + ':' + Date.now());
const current = btn.getAttribute(UNLOCK_LOCK_ATTR);
return typeof current === 'string' && current.startsWith(resolvedOwner + ':');
} catch (_) {
return false;
}
}
function releaseUnlockLock(btn, owner = 'epub') {
if (!btn || typeof btn.getAttribute !== 'function' || typeof btn.removeAttribute !== 'function') {
return false;
}
const resolvedOwner = String(owner || 'epub');
try {
const current = btn.getAttribute(UNLOCK_LOCK_ATTR);
if (typeof current === 'string' && current.startsWith(resolvedOwner + ':')) {
btn.removeAttribute(UNLOCK_LOCK_ATTR);
return true;
}
} catch (_) {}
return false;
}
function getStorage() {
try {
if (typeof localStorage !== 'undefined' && localStorage) {
return localStorage;
}
} catch (_) {}
return null;
}
function getRootEl() {
try {
return (typeof document !== 'undefined' && document) ? document.documentElement : null;
} catch (_) {
return null;
}
}
function readPrunedLeases(now) {
const storage = getStorage();
const pruned = Object.create(null);
if (!storage) return pruned;
try {
const raw = storage.getItem(BG_BUSY_KEY);
if (!raw) return pruned;
const parsed = JSON.parse(raw);
if (!parsed || typeof parsed !== 'object' || !parsed.leases || typeof parsed.leases !== 'object') {
return pruned;
}
const entries = Object.entries(parsed.leases);
for (let i = 0; i < entries.length; i++) {
const id = entries[i][0];
const entry = entries[i][1];
if (
entry &&
typeof entry === 'object' &&
Number.isFinite(Number(entry.expiresAt)) &&
Number(entry.expiresAt) > now
) {
pruned[id] = {
owner: String(entry.owner || ''),
task: String(entry.task || ''),
expiresAt: Number(entry.expiresAt)
};
}
}
} catch (_) {}
return pruned;
}
function dispatchBgBusyChange(busy) {
try {
if (typeof document === 'undefined' || !document || typeof CustomEvent !== 'function') return;
document.dispatchEvent(new CustomEvent('wn:bg-busy-change', {
detail: JSON.stringify({ busy: Boolean(busy) })
}));
} catch (_) {}
}
function syncLeases(mutateFn) {
const now = Date.now();
const root = getRootEl();
const wasDomBusy = Boolean(root && root.getAttribute(BG_BUSY_ATTR) === '1');
const leases = readPrunedLeases(now);
if (typeof mutateFn === 'function') {
mutateFn(leases, now);
}
const hasAnyLease = Object.keys(leases).length > 0;
const storage = getStorage();
if (storage) {
try {
if (hasAnyLease) {
storage.setItem(BG_BUSY_KEY, JSON.stringify({
leases,
updatedAt: now
}));
} else {
storage.removeItem(BG_BUSY_KEY);
}
} catch (_) {}
}
const nextBusy = hasAnyLease || activeLeases.size > 0;
if (root) {
try {
if (nextBusy) {
root.setAttribute(BG_BUSY_ATTR, '1');
} else {
root.removeAttribute(BG_BUSY_ATTR);
}
} catch (_) {}
}
if (wasDomBusy !== nextBusy) {
dispatchBgBusyChange(nextBusy);
}
return nextBusy;
}
function stopHeartbeat() {
if (heartbeatTimer !== null) {
clearInterval(heartbeatTimer);
heartbeatTimer = null;
}
}
function startHeartbeatIfNeeded() {
if (heartbeatTimer !== null || activeLeases.size === 0) return;
heartbeatTimer = setInterval(() => {
if (activeLeases.size === 0) {
stopHeartbeat();
return;
}
syncLeases((leases, now) => {
const nextExpiry = now + BUSY_TTL_MS;
for (const [leaseId, meta] of activeLeases.entries()) {
leases[leaseId] = {
owner: meta.owner,
task: meta.task,
expiresAt: nextExpiry
};
}});
}, BUSY_HEARTBEAT_MS);
}
function cleanupAllLocalLeases() {
if (activeLeases.size === 0) {
stopHeartbeat();
return;
}
const idsToRemove = Array.from(activeLeases.keys());
activeLeases.clear();
stopHeartbeat();
syncLeases((leases) => {
for (let i = 0; i < idsToRemove.length; i++) {
delete leases[idsToRemove[i]];
}});
}
function ensureUnloadHooks() {
if (unloadHooksInstalled) return;
unloadHooksInstalled = true;
try {
if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
window.addEventListener('pagehide', cleanupAllLocalLeases);
window.addEventListener('beforeunload', cleanupAllLocalLeases);
}
} catch (_) {}
}
function acquireBgBusy(taskName, owner = 'epub') {
const resolvedOwner = String(owner || 'epub');
const resolvedTask = String(taskName || 'task');
const leaseId = resolvedOwner + ':' + INSTANCE_ID + ':' + (++leaseCounter) + ':' + Date.now();
ensureUnloadHooks();
activeLeases.set(leaseId, { owner: resolvedOwner, task: resolvedTask });
syncLeases((leases, now) => {
leases[leaseId] = {
owner: resolvedOwner,
task: resolvedTask,
expiresAt: now + BUSY_TTL_MS
};
});
startHeartbeatIfNeeded();
let released = false;
return function releaseBgBusy() {
if (released) return;
released = true;
activeLeases.delete(leaseId);
if (activeLeases.size === 0) {
stopHeartbeat();
}
syncLeases((leases) => {
delete leases[leaseId];
});
};
}
function isBgBusy() {
const root = getRootEl();
if (root) {
try {
if (root.getAttribute(BG_BUSY_ATTR) === '1') {
return true;
}
} catch (_) {}
}
const leases = readPrunedLeases(Date.now());
return Object.keys(leases).length > 0;
}
function notifyChapterUnlocked(url, owner = 'epub') {
const resolvedOwner = String(owner || 'epub');
let resolvedUrl = url;
if (!resolvedUrl) {
try {
resolvedUrl = (typeof location !== 'undefined' && location && location.href) ? location.href : '';
} catch (_) {
resolvedUrl = '';
}
}
try {
if (typeof document === 'undefined' || !document || typeof CustomEvent !== 'function') return;
document.dispatchEvent(new CustomEvent('wn:chapter-unlocked', {
detail: JSON.stringify({
url: String(resolvedUrl || ''),
owner: resolvedOwner,
at: Date.now()
})
}));
} catch (_) {}
}
NS.Harmony = {
UNLOCK_LOCK_ATTR,
UNLOCK_IFRAME_ATTR,
UNLOCK_OWNER_ATTR,
BG_BUSY_ATTR,
BG_BUSY_KEY,
LOCK_TTL_MS,
BUSY_TTL_MS,
BUSY_HEARTBEAT_MS,
markUnlockIframe,
isUnlockLockedByOther,
claimUnlockLock,
releaseUnlockLock,
acquireBgBusy,
isBgBusy,
notifyChapterUnlocked
};
})();
(function () {
const NS = WNEpub;
const COPYRIGHT_TEXT = 'Bản quyền thuộc về webnovel.vn - Công ty Cổ phần Top Talent (TOP TALENT JOINT STOCK COMPANY)';
const WATERMARK_COMMENT = '<!-- Bản quyền thuộc về webnovel.vn - Công ty Cổ phần Top Talent (TOP TALENT JOINT STOCK COMPANY) -->';
const STYLES_CSS = [
'body { font-family: serif; line-height: 1.6; margin: 5%; }',
'h1, h2 { line-height: 1.3; margin-top: 0.5em; margin-bottom: 1em; text-align: center; }',
'p { text-indent: 1.2em; margin: 0.55em 0; text-align: justify; }',
'.meta-box { margin: 1em 0; padding: 0.8em; border-top: 1px solid #999; border-bottom: 1px solid #999; }',
'.meta-line { text-indent: 0; text-align: left; margin: 0.3em 0; }',
'.notice { font-style: italic; text-indent: 0; margin: 1.5em 0; text-align: center; }',
'.cover-wrap { text-align: center; margin: 0; padding: 0; }',
'.cover-img { max-width: 100%; max-height: 95vh; }',
'nav ol { list-style-type: none; padding-left: 0; }',
'nav li { margin: 0.45em 0; }',
''
].join('\n');
function detectImageMime(bytes, blobType) {
if (bytes && bytes.byteLength >= 12) {
if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
return 'image/png';
}
if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
&& bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
return 'image/webp';
}
if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
return 'image/jpeg';
}
}
if (blobType === 'image/png' || blobType === 'image/webp' || blobType === 'image/jpeg') {
return blobType;
}
return 'image/jpeg';
}
function extForMime(mime) {
if (mime === 'image/png') return '.png';
if (mime === 'image/webp') return '.webp';
return '.jpg';
}
async function loadImageSource(blob) {
if (typeof createImageBitmap === 'function') {
const bitmap = await createImageBitmap(blob);
return {
source: bitmap,
width: bitmap.width,
height: bitmap.height,
cleanup: () => { if (typeof bitmap.close === 'function') bitmap.close(); }
};
}
if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
const url = URL.createObjectURL(blob);
try {
const img = await new Promise((resolve, reject) => {
const el = new Image();
el.onload = () => resolve(el);
el.onerror = () => reject(new Error('Image decode failed'));
el.src = url;
});
return {
source: img,
width: img.naturalWidth || img.width,
height: img.naturalHeight || img.height,
cleanup: () => {}
};
} finally {
URL.revokeObjectURL(url);
}
}
throw new Error('No image decoder available');
}
async function convertCoverToJpeg(blob) {
if (!blob) return null;
let decoded = null;
try {
decoded = await loadImageSource(blob);
if (decoded.width > 0 && decoded.height > 0) {
let canvas = null;
if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
canvas = document.createElement('canvas');
} else if (typeof OffscreenCanvas !== 'undefined') {
canvas = new OffscreenCanvas(decoded.width, decoded.height);
}
if (canvas) {
canvas.width = decoded.width;
canvas.height = decoded.height;
const ctx = canvas.getContext('2d');
if (ctx) {
ctx.fillStyle = '#FFFFFF';
ctx.fillRect(0, 0, decoded.width, decoded.height);
ctx.drawImage(decoded.source, 0, 0);
const jpegBlob = typeof canvas.toBlob === 'function'
? await new Promise((resolve, reject) => {
canvas.toBlob(
b => (b ? resolve(b) : reject(new Error('canvas.toBlob returned null'))),
'image/jpeg',
0.88
);
})
: await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
if (jpegBytes.byteLength > 0) {
return { bytes: jpegBytes, mime: 'image/jpeg' };
}
}
}
}
} catch (_) {
} finally {
if (decoded) decoded.cleanup();
}
try {
const bytes = new Uint8Array(await blob.arrayBuffer());
if (!bytes.byteLength) return null;
return { bytes, mime: detectImageMime(bytes, blob.type) };
} catch (_) {
return null;
}
}
function buildContainerXml() {
return [
'<?xml version="1.0" encoding="UTF-8"?>',
'<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
'  <rootfiles>',
'    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
'  </rootfiles>',
'</container>',
''
].join('\n');
}
function buildCoverXhtml(esc, title, coverFile) {
return [
'<?xml version="1.0" encoding="UTF-8"?>',
WATERMARK_COMMENT,
'<!DOCTYPE html>',
'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="vi">',
'<head><meta charset="utf-8"/><title>Bìa: ' + esc(title) + '</title><link rel="stylesheet" type="text/css" href="styles.css"/></head>',
'<body><div class="cover-wrap"><img class="cover-img" src="' + esc(coverFile) + '" alt="' + esc(title) + '"/></div></body>',
'</html>',
''
].join('\n');
}
function buildTitleXhtml(TC, meta) {
const esc = TC.escapeXml;
const parts = [
'<?xml version="1.0" encoding="UTF-8"?>\n',
WATERMARK_COMMENT, '\n',
'<!DOCTYPE html>\n',
'<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">\n',
'<head><meta charset="utf-8"/><title>Thông tin &amp; Bản quyền - ', esc(meta.title), '</title>',
'<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n',
'<body>\n',
'<h1>', esc(meta.title), '</h1>\n',
'<div class="meta-box">\n'
];
if (meta.author) {
parts.push('<p class="meta-line"><strong>Tác giả:</strong> ', esc(meta.author), '</p>\n');
}
if (meta.categories.length) {
parts.push('<p class="meta-line"><strong>Thể loại:</strong> ', esc(meta.categories.join(', ')), '</p>\n');
}
if (meta.rangeNote) {
parts.push('<p class="meta-line"><strong>Phạm vi:</strong> ', esc(meta.rangeNote), '</p>\n');
}
if (meta.missingLabels.length) {
parts.push(
'<p class="meta-line"><strong>Chương bị bỏ qua (', String(meta.missingLabels.length), '):</strong> ',
esc(meta.missingLabels.join(', ')), '</p>\n'
);
}
parts.push(
'<p class="meta-line"><strong>Bản quyền:</strong> Nội dung thuộc bản quyền của webnovel.vn và Công ty Cổ phần Top Talent (TOP TALENT JOINT STOCK COMPANY).</p>\n',
'</div>\n'
);
if (meta.description) {
parts.push('<h2>Giới thiệu</h2>\n');
const descLines = meta.description.split(/\r?\n/);
for (let i = 0; i < descLines.length; i++) {
const line = TC.stripInvalidXmlChars(descLines[i]).trim();
if (line) {
parts.push('<p>', esc(line), '</p>\n');
}
}
}
parts.push('</body>\n</html>\n');
return parts.join('');
}
function buildChapterXhtml(esc, ch) {
const parts = [
'<?xml version="1.0" encoding="UTF-8"?>\n',
WATERMARK_COMMENT, '\n',
'<!DOCTYPE html>\n',
'<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">\n',
'<head><meta charset="utf-8"/><title>', esc(ch.displayTitle), '</title>',
'<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n',
'<body>\n',
'<h2>', esc(ch.displayTitle), '</h2>\n'
];
if (ch.missing) {
parts.push('<p class="notice">[Chương này không tải được hoặc chưa được mở khóa.]</p>\n');
} else if (!ch.paragraphs.length) {
parts.push('<p class="notice">[Chương trống]</p>\n');
} else {
for (let i = 0; i < ch.paragraphs.length; i++) {
parts.push('<p>', esc(ch.paragraphs[i]), '</p>\n');
}
}
parts.push('</body>\n</html>\n');
return parts.join('');
}
function buildNavXhtml(esc, title, hasCover, toc) {
const parts = [
'<?xml version="1.0" encoding="UTF-8"?>\n',
WATERMARK_COMMENT, '\n',
'<!DOCTYPE html>\n',
'<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="vi">\n',
'<head><meta charset="utf-8"/><title>Mục lục - ', esc(title), '</title>',
'<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n',
'<body>\n<nav epub:type="toc" id="toc">\n<h1>Mục lục</h1>\n<ol>\n'
];
if (hasCover) {
parts.push('<li><a href="cover.xhtml">Bìa sách</a></li>\n');
}
parts.push('<li><a href="title.xhtml">Thông tin &amp; Bản quyền</a></li>\n');
for (let i = 0; i < toc.length; i++) {
const item = toc[i];
parts.push('<li><a href="', item.fileName, '">', esc(item.displayTitle), '</a></li>\n');
}
parts.push('</ol>\n</nav>\n</body>\n</html>\n');
return parts.join('');
}
function buildTocNcx(esc, bookId, title, hasCover, toc) {
const parts = [
'<?xml version="1.0" encoding="UTF-8"?>\n',
WATERMARK_COMMENT, '\n',
'<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n',
'<head>\n',
'  <meta name="dtb:uid" content="', esc(bookId), '"/>\n',
'  <meta name="dtb:depth" content="1"/>\n',
'  <meta name="dtb:totalPageCount" content="0"/>\n',
'  <meta name="dtb:maxPageNumber" content="0"/>\n',
'</head>\n',
'<docTitle><text>', esc(title), '</text></docTitle>\n',
'<navMap>\n'
];
let order = 1;
if (hasCover) {
parts.push(
'  <navPoint id="nav-cover" playOrder="', String(order++),
'"><navLabel><text>Bìa sách</text></navLabel><content src="cover.xhtml"/></navPoint>\n'
);
}
parts.push(
'  <navPoint id="nav-title" playOrder="', String(order++),
'"><navLabel><text>Thông tin &amp; Bản quyền</text></navLabel><content src="title.xhtml"/></navPoint>\n'
);
for (let i = 0; i < toc.length; i++) {
const item = toc[i];
parts.push(
'  <navPoint id="nav-', item.id, '" playOrder="', String(order++),
'"><navLabel><text>', esc(item.displayTitle),
'</text></navLabel><content src="', item.fileName, '"/></navPoint>\n'
);
}
parts.push('</navMap>\n</ncx>\n');
return parts.join('');
}
function buildContentOpf(esc, bookId, meta, modified, hasCover, coverFile, coverMime, toc) {
const parts = [
'<?xml version="1.0" encoding="UTF-8"?>\n',
WATERMARK_COMMENT, '\n',
'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">\n',
'  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">\n',
'    <dc:identifier id="BookId">', esc(bookId), '</dc:identifier>\n',
'    <dc:title>', esc(meta.title), '</dc:title>\n',
'    <dc:language>vi</dc:language>\n'
];
if (meta.author) {
parts.push('    <dc:creator>', esc(meta.author), '</dc:creator>\n');
}
if (meta.description) {
parts.push('    <dc:description>', esc(meta.description), '</dc:description>\n');
}
for (let i = 0; i < meta.categories.length; i++) {
parts.push('    <dc:subject>', esc(meta.categories[i]), '</dc:subject>\n');
}
parts.push(
'    <dc:rights>', esc(COPYRIGHT_TEXT), '</dc:rights>\n',
'    <meta property="wn:copyright">', esc(COPYRIGHT_TEXT), '</meta>\n',
'    <meta property="dcterms:modified">', modified, '</meta>\n'
);
if (hasCover) {
parts.push('    <meta name="cover" content="cover-image"/>\n');
}
parts.push(
'  </metadata>\n',
'  <manifest>\n',
'    <item id="css" href="styles.css" media-type="text/css"/>\n',
'    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n',
'    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n',
'    <item id="title-page" href="title.xhtml" media-type="application/xhtml+xml"/>\n'
);
if (hasCover) {
parts.push(
'    <item id="cover-image" href="', esc(coverFile), '" media-type="', esc(coverMime), '" properties="cover-image"/>\n',
'    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>\n'
);
}
for (let i = 0; i < toc.length; i++) {
const item = toc[i];
parts.push('    <item id="', item.id, '" href="', item.fileName, '" media-type="application/xhtml+xml"/>\n');
}
parts.push('  </manifest>\n  <spine toc="ncx">\n');
if (hasCover) {
parts.push('    <itemref idref="cover-page"/>\n');
}
parts.push(
'    <itemref idref="title-page"/>\n',
'    <itemref idref="nav" linear="no"/>\n'
);
for (let i = 0; i < toc.length; i++) {
parts.push('    <itemref idref="', toc[i].id, '"/>\n');
}
parts.push('  </spine>\n  <guide>\n');
if (hasCover) {
parts.push('    <reference type="cover" title="Bìa sách" href="cover.xhtml"/>\n');
}
parts.push(
'    <reference type="toc" title="Mục lục" href="nav.xhtml"/>\n',
'  </guide>\n</package>\n'
);
return parts.join('');
}
function normalizeBookMeta(TC, rawMeta) {
const clean = (v) => TC.stripInvalidXmlChars(v == null ? '' : String(v)).trim();
const rawSlug = clean(rawMeta.slug == null ? 'book' : rawMeta.slug) || 'book';
const safeSlug = rawSlug.replace(/[^A-Za-z0-9._-]/g, '_');
return {
slug: safeSlug,
title: clean(rawMeta.title) || rawSlug,
author: clean(rawMeta.author),
description: clean(rawMeta.description),
categories: Array.isArray(rawMeta.categories) ? rawMeta.categories.map(clean).filter(Boolean) : [],
rangeNote: clean(rawMeta.rangeNote),
missingLabels: Array.isArray(rawMeta.missingLabels) ? rawMeta.missingLabels.map(clean).filter(Boolean) : []
};
}
async function appendChaptersToZip(zip, TC, chapters, onProgress) {
const list = Array.isArray(chapters) ? chapters : [];
const toc = [];
for (let i = 0; i < list.length; i++) {
const ch = list[i] || {};
const id = 'ch_' + String(i + 1).padStart(5, '0');
const fileName = id + '.xhtml';
const chapterKey = ch.key != null ? String(ch.key) : (ch.number != null ? String(ch.number) : String(i + 1));
const chapterNum = ch.number != null ? Number(ch.number) : parseFloat(chapterKey.replace(',', '.'));
const missing = !!ch.missing;
const rawLines = Array.isArray(ch.paragraphs)
? ch.paragraphs
: (typeof ch.content === 'string' ? ch.content.split(/\r?\n/) : []);
const bodyText = Array.isArray(ch.paragraphs) ? rawLines.join('\n') : (typeof ch.content === 'string' ? ch.content : '');
const displayTitle = TC.resolveChapterTitle(ch.title, missing ? '' : bodyText, chapterKey);
const paragraphs = missing ? [] : TC.cleanParagraphsFromLines(rawLines, Number.isNaN(chapterNum) ? null : chapterNum);
await zip.addDeflated('OEBPS/' + fileName, buildChapterXhtml(TC.escapeXml, { displayTitle, paragraphs, missing }));
toc.push({ id, fileName, displayTitle });
if (typeof onProgress === 'function') onProgress(i + 1, list.length);
if ((i + 1) % 50 === 0 && i + 1 < list.length) {
await new Promise((resolve) => setTimeout(resolve, 0));
}
}
return toc;
}
async function buildEpub(bookMeta, chapters, onProgress) {
const { ZipWriter, TextCleaner: TC } = NS;
if (!ZipWriter || !TC) throw new Error('WNEpub.ZipWriter and WNEpub.TextCleaner are required');
const rawMeta = bookMeta || {};
const meta = normalizeBookMeta(TC, rawMeta);
const cover = rawMeta.cover && rawMeta.cover.bytes && rawMeta.cover.bytes.byteLength > 0 ? rawMeta.cover : null;
const hasCover = !!cover;
const coverMime = hasCover ? (cover.mime || 'image/jpeg') : 'image/jpeg';
const coverFile = 'cover' + extForMime(coverMime);
const bookId = 'urn:webnovel-vn:' + meta.slug;
const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const esc = TC.escapeXml;
const zip = ZipWriter.create();
zip.addStored('mimetype', 'application/epub+zip');
await zip.addDeflated('META-INF/container.xml', buildContainerXml());
await zip.addDeflated('META-INF/copyright.txt', COPYRIGHT_TEXT + '\n');
await zip.addDeflated('OEBPS/styles.css', STYLES_CSS);
if (hasCover) {
await zip.addDeflated('OEBPS/' + coverFile, cover.bytes);
await zip.addDeflated('OEBPS/cover.xhtml', buildCoverXhtml(esc, meta.title, coverFile));
}
await zip.addDeflated('OEBPS/title.xhtml', buildTitleXhtml(TC, meta));
const toc = await appendChaptersToZip(zip, TC, chapters, onProgress);
await zip.addDeflated('OEBPS/nav.xhtml', buildNavXhtml(esc, meta.title, hasCover, toc));
await zip.addDeflated('OEBPS/toc.ncx', buildTocNcx(esc, bookId, meta.title, hasCover, toc));
await zip.addDeflated('OEBPS/content.opf', buildContentOpf(esc, bookId, meta, modified, hasCover, coverFile, coverMime, toc));
return await zip.toBlob('application/epub+zip');
}
NS.EpubBuilder = {
COPYRIGHT_TEXT,
WATERMARK_COMMENT,
convertCoverToJpeg,
buildEpub
};
})();
(function () {
const NS = WNEpub;
const DB_NAME = 'wn_epub_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'chapters';
const INDEX_BY_SLUG = 'by_slug';
let dbPromise = null;
let useMemoryFallback = false;
const memoryStore = new Map();
function getMemoryNovelMap(slug, createIfMissing) {
let novelMap = memoryStore.get(slug);
if (!novelMap && createIfMissing) {
novelMap = new Map();
memoryStore.set(slug, novelMap);
}
return novelMap || null;
}
function cloneRecord(record) {
if (!record) return null;
return {
...record,
paragraphs: Array.isArray(record.paragraphs) ? record.paragraphs.slice() : []
};
}
function normalizeSlug(slug) {
return typeof slug === 'string' ? slug.trim() : String(slug || '').trim();
}
function normalizeNumber(num) {
if (num === null || num === undefined || num === '') return NaN;
const parsed = Number(num);
return Number.isFinite(parsed) ? parsed : NaN;
}
function openDatabase() {
if (useMemoryFallback) {
return Promise.resolve(null);
}
if (dbPromise) {
return dbPromise;
}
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
store = db.createObjectStore(STORE_NAME, { keyPath: ['slug', 'number'] });
} else {
store = req.transaction.objectStore(STORE_NAME);
}
if (!store.indexNames.contains(INDEX_BY_SLUG)) {
store.createIndex(INDEX_BY_SLUG, 'slug', { unique: false });
}
} catch (_) {
}
};
req.onsuccess = () => {
const db = req.result;
db.onversionchange = () => {
try {
db.close();
} catch (_) {}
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
if (!db) {
return fallbackFn();
}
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
async function getChapter(slug, number) {
const cleanSlug = normalizeSlug(slug);
const cleanNum = normalizeNumber(number);
if (!cleanSlug || !Number.isFinite(cleanNum)) {
return null;
}
const fromMemory = () => {
const novelMap = getMemoryNovelMap(cleanSlug, false);
return novelMap ? cloneRecord(novelMap.get(cleanNum)) : null;
};
return withStore(
'readonly',
async (store) => {
const result = await requestToPromise(store.get([cleanSlug, cleanNum]));
return result || null;
},
fromMemory
);
}
async function getChaptersMap(slug) {
const cleanSlug = normalizeSlug(slug);
if (!cleanSlug) {
return new Map();
}
const fromMemory = () => {
const out = new Map();
const novelMap = getMemoryNovelMap(cleanSlug, false);
if (novelMap) {
for (const [num, rec] of novelMap.entries()) {
out.set(num, cloneRecord(rec));
}
}
return out;
};
return withStore(
'readonly',
async (store) => {
const out = new Map();
const index = store.index(INDEX_BY_SLUG);
const keyRange = IDBKeyRange.only(cleanSlug);
await new Promise((resolve, reject) => {
const req = index.openCursor(keyRange);
req.onsuccess = () => {
const cursor = req.result;
if (cursor) {
const rec = cursor.value;
if (rec && Number.isFinite(rec.number)) {
out.set(rec.number, rec);
}
cursor.continue();
} else {
resolve();
}
};
req.onerror = () => reject(req.error || new Error('Cursor failed'));
});
return out;
},
fromMemory
);
}
async function putChapter(slug, record) {
const cleanSlug = normalizeSlug(slug);
if (!cleanSlug || !record) {
return null;
}
const cleanNum = normalizeNumber(record.number);
if (!Number.isFinite(cleanNum)) {
return null;
}
const item = {
...record,
slug: cleanSlug,
number: cleanNum,
updatedAt: Date.now()
};
const toMemory = () => {
const novelMap = getMemoryNovelMap(cleanSlug, true);
novelMap.set(cleanNum, cloneRecord(item));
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
async function countChapters(slug) {
const cleanSlug = normalizeSlug(slug);
if (!cleanSlug) {
return 0;
}
const fromMemory = () => {
const novelMap = getMemoryNovelMap(cleanSlug, false);
return novelMap ? novelMap.size : 0;
};
return withStore(
'readonly',
async (store) => {
const index = store.index(INDEX_BY_SLUG);
const count = await requestToPromise(index.count(IDBKeyRange.only(cleanSlug)));
return Number(count) || 0;
},
fromMemory
);
}
async function clearNovel(slug) {
const cleanSlug = normalizeSlug(slug);
if (!cleanSlug) {
return;
}
memoryStore.delete(cleanSlug);
await withStore(
'readwrite',
async (store, tx) => {
const index = store.index(INDEX_BY_SLUG);
const req = index.openCursor(IDBKeyRange.only(cleanSlug));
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
NS.CacheStore = {
getChapter,
getChaptersMap,
putChapter,
countChapters,
clearNovel
};
})();
(function () {
const NS = WNEpub;
const RETRY_BACKOFF_MS = [600, 1500, 3500];
const CHAPTER_PATH_RE = /^\/([^/]+)\/chuong-(\d+(?:\.\d+)?)\/?$/i;
const INSUFFICIENT_COINS_RE = /chưa đủ|không đủ|thiếu xu|hết xu|nạp thêm|nạp xu/i;
const LOGIN_REQUIRED_RE = /đăng nhập/i;
function createAbortError(message) {
const msg = message || 'Aborted';
if (typeof DOMException === 'function') {
return new DOMException(msg, 'AbortError');
}
const err = new Error(msg);
err.name = 'AbortError';
return err;
}
function isAbortError(err) {
return Boolean(err && (err.name === 'AbortError' || err.code === 20));
}
function abortableSleep(ms, signal) {
if (signal && signal.aborted) {
return Promise.reject(createAbortError());
}
const delay = Math.max(0, Number(ms) || 0);
if (delay === 0) {
return Promise.resolve();
}
return new Promise((resolve, reject) => {
let timerId = null;
const onAbort = () => {
if (timerId !== null) {
clearTimeout(timerId);
timerId = null;
}
if (signal) {
signal.removeEventListener('abort', onAbort);
}
reject(createAbortError());
};
if (signal) {
signal.addEventListener('abort', onAbort, { once: true });
}
timerId = setTimeout(() => {
timerId = null;
if (signal) {
signal.removeEventListener('abort', onAbort);
}
resolve();
}, delay);
});
}
function getBaseOrigin(fallbackUrl) {
if (fallbackUrl) {
try {
const u = new URL(fallbackUrl);
if (u.origin && u.origin !== 'null') return u.origin;
} catch (_) {}
}
if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
return location.origin;
}
return 'https://webnovel.vn';
}
function normalizePathname(pathname) {
const cleaned = String(pathname || '/').replace(/\/+$/, '');
return cleaned || '/';
}
function parseChapterNumberFromUrl(url) {
if (!url) return undefined;
try {
const u = new URL(url, getBaseOrigin());
const m = u.pathname.match(CHAPTER_PATH_RE);
return m ? parseFloat(m[2]) : undefined;
} catch (_) {
const m = String(url).match(/\/chuong-(\d+(?:\.\d+)?)\/?$/i);
return m ? parseFloat(m[1]) : undefined;
}
}
function getPageContext() {
if (typeof location === 'undefined') return null;
const pathname = location.pathname || '';
const origin = getBaseOrigin();
const chapMatch = pathname.match(CHAPTER_PATH_RE);
if (chapMatch) {
const slug = chapMatch[1];
const chapterNumber = parseFloat(chapMatch[2]);
return {
type: 'chapter',
slug,
chapterKey: chapMatch[2],
chapterNumber,
chapterNum: chapterNumber,
novelUrl: origin + '/' + slug + '/'
};
}
if (
typeof document !== 'undefined' &&
(document.querySelector('.book-detail') || document.getElementById('book-detail-title'))
) {
let slug = '';
if (typeof window !== 'undefined' && typeof window.slug === 'string' && window.slug.trim()) {
slug = window.slug.trim();
} else {
const pathMatch = pathname.match(/^\/([^/]+)(?:\/\d+)?\/?$/);
slug = pathMatch ? pathMatch[1] : '';
}
if (slug) {
return {
type: 'novel',
slug,
novelUrl: origin + '/' + slug + '/'
};
}
}
return null;
}
function readInlineScriptText(doc) {
const scripts = doc.querySelectorAll('script:not([src])');
let combined = '';
for (let i = 0; i < scripts.length; i++) {
const text = scripts[i].textContent;
if (text) {
combined += '\n' + text;
}
}
return combined;
}
function decodeJsStringLiteral(raw) {
if (!raw) return '';
return raw
.replace(/\\'/g, "'")
.replace(/\\"/g, '"')
.replace(/\\n/g, '\n')
.replace(/\\r/g, '\r')
.replace(/\\t/g, '\t')
.replace(/\\\\/g, '\\');
}
function findBookJsonLd(doc) {
const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
for (let i = 0; i < scripts.length; i++) {
const raw = (scripts[i].textContent || '').trim();
if (!raw) continue;
let parsed;
try {
parsed = JSON.parse(raw);
} catch (_) {
continue;
}
const found = findBookObjectInJsonLd(parsed);
if (found) return found;
}
return null;
}
function findBookObjectInJsonLd(node) {
if (!node || typeof node !== 'object') return null;
if (Array.isArray(node)) {
for (let i = 0; i < node.length; i++) {
const hit = findBookObjectInJsonLd(node[i]);
if (hit) return hit;
}
return null;
}
const typeVal = node['@type'];
if (typeVal === 'Book' || (Array.isArray(typeVal) && typeVal.includes('Book'))) {
return node;
}
if (Array.isArray(node['@graph'])) {
const hit = findBookObjectInJsonLd(node['@graph']);
if (hit) return hit;
}
return null;
}
function extractAuthorFromJsonLd(bookLd) {
if (!bookLd || !bookLd.author) return '';
const author = bookLd.author;
if (typeof author === 'string') return author.trim();
if (Array.isArray(author)) {
const names = author
.map((item) => (typeof item === 'string' ? item : item && item.name ? String(item.name) : ''))
.map((s) => s.trim())
.filter(Boolean);
return names.join(', ');
}
if (typeof author === 'object' && author.name) {
return String(author.name).trim();
}
return '';
}
function htmlSummaryToText(summaryEl, doc) {
if (!summaryEl) return '';
const rawHtml = summaryEl.innerHTML || '';
if (!rawHtml.trim()) return '';
const withNewlines = rawHtml
.replace(/<br\s*\/?>/gi, '\n')
.replace(/<\/?(?:p|div)(?:\s[^>]*)?>/gi, '\n')
.replace(/<[^>]*>/g, '');
const tempEl = doc.createElement('div');
tempEl.innerHTML = withNewlines;
const decoded = tempEl.textContent || '';
return decoded
.replace(/\r\n?/g, '\n')
.replace(/\u00a0/g, ' ')
.replace(/[ \t]+\n/g, '\n')
.replace(/\n{3,}/g, '\n\n')
.trim();
}
function parseMaxPageFromDoc(doc) {
let maxPage = 1;
if (!doc) return maxPage;
const links = doc.querySelectorAll('.pagination__link[data-page]');
for (let i = 0; i < links.length; i++) {
const n = parseInt(links[i].getAttribute('data-page') || '', 10);
if (Number.isFinite(n) && n > maxPage) maxPage = n;
}
const goBtns = doc.querySelectorAll('.pagination__go-btn[data-max]');
for (let i = 0; i < goBtns.length; i++) {
const n = parseInt(goBtns[i].getAttribute('data-max') || '', 10);
if (Number.isFinite(n) && n > maxPage) maxPage = n;
}
return maxPage;
}
function extractMetaFromDoc(doc, parsedUrl, canonicalNovelUrl, isCurrentDoc) {
const scriptText = readInlineScriptText(doc);
const bookLd = findBookJsonLd(doc);
const storyIdMatch = scriptText.match(/\bstory_id\s*=\s*['"]?(\d+)['"]?/);
let storyId = storyIdMatch ? storyIdMatch[1] : '';
if (!storyId && isCurrentDoc && typeof window !== 'undefined' && window.story_id != null) {
const winId = String(window.story_id).match(/^\d+$/);
if (winId) storyId = winId[0];
}
const slugMatch = scriptText.match(/\bslug\s*=\s*(['"])([^'"]+)\1/);
let slug = slugMatch ? slugMatch[2].trim() : '';
if (!slug && isCurrentDoc && typeof window !== 'undefined' && typeof window.slug === 'string') slug = window.slug.trim();
if (!slug) slug = parsedUrl.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '';
const detailTitleEl = doc.getElementById('book-detail-title');
const detailTitle = detailTitleEl && detailTitleEl.textContent ? detailTitleEl.textContent.replace(/\s*-\s*Trang\s+\d+\s*$/i, '').trim() : '';
const storyNameMatch = scriptText.match(/\bstoryname\s*=\s*(['"])((?:\\.|(?!\1).)*)\1/);
const inlineTitle = storyNameMatch
? decodeJsStringLiteral(storyNameMatch[2]).trim()
: (isCurrentDoc && typeof window !== 'undefined' && typeof window.storyname === 'string' ? window.storyname.trim() : '');
const ogTitleMeta = doc.querySelector('meta[property="og:title"]');
const ogTitle = ogTitleMeta && ogTitleMeta.getAttribute('content') ? ogTitleMeta.getAttribute('content').replace(/\s*-\s*Trang\s+\d+\s*$/i, '').trim() : '';
const h1El = doc.querySelector('h1');
const title = detailTitle || inlineTitle || ogTitle || (h1El && h1El.textContent ? h1El.textContent.trim() : '') || '';
const authorEl = doc.querySelector('.book-detail__author a');
const author = (authorEl && authorEl.textContent ? authorEl.textContent.trim() : '') || extractAuthorFromJsonLd(bookLd) || '';
const categories = Array.from(doc.querySelectorAll('.book-detail__genres a.genre')).map((el) => (el.textContent || '').trim()).filter(Boolean);
const summaryText = htmlSummaryToText(doc.querySelector('.book-detail__summary'), doc);
const ldDesc = bookLd && typeof bookLd.description === 'string' ? bookLd.description.replace(/\r\n?/g, '\n').trim() : '';
const description = summaryText || ldDesc || '';
const ogImg = doc.querySelector('meta[property="og:image"]');
const coverImg = doc.querySelector('.book-detail__cover img');
const rawCover = (ogImg && ogImg.getAttribute('content') ? ogImg.getAttribute('content').trim() : '') || (coverImg && coverImg.getAttribute('src') ? coverImg.getAttribute('src').trim() : '');
let coverUrl = '';
if (rawCover) { try { coverUrl = new URL(rawCover, canonicalNovelUrl).href; } catch (_) { coverUrl = rawCover; } }
return { storyId, slug, novelUrl: canonicalNovelUrl, title, author, categories, description, coverUrl, totalPages: parseMaxPageFromDoc(doc) };
}
async function fetchBookMeta(novelUrl, opts) {
const signal = opts && opts.signal ? opts.signal : undefined;
if (signal && signal.aborted) throw createAbortError();
const parsedUrl = new URL(novelUrl, getBaseOrigin());
const canonicalNovelUrl = parsedUrl.origin + normalizePathname(parsedUrl.pathname).replace(/\/+$/, '') + '/';
const isCurrentDoc = typeof location !== 'undefined' && typeof document !== 'undefined'
&& location.origin === parsedUrl.origin
&& normalizePathname(location.pathname) === normalizePathname(parsedUrl.pathname)
&& !/^\/[^/]+\/\d+\/?$/.test(location.pathname || '')
&& Boolean(document.querySelector('.book-detail'));
let doc;
if (isCurrentDoc) {
doc = document;
} else {
const res = await fetch(canonicalNovelUrl, { credentials: 'include', signal });
if (!res.ok) throw new Error('Không thể tải trang truyện (HTTP ' + res.status + ').');
doc = new DOMParser().parseFromString(await res.text(), 'text/html');
}
return extractMetaFromDoc(doc, parsedUrl, canonicalNovelUrl, isCurrentDoc);
}
NS.SiteDom = {
RETRY_BACKOFF_MS, createAbortError, isAbortError, abortableSleep,
getBaseOrigin, normalizePathname, parseChapterNumberFromUrl, getPageContext, fetchBookMeta
};
})();
(function () {
const NS = WNEpub;
const INSUFFICIENT_COINS_RE = /chưa đủ|không đủ|thiếu xu|hết xu|nạp thêm|nạp xu/i;
const LOGIN_REQUIRED_RE = /đăng nhập/i;
function extractMessageText(arg) {
if (arg == null) return '';
if (typeof arg === 'string') return arg.trim();
if (typeof arg === 'object') {
const candidate = arg.message || arg.text || arg.title || arg.html || arg.msg || '';
return String(candidate).trim();
}
return String(arg).trim();
}
function isElementVisible(win, el) {
if (!el) return false;
try {
const style = win.getComputedStyle(el);
if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
const rect = el.getBoundingClientRect();
return rect.width > 0 && rect.height > 0;
} catch (_) {
return false;
}
}
async function tryPassiveChapterFetch(chapterUrl, chapterNumber, signal) {
const D = NS.SiteDom;
try {
const res = await fetch(chapterUrl, { credentials: 'include', signal });
if (signal && signal.aborted) throw D.createAbortError();
if (res && res.ok) {
const html = await res.text();
if (signal && signal.aborted) throw D.createAbortError();
const doc = new DOMParser().parseFromString(html, 'text/html');
const parsed = NS.TextCleaner.extractChapterFromDoc(doc, { chapterNumber });
if (parsed && !parsed.isLocked && parsed.hasContent) {
return { status: 'unlocked', title: parsed.title, paragraphs: parsed.paragraphs, actualXuCost: 0 };
}
}
} catch (err) {
if (D.isAbortError(err) || (signal && signal.aborted)) throw D.createAbortError();
}
return null;
}
function hookWindowDialogs(win, onMessage) {
if (!win) return;
try {
if (typeof win.alert === 'function' && !win.alert.__wnWrapped) {
const orig = win.alert.bind(win);
const wrapped = function (msg) {
onMessage(msg);
try { return orig(msg); } catch (_) { return undefined; }
};
wrapped.__wnWrapped = true;
win.alert = wrapped;
}
} catch (_) {}
try {
if (typeof win.toast === 'function' && !win.toast.__wnWrapped) {
const orig = win.toast.bind(win);
const wrapped = function () {
if (arguments.length > 0) onMessage(arguments[0]);
try { return orig.apply(this, arguments); } catch (_) { return undefined; }
};
wrapped.__wnWrapped = true;
win.toast = wrapped;
}
} catch (_) {}
}
function checkDomToasts(doc, onMessage, isSettled) {
if (!doc) return;
const nodes = doc.querySelectorAll('.toast, .toast-message, .swal2-html-container, .swal2-title');
for (let i = 0; i < nodes.length; i++) {
const text = (nodes[i].textContent || '').trim();
if (text) {
onMessage(text);
if (isSettled()) return;
}
}
}
function evaluateClickButton(btn, opts, expectedXu) {
const info = (NS.TextCleaner && typeof NS.TextCleaner.parseUnlockButton === 'function')
? NS.TextCleaner.parseUnlockButton(btn)
: { xuCost: 0, priceKnown: false, isFreeClick: false, requiresLogin: false, buttonText: '' };
if (info.requiresLogin) {
return { abortResult: { status: 'not_logged_in', message: 'Cần đăng nhập webnovel.vn để mở chương này.' } };
}
if (opts.freeOnly) {
if (!info.isFreeClick) {
return {
abortResult: {
status: 'paid_required',
xuCost: info.xuCost,
priceKnown: info.priceKnown,
requiresLogin: info.requiresLogin,
buttonText: info.buttonText
}
};
}
} else if (opts.maxAllowedXu !== null && info.priceKnown && info.xuCost > opts.maxAllowedXu) {
return {
abortResult: {
status: 'price_mismatch',
xuCost: info.xuCost,
expectedXu: opts.maxAllowedXu,
message: 'Giá thực tế (' + info.xuCost + ' Xu) cao hơn mức đã xác nhận (' + opts.maxAllowedXu + ' Xu). Đã dừng để tránh trừ xu ngoài ý muốn.'
}
};
}
return { abortResult: null, xuCost: info.priceKnown ? info.xuCost : (Number(expectedXu) || 0) };
}
function createIframeCleaner(iframe, state) {
return () => {
if (state.observer) { try { state.observer.disconnect(); } catch (_) {} state.observer = null; }
for (const k of ['overallTimer', 'autoClickTimer', 'layoutTimer', 'postClickCheckTimer']) {
if (state[k] !== null) { clearTimeout(state[k]); state[k] = null; }
}
if (state.pollInterval !== null) { clearInterval(state.pollInterval); state.pollInterval = null; }
try {
if (NS.Harmony && (!state.settled || !state.unlockCompleted)) {
const btn = iframe.contentDocument && iframe.contentDocument.getElementById('click-to-show');
if (btn) NS.Harmony.releaseUnlockLock(btn, 'epub');
}
} catch (_) {}
try { iframe.remove(); } catch (_) {}
};
}
function createIframeInspector(iframe, cfg, finishResolve, finishReject, handlePopup) {
const D = NS.SiteDom;
const { chapterUrl, chapterNumber, expectedXu, signal, state } = cfg;
const scheduleExtract = () => {
if (state.settled || state.unlockingScheduled) return;
state.unlockingScheduled = true;
state.layoutTimer = setTimeout(() => {
state.layoutTimer = null;
if (state.settled) return;
if (signal && signal.aborted) { finishReject(D.createAbortError()); return; }
try {
const liveDoc = iframe.contentDocument;
if (!liveDoc) { state.unlockingScheduled = false; return; }
const parsed = NS.TextCleaner.extractChapterFromDoc(liveDoc, { liveWindow: iframe.contentWindow, chapterNumber });
if (parsed && !parsed.isLocked && parsed.hasContent) {
state.unlockCompleted = true;
if (state.clickedOnce && NS.Harmony) NS.Harmony.notifyChapterUnlocked(chapterUrl, 'epub');
finishResolve({ status: 'unlocked', title: parsed.title, paragraphs: parsed.paragraphs, actualXuCost: state.clickedXuCost });
} else {
state.unlockingScheduled = false;
}
} catch (err) {
state.unlockingScheduled = false;
if (D.isAbortError(err)) finishReject(err);
}
}, 200);
};
return () => {
if (state.settled) return;
let win; let doc;
try { win = iframe.contentWindow; doc = iframe.contentDocument; } catch (_) { return; }
if (!win || !doc) return;
hookWindowDialogs(win, handlePopup);
checkDomToasts(doc, handlePopup, () => state.settled);
if (state.settled) return;
const loginEl = doc.querySelector('#signin-form, #accounthold form');
if (loginEl && isElementVisible(win, loginEl)) {
finishResolve({ status: 'not_logged_in', message: 'Vui lòng đăng nhập để mở khóa chương VIP.' });
return;
}
const checkoutEl = doc.querySelector('#checkoutBox, .checkout');
if (checkoutEl && isElementVisible(win, checkoutEl)) {
finishResolve({ status: 'insufficient_coins', message: 'Không đủ xu để mở khóa chương VIP.', requiredXu: expectedXu });
return;
}
if (!doc.getElementById('click-to-show')) {
try {
const parsed = NS.TextCleaner.extractChapterFromDoc(doc, { liveWindow: win, chapterNumber });
if (parsed && !parsed.isLocked && parsed.hasContent) scheduleExtract();
} catch (_) {}
}
};
}
function runIframeUnlockSession(iframe, cfg, finishResolve, finishReject) {
const D = NS.SiteDom;
const { chapterUrl, expectedXu, freeOnly, maxAllowedXu, signal, timeoutMs, state } = cfg;
const handlePopup = (rawArg) => {
if (state.settled) return;
const msg = extractMessageText(rawArg);
if (!msg) return;
if (INSUFFICIENT_COINS_RE.test(msg)) {
finishResolve({ status: 'insufficient_coins', message: msg, requiredXu: expectedXu });
} else if (LOGIN_REQUIRED_RE.test(msg)) {
finishResolve({ status: 'not_logged_in', message: msg });
}
};
const inspectState = createIframeInspector(iframe, cfg, finishResolve, finishReject, handlePopup);
const scheduleBalanceVerify = () => {
if (state.postClickCheckTimer !== null) clearTimeout(state.postClickCheckTimer);
state.postClickCheckTimer = setTimeout(async () => {
state.postClickCheckTimer = null;
if (state.settled) return;
try {
const bal = await NS.SiteApi.fetchUserBalance(signal);
if (state.settled) return;
if (!bal.loggedIn) {
finishResolve({ status: 'not_logged_in', message: 'Phiên đăng nhập đã hết hạn hoặc chưa đăng nhập.' });
return;
}
const verifyXu = state.clickedXuCost > 0 ? state.clickedXuCost : (Number(expectedXu) || 0);
if (!bal.hasPlan && verifyXu > 0 && bal.totalXu < verifyXu) {
finishResolve({ status: 'insufficient_coins', message: 'Không đủ xu để mở khóa chương VIP.', requiredXu: verifyXu });
}
} catch (err) {
if (D.isAbortError(err)) finishReject(err);
}
}, 2500);
};
state.overallTimer = setTimeout(() => {
finishResolve({ status: 'error', message: 'Hết thời gian chờ mở khóa chương VIP (' + Math.round(timeoutMs / 1000) + 's).' });
}, timeoutMs);
iframe.addEventListener('load', () => {
if (state.settled) return;
let win; let doc;
try { win = iframe.contentWindow; doc = iframe.contentDocument; } catch (_) {
finishResolve({ status: 'not_logged_in', message: 'Trang chuyển hướng ngoài phạm vi webnovel.vn (có thể cần đăng nhập).' });
return;
}
if (!doc) return;
hookWindowDialogs(win, handlePopup);
if (state.observer) { try { state.observer.disconnect(); } catch (_) {} }
if (doc.body && typeof MutationObserver === 'function') {
state.observer = new MutationObserver(inspectState);
state.observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] });
}
inspectState();
if (state.settled || state.unlockingScheduled) return;
if (state.autoClickTimer !== null) clearTimeout(state.autoClickTimer);
state.autoClickTimer = setTimeout(() => {
state.autoClickTimer = null;
if (state.settled || state.unlockingScheduled) return;
inspectState();
if (state.settled || state.unlockingScheduled || state.clickedOnce) return;
try {
const btn = iframe.contentDocument && iframe.contentDocument.getElementById('click-to-show');
if (!btn) return;
const ev = evaluateClickButton(btn, { freeOnly, maxAllowedXu }, expectedXu);
if (ev.abortResult) { finishResolve(ev.abortResult); return; }
if (NS.Harmony && !NS.Harmony.claimUnlockLock(btn, 'epub')) { state.clickedOnce = true; return; }
state.clickedXuCost = ev.xuCost;
state.clickedOnce = true;
btn.click();
scheduleBalanceVerify();
} catch (_) {}
}, 350);
});
state.pollInterval = setInterval(() => { if (!state.settled) inspectState(); }, 300);
if (NS.Harmony) NS.Harmony.markUnlockIframe(iframe, 'epub');
iframe.src = chapterUrl;
(document.body || document.documentElement).appendChild(iframe);
}
async function unlockVipChapterViaIframe(chapterUrl, expectedXu, signal, opts) {
const D = NS.SiteDom;
if (signal && signal.aborted) throw D.createAbortError();
opts = opts || {};
const freeOnly = Boolean(opts.freeOnly);
const maxAllowedXu = (opts.maxAllowedXu != null && Number.isFinite(Number(opts.maxAllowedXu))) ? Number(opts.maxAllowedXu) : null;
const chapterNumber = opts.chapterNumber !== undefined ? opts.chapterNumber : D.parseChapterNumberFromUrl(chapterUrl);
const passive = await tryPassiveChapterFetch(chapterUrl, chapterNumber, signal);
if (passive) return passive;
if (signal && signal.aborted) throw D.createAbortError();
const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 20000;
const iframe = document.createElement('iframe');
iframe.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:1024px;height:800px;opacity:0;pointer-events:none;';
iframe.setAttribute('aria-hidden', 'true');
const state = {
settled: false, unlockCompleted: false, observer: null, overallTimer: null,
autoClickTimer: null, layoutTimer: null, postClickCheckTimer: null,
pollInterval: null, clickedOnce: false, clickedXuCost: 0, unlockingScheduled: false
};
const cleanup = createIframeCleaner(iframe, state);
try {
return await new Promise((resolve, reject) => {
const onAbort = () => finishReject(D.createAbortError());
const finishResolve = (res) => { if (state.settled) return; state.settled = true; if (signal) signal.removeEventListener('abort', onAbort); cleanup(); resolve(res); };
const finishReject = (err) => { if (state.settled) return; state.settled = true; if (signal) signal.removeEventListener('abort', onAbort); cleanup(); reject(err); };
if (signal) {
if (signal.aborted) { finishReject(D.createAbortError()); return; }
signal.addEventListener('abort', onAbort, { once: true });
}
runIframeUnlockSession(iframe, { chapterUrl, chapterNumber, expectedXu, freeOnly, maxAllowedXu, signal, timeoutMs, state }, finishResolve, finishReject);
});
} finally {
cleanup();
}
}
NS.SiteUnlock = { unlockVipChapterViaIframe };
})();
(function () {
const NS = WNEpub;
const { RETRY_BACKOFF_MS, createAbortError, isAbortError, abortableSleep, getBaseOrigin, parseChapterNumberFromUrl } = NS.SiteDom;
function createRateGate(opts) {
const minSpacingMs = Math.max(20, Number(opts && opts.minSpacingMs) || 60);
const maxSpacingMs = Math.max(minSpacingMs, Number(opts && opts.maxSpacingMs) || 400);
let spacingMs = Math.min(maxSpacingMs, Math.max(minSpacingMs, Number(opts && opts.spacingMs) || 80));
let cooldownUntil = 0;
let successStreak = 0;
let lastRequestAt = 0;
function parseRetryAfter(retryAfterHeader) {
if (retryAfterHeader == null) return 4000;
const raw = String(retryAfterHeader).trim();
if (!raw) return 4000;
if (/^\d+$/.test(raw)) {
const ms = parseInt(raw, 10) * 1000;
return ms > 0 ? Math.min(60000, ms) : 4000;
}
const parsedDate = Date.parse(raw);
if (Number.isFinite(parsedDate)) {
const delta = parsedDate - Date.now();
return delta > 0 ? Math.min(60000, delta) : 4000;
}
return 4000;
}
async function acquire(signal) {
while (true) {
if (signal && signal.aborted) {
throw createAbortError();
}
const now = Date.now();
const nextAllowedAt = Math.max(cooldownUntil, lastRequestAt + spacingMs);
if (now >= nextAllowedAt) {
lastRequestAt = now;
return;
}
await abortableSleep(nextAllowedAt - now, signal);
if (signal && signal.aborted) {
throw createAbortError();
}
}
}
function report429(retryAfterHeader) {
const delayMs = parseRetryAfter(retryAfterHeader);
cooldownUntil = Math.max(cooldownUntil, Date.now() + delayMs);
spacingMs = Math.min(maxSpacingMs, spacingMs * 2);
successStreak = 0;
}
function reportSuccess() {
successStreak += 1;
if (successStreak >= 20) {
spacingMs = Math.max(minSpacingMs, Math.floor(spacingMs / 2));
successStreak = 0;
}
}
return {
acquire,
report429,
reportSuccess
};
}
function parseChaptersFromHtml(chapListHtml, origin) {
if (!chapListHtml || typeof chapListHtml !== 'string') return [];
const doc = new DOMParser().parseFromString('<ul>' + chapListHtml + '</ul>', 'text/html');
const items = doc.querySelectorAll('li.chapter-item');
const chapters = [];
for (let i = 0; i < items.length; i++) {
const li = items[i];
const a = li.querySelector('a.chapter-item__link');
const href = a && a.getAttribute('href');
if (!href) continue;
let url;
try {
url = new URL(href, origin).href;
} catch (_) {
continue;
}
const idxEl = li.querySelector('.chapter-item__index');
const idxText = idxEl && idxEl.textContent ? idxEl.textContent.trim() : '';
const numMatch = url.match(/\/chuong-(\d+(?:\.\d+)?)\/?$/i);
const key = numMatch ? numMatch[1] : idxText;
const number = parseFloat(key);
if (!Number.isFinite(number)) continue;
const titleEl = li.querySelector('.chapter-item__title');
const title = (titleEl && titleEl.textContent ? titleEl.textContent.trim() : '') ||
(a.getAttribute('title') ? a.getAttribute('title').trim() : '') ||
'';
const lockedHint = li.classList.contains('chapter-item--locked');
const priceEl = li.querySelector('.chapter-item__price-text');
const priceText = priceEl && priceEl.textContent ? priceEl.textContent : '';
const priceHint = parseFloat(priceText.replace(/[^\d.]/g, '')) || 0;
chapters.push({
number,
key,
title,
url,
lockedHint,
priceHint
});
}
return chapters;
}
async function fetchChaptersAjaxPage(origin, bookMeta, page, gate, signal) {
const ajaxUrl = origin + '/ajax';
const body =
'story_id=' + encodeURIComponent(bookMeta.storyId || '') +
'&page=' + encodeURIComponent(String(page)) +
'&slug=' + encodeURIComponent(bookMeta.slug || '') +
'&type=list_chapter';
let consecutive429 = 0;
for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
await gate.acquire(signal);
if (signal && signal.aborted) {
throw createAbortError();
}
let res;
try {
res = await fetch(ajaxUrl, {
method: 'POST',
credentials: 'include',
headers: {
'X-Requested-With': 'XMLHttpRequest',
'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
},
body,
signal
});
} catch (err) {
if (isAbortError(err) || (signal && signal.aborted)) {
throw createAbortError();
}
if (attempt < RETRY_BACKOFF_MS.length) {
await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
continue;
}
throw err;
}
if (signal && signal.aborted) {
throw createAbortError();
}
if (res.status === 429) {
consecutive429 += 1;
gate.report429(res.headers && res.headers.get ? res.headers.get('Retry-After') : null);
if (consecutive429 > 3) {
const err = new Error('HTTP 429 Too Many Requests');
err.fatal = true;
err.status = 429;
throw err;
}
if (attempt < RETRY_BACKOFF_MS.length) {
await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
}
continue;
}
consecutive429 = 0;
if (res.status === 401 || res.status === 403 || res.status === 404) {
const err = new Error('HTTP ' + res.status);
err.fatal = true;
err.status = res.status;
throw err;
}
if (!res.ok) {
if (attempt < RETRY_BACKOFF_MS.length) {
await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
continue;
}
throw new Error('HTTP ' + res.status);
}
gate.reportSuccess();
const data = await res.json();
if (signal && signal.aborted) {
throw createAbortError();
}
return data;
}
throw new Error('Không thể tải danh sách chương trang ' + page);
}
async function fetchAllChaptersList(bookMeta, onProgressOrOpts, maybeSignal) {
let onProgress = null;
let signal = maybeSignal || null;
if (typeof onProgressOrOpts === 'function') {
onProgress = onProgressOrOpts;
} else if (onProgressOrOpts && typeof onProgressOrOpts === 'object') {
onProgress = typeof onProgressOrOpts.onProgress === 'function' ? onProgressOrOpts.onProgress : null;
signal = onProgressOrOpts.signal || signal;
}
if (signal && signal.aborted) {
throw createAbortError();
}
const origin = getBaseOrigin(bookMeta && bookMeta.novelUrl);
const gate = createRateGate();
const firstData = await fetchChaptersAjaxPage(origin, bookMeta, 1, gate, signal);
if (signal && signal.aborted) {
throw createAbortError();
}
let pageListMax = 1;
if (firstData && typeof firstData.page_list === 'string' && firstData.page_list.trim()) {
const pageDoc = new DOMParser().parseFromString(firstData.page_list, 'text/html');
pageListMax = parseMaxPageFromDoc(pageDoc);
}
const totalPages = Math.max(1, Number(bookMeta && bookMeta.totalPages) || 1, pageListMax);
const pageResults = new Array(totalPages + 1);
pageResults[1] = parseChaptersFromHtml(firstData && firstData.chap_list, origin);
let donePages = 1;
if (typeof onProgress === 'function') {
onProgress(donePages, totalPages);
}
if (totalPages > 1) {
const remainingPages = [];
for (let p = 2; p <= totalPages; p++) {
remainingPages.push(p);
}
let cursor = 0;
const concurrency = Math.min(3, remainingPages.length);
const worker = async () => {
while (cursor < remainingPages.length) {
if (signal && signal.aborted) {
throw createAbortError();
}
const page = remainingPages[cursor++];
const data = await fetchChaptersAjaxPage(origin, bookMeta, page, gate, signal);
if (signal && signal.aborted) {
throw createAbortError();
}
pageResults[page] = parseChaptersFromHtml(data && data.chap_list, origin);
donePages += 1;
if (typeof onProgress === 'function') {
onProgress(donePages, totalPages);
}
}
};
const workers = [];
for (let w = 0; w < concurrency; w++) {
workers.push(worker());
}
await Promise.all(workers);
}
const byNumber = new Map();
for (let p = 1; p <= totalPages; p++) {
const list = pageResults[p];
if (!Array.isArray(list)) continue;
for (let i = 0; i < list.length; i++) {
const ch = list[i];
if (!byNumber.has(ch.number)) {
byNumber.set(ch.number, ch);
}
}
}
return Array.from(byNumber.values()).sort((a, b) => a.number - b.number);
}
async function fetchUserBalance(signalOrOpts) {
const signal = (signalOrOpts && typeof signalOrOpts === 'object' && 'signal' in signalOrOpts)
? signalOrOpts.signal
: signalOrOpts;
if (signal && signal.aborted) {
throw createAbortError();
}
const loggedOutResult = {
loggedIn: false,
email: '',
xu: 0,
bonusXu: 0,
totalXu: 0,
hasPlan: false,
planEndDate: null
};
let res;
try {
res = await fetch(getBaseOrigin() + '/login/info', {
method: 'POST',
credentials: 'include',
headers: {
'X-Requested-With': 'XMLHttpRequest'
},
signal
});
} catch (err) {
if (isAbortError(err) || (signal && signal.aborted)) {
throw createAbortError();
}
return loggedOutResult;
}
if (signal && signal.aborted) {
throw createAbortError();
}
if (!res || !res.ok) {
return loggedOutResult;
}
let json;
try {
json = await res.json();
} catch (_) {
return loggedOutResult;
}
if (!json || json.status == 0 || !json.data) {
return loggedOutResult;
}
const xu = parseFloat(json.data.point) || 0;
const bonusXu = parseFloat(json.data.point3) || 0;
const planEndDate = (json.plan && json.plan.end_date) || null;
const hasPlan = Boolean(json.plan && json.plan.end_date);
return {
loggedIn: true,
email: json.data.email || '',
xu,
bonusXu,
totalXu: xu + bonusXu,
hasPlan,
planEndDate
};
}
function fetchCoverViaGm(coverUrl) {
return new Promise((resolve) => {
try {
GM_xmlhttpRequest({
method: 'GET',
url: coverUrl,
responseType: 'blob',
timeout: 15000,
onload: (res) => {
if (res && res.status >= 200 && res.status < 300 && res.response && res.response.size > 0) {
resolve(res.response);
} else {
resolve(null);
}
},
onerror: () => resolve(null),
ontimeout: () => resolve(null)
});
} catch (_) {
resolve(null);
}});
}
async function fetchCoverBlob(coverUrl) {
if (!coverUrl) return null;
if (typeof GM_xmlhttpRequest === 'function') {
const gmBlob = await fetchCoverViaGm(coverUrl);
if (gmBlob) return gmBlob;
}
try {
const res = await fetch(coverUrl);
if (!res || !res.ok) return null;
const blob = await res.blob();
return blob && blob.size > 0 ? blob : null;
} catch (_) {
return null;
}
}
async function fetchChapterHtml(url, gate, signal, opts) {
const activeGate = gate || createRateGate();
const chapterNumber = (opts && opts.chapterNumber !== undefined)
? opts.chapterNumber
: parseChapterNumberFromUrl(url);
let consecutive429 = 0;
for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
await activeGate.acquire(signal);
if (signal && signal.aborted) {
throw createAbortError();
}
let res;
try {
res = await fetch(url, {
credentials: 'include',
signal
});
} catch (err) {
if (isAbortError(err) || (signal && signal.aborted)) {
throw createAbortError();
}
if (attempt < RETRY_BACKOFF_MS.length) {
await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
continue;
}
throw err;
}
if (signal && signal.aborted) {
throw createAbortError();
}
if (res.status === 429) {
consecutive429 += 1;
activeGate.report429(res.headers && res.headers.get ? res.headers.get('Retry-After') : null);
if (consecutive429 > 3) {
const err = new Error('HTTP 429 Too Many Requests');
err.fatal = true;
err.status = 429;
throw err;
}
if (attempt < RETRY_BACKOFF_MS.length) {
await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
}
continue;
}
consecutive429 = 0;
if (res.status === 401 || res.status === 403 || res.status === 404) {
const err = new Error('HTTP ' + res.status);
err.fatal = true;
err.status = res.status;
throw err;
}
if (!res.ok) {
if (attempt < RETRY_BACKOFF_MS.length) {
await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
continue;
}
throw new Error('HTTP ' + res.status);
}
activeGate.reportSuccess();
const html = await res.text();
if (signal && signal.aborted) {
throw createAbortError();
}
const doc = new DOMParser().parseFromString(html, 'text/html');
return NS.TextCleaner.extractChapterFromDoc(doc, { chapterNumber });
}
throw new Error('Không thể tải chương: ' + url);
}
NS.SiteApi = {
getPageContext: NS.SiteDom.getPageContext,
fetchBookMeta: NS.SiteDom.fetchBookMeta,
fetchAllChaptersList,
fetchUserBalance,
fetchCoverBlob,
createRateGate,
fetchChapterHtml,
unlockVipChapterViaIframe: (url, xu, sig, opts) => NS.SiteUnlock.unlockVipChapterViaIframe(url, xu, sig, opts)
};
})();
(function () {
const NS = WNEpub;
async function scanRange(ctx, callbacksOrOpts, maybeSignal) {
const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('scanRange', 'epub') : () => {};
try {
const { onProgress, signal } = ctx.resolveScanArgs(callbacksOrOpts, maybeSignal);
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
ctx.resultsMap.clear();
ctx.freeClickChapters = [];
ctx.lockedChapters = [];
ctx.failedChapters = [];
ctx.stoppedAtIndex = 0;
ctx.resumeIndex = 0;
ctx.totalRequiredXu = 0;
ctx.unknownPriceCount = 0;
const total = ctx.targetChapters.length;
let cachedCount = 0;
let unlockedCount = 0;
let freeClickCount = 0;
let lockedCount = 0;
let failedCount = 0;
let done = 0;
const cachedMap = await NS.CacheStore.getChaptersMap(ctx.bookMeta.slug);
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
const uncached = [];
let lastCachedChapter = null;
for (let i = 0; i < ctx.targetChapters.length; i++) {
const ch = ctx.targetChapters[i];
const cached = cachedMap.get(Number(ch.number));
if (cached && Array.isArray(cached.paragraphs) && cached.paragraphs.length > 0) {
ctx.resultsMap.set(Number(ch.number), cached);
cachedCount += 1;
done += 1;
lastCachedChapter = ch;
} else {
uncached.push(ch);
}
}
if (onProgress && cachedCount > 0) {
onProgress({
done,
current: done,
total,
chapter: lastCachedChapter,
cachedCount,
freeClickCount,
lockedCount,
failedCount
});
}
const freeClickByNum = new Map();
const lockedByNum = new Map();
const failedByNum = new Map();
if (uncached.length > 0) {
const gate = NS.SiteApi.createRateGate();
let cursor = 0;
const concurrency = Math.min(3, uncached.length);
const worker = async () => {
while (cursor < uncached.length) {
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
const ch = uncached[cursor++];
try {
const parsed = await NS.SiteApi.fetchChapterHtml(ch.url, gate, signal, {
chapterNumber: ch.number
});
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
if (parsed && !parsed.isLocked && parsed.hasContent) {
const record = {
slug: ctx.bookMeta.slug,
number: Number(ch.number),
key: ch.key,
title: parsed.title || ch.title,
paragraphs: parsed.paragraphs,
url: ch.url
};
await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
ctx.resultsMap.set(Number(ch.number), record);
unlockedCount += 1;
} else if (parsed && parsed.isLocked) {
const classified = ctx.classifyLockedChapter(ch, parsed);
if (classified.isFreeClick) {
freeClickByNum.set(Number(ch.number), classified.item);
freeClickCount += 1;
} else {
lockedByNum.set(Number(ch.number), classified.item);
lockedCount += 1;
}
} else {
failedByNum.set(Number(ch.number), {
chapter: ch,
error: 'Không tìm thấy nội dung chương.'
});
failedCount += 1;
}
} catch (err) {
if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
throw NS.SiteDom.createAbortError();
}
failedByNum.set(Number(ch.number), {
chapter: ch,
error: err && err.message ? err.message : String(err)
});
failedCount += 1;
}
done += 1;
if (onProgress) {
onProgress({
done,
current: done,
total,
chapter: ch,
cachedCount,
freeClickCount,
lockedCount,
failedCount
});
}
}
};
const workers = [];
for (let w = 0; w < concurrency; w++) {
workers.push(worker());
}
await Promise.all(workers);
}
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
for (let i = 0; i < ctx.targetChapters.length; i++) {
const num = Number(ctx.targetChapters[i].number);
if (freeClickByNum.has(num)) {
ctx.freeClickChapters.push(freeClickByNum.get(num));
}
if (lockedByNum.has(num)) {
ctx.lockedChapters.push(lockedByNum.get(num));
}
if (failedByNum.has(num)) {
ctx.failedChapters.push(failedByNum.get(num));
}
}
ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
ctx.recomputeLockedTotals();
return {
targetChapters: ctx.targetChapters.slice(),
totalCount: total,
cachedCount,
unlockedCount,
openCount: ctx.resultsMap.size,
freeClickChapters: ctx.freeClickChapters.slice(),
freeClickCount: ctx.freeClickChapters.length,
lockedChapters: ctx.lockedChapters.slice(), totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount, balance: ctx.balance,
failedChapters: ctx.failedChapters.slice()
};
} finally {
releaseBusy();
}
}
async function runFreeClickLoad(ctx, callbacksOrOpts, maybeSignal) {
const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('runFreeClickLoad', 'epub') : () => {};
try {
const { onProgress, signal } = ctx.resolveScanArgs(callbacksOrOpts, maybeSignal);
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
const queue = ctx.freeClickChapters.slice();
const total = queue.length;
let loadedCount = 0;
const demotedToPaid = [];
for (let i = 0; i < queue.length; i++) {
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
const item = queue[i];
const num = Number(item.chapter.number);
let res;
try {
res = await NS.SiteApi.unlockVipChapterViaIframe(
item.chapter.url,
0,
signal,
{ chapterNumber: item.chapter.number, freeOnly: true }
);
} catch (err) {
if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
throw NS.SiteDom.createAbortError();
}
ctx.removeFreeClickByNum(num);
ctx.recordFailedChapter({
chapter: item.chapter,
error: err && err.message ? err.message : String(err)
});
if (i + 1 < queue.length) {
await NS.SiteDom.abortableSleep(300, signal);
}
continue;
}
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
if (res && res.status === 'unlocked') {
const record = {
slug: ctx.bookMeta.slug,
number: num,
key: item.chapter.key,
title: res.title || item.chapter.title,
paragraphs: res.paragraphs,
url: item.chapter.url
};
await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
ctx.resultsMap.set(num, record);
ctx.removeFreeClickByNum(num);
loadedCount += 1;
if (onProgress) {
onProgress({
index: i,
current: i + 1,
total,
chapter: item.chapter
});
}
} else if (res && res.status === 'paid_required') {
ctx.removeFreeClickByNum(num);
const lockedItem = {
chapter: item.chapter,
xuCost: Number(res.xuCost) || 0,
priceKnown: Boolean(res.priceKnown),
requiresLogin: Boolean(res.requiresLogin)
};
ctx.insertLockedChapter(lockedItem);
ctx.recomputeLockedTotals();
demotedToPaid.push(lockedItem);
} else {
ctx.removeFreeClickByNum(num);
const errMsg = (res && res.message) ||
(res && res.status === 'not_logged_in'
? 'Cần đăng nhập webnovel.vn để mở chương này.'
: 'Không thể tải chương 0 Xu.');
ctx.recordFailedChapter({
chapter: item.chapter,
error: errMsg
});
}
if (i + 1 < queue.length) {
await NS.SiteDom.abortableSleep(300, signal);
}
}
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
return {
status: demotedToPaid.length > 0 ? 'paid_required' : 'completed',
loadedCount,
demotedToPaid,
lockedChapters: ctx.lockedChapters.slice(),
freeClickChapters: ctx.freeClickChapters.slice(),
freeClickCount: ctx.freeClickChapters.length, totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount,
failedChapters: ctx.failedChapters.slice(),
openCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length, balance: ctx.balance};
} finally {
releaseBusy();
}
}
NS.DownloaderScan = { scanRange, runFreeClickLoad };
})();
(function () {
const NS = WNEpub;
async function runVipUnlock(ctx, callbacksOrOpts, maybeSignal) {
const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('runVipUnlock', 'epub') : () => {};
try {
let onProgress = null;
let signal = maybeSignal || ctx.defaultSignal || null;
let startOverride = null;
if (callbacksOrOpts && typeof callbacksOrOpts === 'object') {
if (typeof callbacksOrOpts.onProgress === 'function') {
onProgress = callbacksOrOpts.onProgress;
}
if (callbacksOrOpts.signal) {
signal = callbacksOrOpts.signal;
}
if (typeof callbacksOrOpts.startIndex === 'number' && callbacksOrOpts.startIndex >= 0) {
startOverride = callbacksOrOpts.startIndex;
}
}
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
if (ctx.freeClickChapters.length > 0) {
const freeRes = await runFreeClickLoad({ onProgress, signal });
if (freeRes && freeRes.demotedToPaid && freeRes.demotedToPaid.length > 0) {
ctx.recomputeLockedTotals();
ctx.stoppedAtIndex = ctx.resumeIndex;
const firstDemoted = freeRes.demotedToPaid[0];
return {
status: 'price_mismatch',
stoppedAtIndex: ctx.resumeIndex,
chapter: firstDemoted.chapter,
xuCost: firstDemoted.xuCost,
expectedXu: 0,
message: 'Một chương 0 Xu thực tế yêu cầu ' + (firstDemoted.xuCost || '?') + ' Xu nên đã dừng để xác nhận lại.',
downloadedCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length
};
}
}
if (startOverride !== null) {
ctx.resumeIndex = Math.min(ctx.lockedChapters.length, Math.max(ctx.resumeIndex, startOverride));
ctx.stoppedAtIndex = ctx.resumeIndex;
}
if (!ctx.balance) {
ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
}
for (let i = ctx.resumeIndex; i < ctx.lockedChapters.length; i++) {
if (signal && signal.aborted) {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
throw NS.SiteDom.createAbortError();
}
const item = ctx.lockedChapters[i];
if (
ctx.balance &&
!ctx.balance.hasPlan &&
ctx.balance.loggedIn &&
item.xuCost > 0 &&
ctx.balance.totalXu < item.xuCost
) {
ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
if (signal && signal.aborted) {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
throw NS.SiteDom.createAbortError();
}
if (!ctx.balance.loggedIn) {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
return {
status: 'not_logged_in',
stoppedAtIndex: i,
chapter: item.chapter,
message: 'Phiên đăng nhập đã hết hạn.',
failedChapters: [{ chapter: item.chapter, error: 'Phiên đăng nhập đã hết hạn.' }]
};
}
if (!ctx.balance.hasPlan && ctx.balance.totalXu < item.xuCost) {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
return {
status: 'insufficient_coins',
stoppedAtIndex: i,
chapter: item.chapter,
xuCost: item.xuCost, balance: ctx.balance,
downloadedCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length
};
}
}
let res;
try {
res = await NS.SiteApi.unlockVipChapterViaIframe(
item.chapter.url,
item.xuCost,
signal,
{
chapterNumber: item.chapter.number,
maxAllowedXu: item.priceKnown && item.xuCost > 0 ? item.xuCost : null
}
);
} catch (err) {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
throw NS.SiteDom.createAbortError();
}
const msg = err && err.message ? err.message : String(err);
return {
status: 'error',
stoppedAtIndex: i,
chapter: item.chapter,
message: msg,
failedChapters: [{ chapter: item.chapter, error: msg }]
};
}
if (signal && signal.aborted) {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
throw NS.SiteDom.createAbortError();
}
if (res && res.status === 'unlocked') {
const record = {
slug: ctx.bookMeta.slug,
number: Number(item.chapter.number),
key: item.chapter.key,
title: res.title || item.chapter.title,
paragraphs: res.paragraphs,
url: item.chapter.url
};
await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
ctx.resultsMap.set(Number(item.chapter.number), record);
const spentXu = (res.actualXuCost != null && Number.isFinite(Number(res.actualXuCost)))
? Number(res.actualXuCost)
: item.xuCost;
ctx.decrementLocalBalance(spentXu);
ctx.resumeIndex = i + 1;
ctx.stoppedAtIndex = i + 1;
ctx.recomputeLockedTotals();
if (onProgress) {
onProgress({
index: i + 1,
current: i + 1,
total: ctx.lockedChapters.length,
chapter: item.chapter, balance: ctx.balance,
remainingXu: ctx.balance ? ctx.balance.totalXu : undefined
});
}
if (i + 1 < ctx.lockedChapters.length) {
await NS.SiteDom.abortableSleep(450, signal);
}
continue;
}
if (res && res.status === 'price_mismatch') {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
return {
status: 'price_mismatch',
stoppedAtIndex: i,
chapter: item.chapter,
xuCost: res.xuCost,
expectedXu: res.expectedXu,
message: res.message,
downloadedCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length
};
}
if (res && res.status === 'insufficient_coins') {
try {
ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
} catch (err) {
if (NS.SiteDom.isAbortError(err)) {
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
throw err;
}
}
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
return {
status: 'insufficient_coins',
stoppedAtIndex: i,
chapter: item.chapter,
xuCost: item.xuCost, balance: ctx.balance,
downloadedCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length
};
}
if (res && res.status === 'not_logged_in') {
const msg = res.message || 'Vui lòng đăng nhập để mở khóa chương VIP.';
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
return {
status: 'not_logged_in',
stoppedAtIndex: i,
chapter: item.chapter,
message: msg,
failedChapters: [{ chapter: item.chapter, error: msg }]
};
}
const errMsg = (res && res.message) || 'Không thể mở khóa chương VIP.';
ctx.stoppedAtIndex = i;
ctx.resumeIndex = i;
return {
status: 'error',
stoppedAtIndex: i,
chapter: item.chapter,
message: errMsg,
failedChapters: [{ chapter: item.chapter, error: errMsg }]
};
}
ctx.recomputeLockedTotals();
return {
status: 'completed',
downloadedCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length,
failedChapters: []
};
} finally {
releaseBusy();
}
}
async function retryFailed(ctx, callbacksOrOpts, maybeSignal) {
const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('retryFailed', 'epub') : () => {};
try {
let onProgress = null;
let signal = maybeSignal || ctx.defaultSignal || null;
let overrideFailed = null;
if (callbacksOrOpts && typeof callbacksOrOpts === 'object') {
if (typeof callbacksOrOpts.onProgress === 'function') {
onProgress = callbacksOrOpts.onProgress;
}
if (callbacksOrOpts.signal) {
signal = callbacksOrOpts.signal;
}
if (Array.isArray(callbacksOrOpts.failedChapters) && callbacksOrOpts.failedChapters.length > 0) {
overrideFailed = callbacksOrOpts.failedChapters;
}
}
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
const toRetry = (overrideFailed || ctx.failedChapters).slice();
if (toRetry.length === 0) {
return {
failedChapters: [],
freeClickChapters: ctx.freeClickChapters.slice(),
freeClickCount: ctx.freeClickChapters.length,
lockedChapters: ctx.lockedChapters.slice(), totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount,
openCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length,
unlockedCount: ctx.resultsMap.size, balance: ctx.balance, resultsMap: ctx.resultsMap};
}
const gate = NS.SiteApi.createRateGate();
const newFailedByNum = new Map();
const newlyFreeClickByNum = new Map();
const newlyLockedByNum = new Map();
let cursor = 0;
let done = 0;
const concurrency = Math.min(3, toRetry.length);
const worker = async () => {
while (cursor < toRetry.length) {
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
const entry = toRetry[cursor++];
const ch = entry.chapter || entry;
const num = Number(ch.number);
try {
const parsed = await NS.SiteApi.fetchChapterHtml(ch.url, gate, signal, {
chapterNumber: ch.number
});
if (signal && signal.aborted) {
throw NS.SiteDom.createAbortError();
}
if (parsed && !parsed.isLocked && parsed.hasContent) {
const record = {
slug: ctx.bookMeta.slug,
number: num,
key: ch.key,
title: parsed.title || ch.title,
paragraphs: parsed.paragraphs,
url: ch.url
};
await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
ctx.resultsMap.set(num, record);
} else if (parsed && parsed.isLocked) {
const classified = ctx.classifyLockedChapter(ch, parsed);
if (classified.isFreeClick) {
newlyFreeClickByNum.set(num, classified.item);
} else {
newlyLockedByNum.set(num, classified.item);
}
} else {
newFailedByNum.set(num, {
chapter: ch,
error: 'Không tìm thấy nội dung chương.'
});
}
} catch (err) {
if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
throw NS.SiteDom.createAbortError();
}
newFailedByNum.set(num, {
chapter: ch,
error: err && err.message ? err.message : String(err)
});
}
done += 1;
if (onProgress) {
onProgress({
done,
current: done,
total: toRetry.length,
chapter: ch
});
}
}
};
const workers = [];
for (let w = 0; w < concurrency; w++) {
workers.push(worker());
}
await Promise.all(workers);
if (newlyFreeClickByNum.size > 0) {
const existingFreeNums = new Set(ctx.freeClickChapters.map((it) => Number(it.chapter.number)));
for (const [num, freeItem] of newlyFreeClickByNum.entries()) {
if (!existingFreeNums.has(num)) {
ctx.freeClickChapters.push(freeItem);
existingFreeNums.add(num);
}
}
ctx.freeClickChapters.sort((a, b) => Number(a.chapter.number) - Number(b.chapter.number));
}
if (newlyLockedByNum.size > 0) {
const existingLockedNums = new Set(ctx.lockedChapters.map((it) => Number(it.chapter.number)));
for (const [num, lockedItem] of newlyLockedByNum.entries()) {
if (!existingLockedNums.has(num)) {
ctx.lockedChapters.push(lockedItem);
existingLockedNums.add(num);
}
}
ctx.lockedChapters.sort((a, b) => Number(a.chapter.number) - Number(b.chapter.number));
ctx.recomputeLockedTotals();
}
const nextFailed = [];
for (let i = 0; i < ctx.targetChapters.length; i++) {
const num = Number(ctx.targetChapters[i].number);
if (newFailedByNum.has(num)) {
nextFailed.push(newFailedByNum.get(num));
}
}
for (const [num, entry] of newFailedByNum.entries()) {
if (!ctx.targetOrderIndex.has(num)) {
nextFailed.push(entry);
}
}
ctx.failedChapters = nextFailed;
return {
failedChapters: ctx.failedChapters.slice(),
freeClickChapters: ctx.freeClickChapters.slice(),
freeClickCount: ctx.freeClickChapters.length,
lockedChapters: ctx.lockedChapters.slice(), totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount,
openCount: ctx.resultsMap.size,
totalCount: ctx.targetChapters.length,
unlockedCount: ctx.resultsMap.size, balance: ctx.balance, resultsMap: ctx.resultsMap};
} finally {
releaseBusy();
}
}
NS.DownloaderUnlock = { runVipUnlock, retryFailed };
})();
(function () {
const NS = WNEpub;
function filterAndSortTargetChapters(allChapters, range) {
const list = Array.isArray(allChapters) ? allChapters.slice() : [];
const hasFrom = range && range.from !== undefined && range.from !== null && range.from !== '';
const hasTo = range && range.to !== undefined && range.to !== null && range.to !== '';
const fromNum = hasFrom ? Number(range.from) : -Infinity;
const toNum = hasTo ? Number(range.to) : Infinity;
const filtered = list.filter((ch) => {
if (!ch) return false;
const num = Number(ch.number);
if (!Number.isFinite(num)) return false;
if (hasFrom && num < fromNum) return false;
if (hasTo && num > toNum) return false;
return true;
});
filtered.sort((a, b) => Number(a.number) - Number(b.number));
return filtered;
}
function createSessionHelpers(ctx) {
ctx.recomputeLockedTotals = function () {
let reqXu = 0;
let unknown = 0;
for (let i = ctx.resumeIndex; i < ctx.lockedChapters.length; i++) {
const item = ctx.lockedChapters[i];
if (!item) continue;
if (item.priceKnown) reqXu += Number(item.xuCost) || 0;
else unknown += 1;
}
ctx.totalRequiredXu = reqXu;
ctx.unknownPriceCount = unknown;
};
ctx.classifyLockedChapter = function (ch, parsed) {
if (parsed && parsed.isFreeClick === true) {
return { isFreeClick: true, item: { chapter: ch, xuCost: 0, priceKnown: true, isFreeClick: true } };
}
const priceKnown = Boolean((parsed && parsed.priceKnown) || Number(ch.priceHint) > 0);
const xuCost = (parsed && parsed.priceKnown) ? (Number(parsed.xuCost) || 0) : (Number(ch.priceHint) || 0);
return { isFreeClick: false, item: { chapter: ch, xuCost, priceKnown, requiresLogin: Boolean(parsed && parsed.requiresLogin) } };
};
ctx.removeFreeClickByNum = function (num) {
const idx = ctx.freeClickChapters.findIndex((it) => Number(it.chapter.number) === num);
if (idx !== -1) ctx.freeClickChapters.splice(idx, 1);
};
ctx.insertLockedChapter = function (lockedItem) {
const num = Number(lockedItem.chapter.number);
const existingIdx = ctx.lockedChapters.findIndex((it) => Number(it.chapter.number) === num);
if (existingIdx !== -1) {
if (existingIdx >= ctx.resumeIndex) ctx.lockedChapters[existingIdx] = lockedItem;
return existingIdx;
}
const orderIdx = ctx.targetOrderIndex.has(num) ? ctx.targetOrderIndex.get(num) : num;
let insertAt = ctx.lockedChapters.length;
for (let i = 0; i < ctx.lockedChapters.length; i++) {
const eNum = Number(ctx.lockedChapters[i].chapter.number);
const eOrder = ctx.targetOrderIndex.has(eNum) ? ctx.targetOrderIndex.get(eNum) : eNum;
if (eOrder > orderIdx) { insertAt = i; break; }
}
ctx.lockedChapters.splice(insertAt, 0, lockedItem);
if (insertAt < ctx.resumeIndex) { ctx.resumeIndex = insertAt; ctx.stoppedAtIndex = insertAt; }
return insertAt;
};
ctx.recordFailedChapter = function (entry) {
const num = Number(entry.chapter.number);
const existingIdx = ctx.failedChapters.findIndex((it) => Number(it.chapter.number) === num);
if (existingIdx !== -1) { ctx.failedChapters[existingIdx] = entry; return; }
ctx.failedChapters.push(entry);
ctx.failedChapters.sort((a, b) => {
const na = Number(a.chapter.number);
const nb = Number(b.chapter.number);
const oa = ctx.targetOrderIndex.has(na) ? ctx.targetOrderIndex.get(na) : na;
const ob = ctx.targetOrderIndex.has(nb) ? ctx.targetOrderIndex.get(nb) : nb;
return oa - ob;
});
};
ctx.decrementLocalBalance = function (xuCost) {
if (!ctx.balance || ctx.balance.hasPlan) return;
let cost = Number(xuCost) || 0;
if (cost <= 0) return;
const bonus = Math.max(0, Number(ctx.balance.bonusXu) || 0);
const main = Math.max(0, Number(ctx.balance.xu) || 0);
const usedBonus = Math.min(bonus, cost);
const rem = cost - usedBonus;
ctx.balance = { ...ctx.balance, bonusXu: bonus - usedBonus, xu: Math.max(0, main - rem), totalXu: (bonus - usedBonus) + Math.max(0, main - rem) };
};
ctx.resolveScanArgs = function (callbacksOrOpts, maybeSignal) {
let onProgress = null;
let signal = maybeSignal || ctx.defaultSignal || null;
if (callbacksOrOpts && typeof callbacksOrOpts === 'object') {
if (typeof callbacksOrOpts.onProgress === 'function') onProgress = callbacksOrOpts.onProgress;
if (callbacksOrOpts.signal) signal = callbacksOrOpts.signal;
}
return { onProgress, signal };
};
ctx.getState = function () {
return {
targetChapters: ctx.targetChapters.slice(),
resultsMap: ctx.resultsMap,
freeClickChapters: ctx.freeClickChapters.slice(),
freeClickCount: ctx.freeClickChapters.length,
lockedChapters: ctx.lockedChapters.slice(),
failedChapters: ctx.failedChapters.slice(),
balance: ctx.balance,
stoppedAtIndex: ctx.stoppedAtIndex,
totalRequiredXu: ctx.totalRequiredXu,
unknownPriceCount: ctx.unknownPriceCount
};
};
}
async function buildAndDownloadEpub(ctx, options, callbacksOrFn) {
const opts = options || {};
const includeMissingPlaceholders =
opts.includeMissingPlaceholders === undefined ? true : Boolean(opts.includeMissingPlaceholders);
const stoppedAtChapter = opts.stoppedAtChapter !== undefined ? opts.stoppedAtChapter : null;
let onStage = null;
let onProgress = null;
let progressExpectsObject = false;
if (typeof callbacksOrFn === 'function') {
onProgress = callbacksOrFn;
progressExpectsObject = callbacksOrFn.length <= 1;
} else if (callbacksOrFn && typeof callbacksOrFn === 'object') {
onStage = typeof callbacksOrFn.onStage === 'function' ? callbacksOrFn.onStage : null;
onProgress = typeof callbacksOrFn.onProgress === 'function' ? callbacksOrFn.onProgress : null;
}
if (onStage) onStage('Đang chuẩn bị nội dung các chương...');
let candidates = ctx.targetChapters.slice();
if (stoppedAtChapter !== null && stoppedAtChapter !== undefined) {
const stopNum = typeof stoppedAtChapter === 'object'
? Number(stoppedAtChapter.number)
: Number(stoppedAtChapter);
if (Number.isFinite(stopNum)) {
const beforeStop = ctx.targetChapters.filter((ch) => Number(ch.number) < stopNum);
if (beforeStop.length > 0) {
candidates = beforeStop;
} else if (ctx.resultsMap.size > 0) {
candidates = ctx.targetChapters.filter((ch) => ctx.resultsMap.has(Number(ch.number)));
} else {
candidates = [];
}
}
}
const epubChapters = [];
const missingLabels = [];
for (let i = 0; i < candidates.length; i++) {
const ch = candidates[i];
const num = Number(ch.number);
const rec = ctx.resultsMap.get(num);
if (rec && Array.isArray(rec.paragraphs) && rec.paragraphs.length > 0) {
epubChapters.push({
number: num,
key: ch.key,
title: rec.title || ch.title,
paragraphs: rec.paragraphs,
missing: false
});
} else {
const label = String(ch.key || ch.number);
missingLabels.push(label);
if (includeMissingPlaceholders) {
epubChapters.push({
number: num,
key: ch.key,
title: ch.title || ('Chương ' + label),
paragraphs: [],
missing: true
});
}
}
}
if (epubChapters.length === 0) {
throw new Error('Không có chương nào đã tải để đóng gói EPUB.');
}
const firstKey = epubChapters[0].key != null ? epubChapters[0].key : epubChapters[0].number;
const lastChap = epubChapters[epubChapters.length - 1];
const lastKey = lastChap.key != null ? lastChap.key : lastChap.number;
let rangeNote = 'Chương ' + firstKey + ' – ' + lastKey;
if (missingLabels.length > 0) {
rangeNote += ' (thiếu ' + missingLabels.length + ' chương)';
}
if (onStage) onStage('Đang tải ảnh bìa...');
let cover = null;
if (ctx.bookMeta && ctx.bookMeta.coverUrl) {
try {
const coverBlob = await NS.SiteApi.fetchCoverBlob(ctx.bookMeta.coverUrl);
if (coverBlob) {
cover = await NS.EpubBuilder.convertCoverToJpeg(coverBlob);
}
} catch (_) {
cover = null;
}
}
if (onStage) onStage('Đang đóng gói EPUB...');
const metaForEpub = {
...bookMeta,
cover,
rangeNote,
missingLabels
};
const wrappedProgress = onProgress
? (done, total) => {
if (progressExpectsObject) {
onProgress({
current: done,
total,
phase: 'build',
message: 'Đang đóng gói EPUB (' + done + '/' + total + ')...'
});
} else {
onProgress(done, total);
}
}
: undefined;
const blob = await NS.EpubBuilder.buildEpub(metaForEpub, epubChapters, wrappedProgress);
const safeTitle = NS.TextCleaner.sanitizeFileName(
(ctx.bookMeta && (ctx.bookMeta.title || ctx.bookMeta.slug)) || 'webnovel'
);
const filename = safeTitle + ' (Chuong ' + firstKey + '-' + lastKey + ').epub';
if (onStage) onStage('Đang tải xuống file EPUB...');
if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
const objectUrl = URL.createObjectURL(blob);
const a = document.createElement('a');
a.href = objectUrl;
a.download = filename;
a.style.display = 'none';
(document.body || document.documentElement).appendChild(a);
a.click();
a.remove();
setTimeout(() => {
try {
URL.revokeObjectURL(objectUrl);
} catch (_) {}
}, 60000);
}
return {
filename,
chapterCount: epubChapters.length,
missingCount: missingLabels.length
};
}
function createSession(bookMetaOrOpts, allChaptersArg, rangeArg) {
let bookMeta = bookMetaOrOpts;
let allChapters = allChaptersArg;
let range = rangeArg;
let defaultSignal = null;
if (bookMetaOrOpts && typeof bookMetaOrOpts === 'object' && bookMetaOrOpts.bookMeta && Array.isArray(bookMetaOrOpts.chapters)) {
bookMeta = bookMetaOrOpts.bookMeta;
allChapters = bookMetaOrOpts.chapters;
range = bookMetaOrOpts.range || null;
defaultSignal = bookMetaOrOpts.signal || null;
}
const targetChapters = filterAndSortTargetChapters(allChapters, range);
const targetOrderIndex = new Map();
for (let i = 0; i < targetChapters.length; i++) targetOrderIndex.set(Number(targetChapters[i].number), i);
const ctx = {
bookMeta,
targetChapters,
targetOrderIndex,
defaultSignal,
resultsMap: new Map(),
freeClickChapters: [],
lockedChapters: [],
failedChapters: [],
balance: null,
stoppedAtIndex: 0,
resumeIndex: 0,
totalRequiredXu: 0,
unknownPriceCount: 0
};
createSessionHelpers(ctx);
return {
scanRange: (a, b) => NS.DownloaderScan.scanRange(ctx, a, b),
runFreeClickLoad: (a, b) => NS.DownloaderScan.runFreeClickLoad(ctx, a, b),
runVipUnlock: (a, b) => NS.DownloaderUnlock.runVipUnlock(ctx, a, b),
retryFailed: (a, b) => NS.DownloaderUnlock.retryFailed(ctx, a, b),
buildAndDownloadEpub: (a, b) => buildAndDownloadEpub(ctx, a, b),
getState: () => ctx.getState()
};
}
NS.Downloader = { createSession };
})();
(function () {
const NS = WNEpub;
const MODAL_HOST_ID = 'wn-epub-modal-host';
const TRIGGER_STYLE_ID = 'wn-epub-trigger-style';
const TRIGGER_BTN_CLASS = 'wn-epub-trigger-btn';
const FAB_ID = 'wn-epub-fab';
const TRIGGER_CSS = `.wn-epub-trigger-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:pointer;font-family:inherit;font-weight:600;border-radius:8px;padding:8px 14px;font-size:14px;line-height:1.25;border:1.5px solid #2563eb;background:#ffffff;color:#1d4ed8;transition:background-color 0.15s ease,color 0.15s ease,box-shadow 0.15s ease}.wn-epub-trigger-btn:hover{background:#eff6ff;color:#1e40af}#${FAB_ID}{position:fixed;right:18px;bottom:18px;z-index:2147482000;display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:10px 18px;border:none;border-radius:9999px;background:#1d4ed8;color:#ffffff;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;font-size:14px;font-weight:600;line-height:1.2;cursor:pointer;box-shadow:0 8px 24px rgba(15,23,42,0.28);transition:transform 0.15s ease,background-color 0.15s ease}#${FAB_ID}:hover{background:#1e40af;transform:translateY(-1px)}#${FAB_ID}:active{transform:translateY(0)}`;
const MODAL_CSS = `:host{all:initial;position:fixed;inset:0;z-index:2147483000;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#0f172a;-webkit-font-smoothing:antialiased}*,*::before,*::after{box-sizing:border-box}.wn-backdrop{position:fixed;inset:0;z-index:2147483000;background:rgba(15,23,42,0.62);display:flex;align-items:center;justify-content:center;padding:12px;backdrop-filter:blur(2px)}.wn-dialog{width:100%;max-width:520px;max-height:90vh;background:#ffffff;color:#0f172a;border-radius:14px;box-shadow:0 24px 64px rgba(15,23,42,0.35);border:1px solid #e2e8f0;display:flex;flex-direction:column;overflow:hidden}.wn-header{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid #e2e8f0;background:#f8fafc}.wn-header__title{margin:0;font-size:17px;font-weight:700;color:#0f172a;line-height:1.3}.wn-close-x{appearance:none;border:1px solid transparent;background:transparent;color:#475569;width:32px;height:32px;border-radius:8px;font-size:20px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}.wn-close-x:hover:not(:disabled){background:#e2e8f0;color:#0f172a}.wn-close-x:disabled{opacity:0.4;cursor:not-allowed}.wn-body{padding:20px;overflow-y:auto;font-size:14.5px;line-height:1.55;color:#1e293b}.wn-book-card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin-bottom:16px}.wn-book-title{margin:0 0 4px 0;font-size:16px;font-weight:700;color:#0f172a}.wn-book-meta{margin:0;font-size:13.5px;color:#475569}.wn-cache-row{margin-top:10px;padding-top:10px;border-top:1px dashed #cbd5e1;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:13.5px;color:#334155}.wn-section-label{margin:0 0 10px 0;font-weight:600;font-size:14px;color:#0f172a}.wn-radio-group{display:flex;flex-direction:column;gap:10px;margin-bottom:14px}.wn-radio-option{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border:1.5px solid #cbd5e1;border-radius:10px;cursor:pointer;background:#ffffff;transition:border-color 0.15s ease,background-color 0.15s ease}.wn-radio-option.is-selected{border-color:#2563eb;background:#eff6ff}.wn-radio-option input[type="radio"]{margin-top:3px;accent-color:#2563eb;width:16px;height:16px;flex-shrink:0}.wn-radio-content{flex:1;min-width:0}.wn-radio-title{font-weight:600;color:#0f172a;display:block}.wn-range-inputs{display:flex;align-items:center;gap:10px;margin-top:10px;flex-wrap:wrap}.wn-field{display:flex;flex-direction:column;gap:4px;flex:1;min-width:110px}.wn-field label{font-size:12.5px;font-weight:600;color:#475569}.wn-input{width:100%;padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:8px;font-size:14.5px;font-family:inherit;color:#0f172a;background:#ffffff}.wn-input:focus{outline:none;border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,0.15)}.wn-summary-card{background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:14px 16px;margin-bottom:14px}.wn-summary-row{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:6px 0;border-bottom:1px solid #e2e8f0;font-size:14px}.wn-summary-row:last-child{border-bottom:none;padding-bottom:0}.wn-summary-row:first-child{padding-top:0}.wn-summary-key{color:#475569}.wn-summary-val{font-weight:700;color:#0f172a;text-align:right}.wn-summary-val.is-cost{color:#b45309}.wn-alert{border-radius:10px;padding:12px 14px;font-size:13.5px;line-height:1.5;margin-bottom:14px;border:1px solid transparent}.wn-alert--warning{background:#fffbeb;border-color:#fcd34d;color:#92400e}.wn-alert--danger{background:#fef2f2;border-color:#fca5a5;color:#991b1b}.wn-alert--success{background:#f0fdf4;border-color:#86efac;color:#166534}.wn-alert--info{background:#eff6ff;border-color:#bfdbfe;color:#1e40af}.wn-badge{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:9999px;background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;font-size:12.5px;font-weight:600;margin-bottom:12px}.wn-progress-wrap{margin:12px 0 8px 0}.wn-progress-track{width:100%;height:10px;background:#e2e8f0;border-radius:9999px;overflow:hidden}.wn-progress-bar{height:100%;width:0%;background:#2563eb;border-radius:9999px;transition:width 0.2s ease}.wn-progress-text{margin:0 0 6px 0;font-weight:600;color:#0f172a}.wn-subtext{margin:4px 0 0 0;font-size:13px;color:#475569}.wn-center-state{display:flex;flex-direction:column;align-items:center;text-align:center;padding:18px 8px;gap:12px}.wn-spinner{width:34px;height:34px;border:3.5px solid #dbeafe;border-top-color:#2563eb;border-radius:50%;animation:wnSpin 0.8s linear infinite}@keyframes wnSpin{to{transform:rotate(360deg)}}.wn-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px;margin-top:18px}.wn-actions--stack{flex-direction:column;align-items:stretch}.wn-btn{appearance:none;border:1px solid transparent;border-radius:9px;padding:10px 16px;min-height:40px;font-family:inherit;font-size:14px;font-weight:600;line-height:1.25;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;text-align:center;transition:background-color 0.15s ease,border-color 0.15s ease,opacity 0.15s ease}.wn-btn:disabled{opacity:0.48;cursor:not-allowed}.wn-btn--primary{background:#2563eb;color:#ffffff}.wn-btn--primary:hover:not(:disabled){background:#1d4ed8}.wn-btn--secondary{background:#f1f5f9;border-color:#cbd5e1;color:#0f172a}.wn-btn--secondary:hover:not(:disabled){background:#e2e8f0}.wn-btn--outline{background:#ffffff;border-color:#cbd5e1;color:#334155}.wn-btn--outline:hover:not(:disabled){background:#f8fafc;border-color:#94a3b8}.wn-btn--danger-outline{background:#ffffff;border-color:#fca5a5;color:#b91c1c;padding:6px 10px;min-height:32px;font-size:12.5px}.wn-btn--danger-outline:hover:not(:disabled){background:#fef2f2}.wn-failed-list{margin:8px 0 0 0;padding-left:18px;max-height:140px;overflow-y:auto;font-size:13px;color:#475569}.wn-success-icon{width:44px;height:44px;border-radius:50%;background:#dcfce7;color:#15803d;display:inline-flex;align-items:center;justify-content:center;font-size:22px;font-weight:800}@media (max-width:520px){.wn-dialog{max-height:94vh;border-radius:12px}.wn-header{padding:14px 16px}.wn-body{padding:16px}.wn-actions:not(.wn-actions--stack){flex-direction:column-reverse;align-items:stretch}.wn-btn{width:100%}}`;
NS.UiStyles = {
MODAL_HOST_ID,
TRIGGER_STYLE_ID,
TRIGGER_BTN_CLASS,
FAB_ID,
TRIGGER_CSS,
MODAL_CSS
};
})();
(function () {
const NS = WNEpub;
function el(tag, attrs, ...children) {
const node = document.createElement(tag);
if (attrs) {
for (const [k, v] of Object.entries(attrs)) {
if (v === undefined || v === null || v === false) continue;
if (k === 'className') {
node.className = v;
} else if (k === 'style' && typeof v === 'object') {
Object.assign(node.style, v);
} else if (k.startsWith('on') && typeof v === 'function') {
node.addEventListener(k.slice(2).toLowerCase(), v);
} else if (k in node && k !== 'list' && k !== 'type' && typeof v === 'boolean') {
node[k] = v;
} else {
node.setAttribute(k, String(v));
}
}
}
for (const child of children) {
if (child === undefined || child === null || child === false) continue;
if (Array.isArray(child)) {
for (const item of child) {
if (item !== undefined && item !== null && item !== false) {
node.appendChild(typeof item === 'string' || typeof item === 'number' ? document.createTextNode(String(item)) : item);
}
}
} else {
node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
}
}
return node;
}
function renderBalanceText(balance) {
if (!balance.loggedIn) {
return el('span', { style: { color: '#b91c1c', fontWeight: '700' } },
'Chưa đăng nhập tài khoản webnovel.vn (hãy đăng nhập trên web trước khi mở chương VIP)'
);
}
if (balance.hasPlan) {
return el('span', null, `Hội viên đến ${balance.planEndDate}`);
}
const parts = [`${balance.xu} Xu`];
if (balance.bonusXu > 0) {
parts.push(`+ ${balance.bonusXu} Xu thưởng`);
}
return el('span', null, parts.join(' '));
}
function renderLoadingToc(state) {
return el('div', { className: 'wn-center-state' },
el('div', { className: 'wn-spinner', 'aria-hidden': 'true' }),
el('p', { className: 'wn-progress-text' }, 'Đang tải mục lục truyện...'),
el('p', { className: 'wn-subtext' }, 'Vui lòng chờ trong giây lát.'),
el('div', { className: 'wn-actions' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
onClick: () => NS.UiActions.handleCancelActiveTask(state),
}, 'Hủy')
)
);
}
function renderSetup(state) {
const total = state.allChapters.length;
const title = state.bookMeta?.title || 'Truyện chưa rõ tên';
const author = state.bookMeta?.author || 'Chưa rõ tác giả';
const cacheRow = state.cachedCount > 0
? el('div', { className: 'wn-cache-row' },
el('span', null, `Đã lưu tạm: ${state.cachedCount} chương`),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--danger-outline',
disabled: state.busyClearingCache,
onClick: () => NS.UiActions.handleClearCache(state),
}, state.busyClearingCache ? 'Đang xóa...' : 'Xóa bộ nhớ tạm')
)
: null;
const fromInputEl = el('input', {
type: 'number',
min: '1',
max: String(total),
className: 'wn-input',
id: 'wn-range-from',
value: state.fromInput,
onFocus: () => {
if (state.rangeMode !== 'range') {
state.rangeMode = 'range';
render(state);
const next = state.shadow.getElementById('wn-range-from');
if (next) next.focus();
}
},
onInput: (ev) => {
state.fromInput = ev.target.value;
state.validationError = '';
},
});
const toInputEl = el('input', {
type: 'number',
min: '1',
max: String(total),
className: 'wn-input',
id: 'wn-range-to',
value: state.toInput,
onFocus: () => {
if (state.rangeMode !== 'range') {
state.rangeMode = 'range';
render(state);
const next = state.shadow.getElementById('wn-range-to');
if (next) next.focus();
}
},
onInput: (ev) => {
state.toInput = ev.target.value;
state.validationError = '';
},
});
return el('div', null,
el('div', { className: 'wn-book-card' },
el('h3', { className: 'wn-book-title' }, title),
el('p', { className: 'wn-book-meta' }, `Tác giả: ${author} • Tổng cộng: ${total} chương`),
cacheRow
),
el('p', { className: 'wn-section-label' }, 'Chọn phạm vi chương muốn tải:'),
el('div', { className: 'wn-radio-group' },
el('label', {
className: `wn-radio-option ${state.rangeMode === 'all' ? 'is-selected' : ''}`,
},
el('input', {
type: 'radio',
name: 'wn-range-mode',
value: 'all',
checked: state.rangeMode === 'all',
onChange: () => {
state.rangeMode = 'all';
state.validationError = '';
render(state);
},
}),
el('div', { className: 'wn-radio-content' },
el('span', { className: 'wn-radio-title' }, `Tất cả chương (1 – ${total})`),
el('span', { className: 'wn-subtext' }, 'Xuất toàn bộ truyện thành 1 file EPUB.')
)
),
el('label', {
className: `wn-radio-option ${state.rangeMode === 'range' ? 'is-selected' : ''}`,
},
el('input', {
type: 'radio',
name: 'wn-range-mode',
value: 'range',
checked: state.rangeMode === 'range',
onChange: () => {
state.rangeMode = 'range';
state.validationError = '';
render(state);
},
}),
el('div', { className: 'wn-radio-content' },
el('span', { className: 'wn-radio-title' }, 'Chọn khoảng chương'),
el('div', { className: 'wn-range-inputs' },
el('div', { className: 'wn-field' },
el('label', { for: 'wn-range-from' }, 'Từ chương'),
fromInputEl
),
el('div', { className: 'wn-field' },
el('label', { for: 'wn-range-to' }, 'Đến chương'),
toInputEl
)
)
)
)
),
state.validationError ? el('div', { className: 'wn-alert wn-alert--danger' }, state.validationError) : null,
el('div', { className: 'wn-actions' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
onClick: closeModal,
}, 'Đóng'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
onClick: () => NS.UiActions.handleStartScan(state),
}, 'Kiểm tra & Tải EPUB')
)
);
}
function renderScan(state) {
const { current, total, pct, message } = state.scanProgress;
const text = total > 0 ? `Đang kiểm tra chương ${current}/${total}...` : (message || 'Đang kiểm tra chương...');
return el('div', null,
el('div', { className: 'wn-badge' }, 'An toàn: chưa trừ xu ở bước này'),
el('p', { className: 'wn-progress-text' }, text),
el('div', { className: 'wn-progress-wrap' },
el('div', { className: 'wn-progress-track' },
el('div', { className: 'wn-progress-bar', style: { width: `${pct}%` } })
)
),
el('p', { className: 'wn-subtext' }, 'Hệ thống đang kiểm tra chương nào đã mở, miễn phí hoặc cần mở khóa VIP.'),
el('div', { className: 'wn-actions' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
onClick: () => NS.UiActions.handleCancelActiveTask(state),
}, 'Hủy')
)
);
}
function renderVipConfirm(state) {
const summary = state.scanSummary || {};
const openCount = NS.UiCore.getOpenCount(summary);
const freeClickCount = NS.UiCore.getFreeClickCount(summary);
const lockedCount = Array.isArray(summary.lockedChapters) ? summary.lockedChapters.length : 0;
const totalRequiredXu = Number(summary.totalRequiredXu ?? 0) || 0;
const unknownPriceCount = Number(summary.unknownPriceCount ?? 0) || 0;
const balance = state.balance;
const costLabel = unknownPriceCount > 0 ? `≈ ${totalRequiredXu} Xu` : `${totalRequiredXu} Xu`;
const notEnoughXu = balance.loggedIn && !balance.hasPlan && balance.totalXu < totalRequiredXu;
return el('div', null,
el('div', { className: 'wn-summary-card' },
el('div', { className: 'wn-summary-row' },
el('span', { className: 'wn-summary-key' }, 'Chương đọc trực tiếp / đã lưu tạm'),
el('span', { className: 'wn-summary-val' }, `${openCount} chương`)
),
freeClickCount > 0
? el('div', { className: 'wn-summary-row' },
el('span', { className: 'wn-summary-key' }, 'Chương bấm mở miễn phí (0 Xu)'),
el('span', { className: 'wn-summary-val' }, `${freeClickCount} chương (không tốn xu)`)
)
: null,
el('div', { className: 'wn-summary-row' },
el('span', { className: 'wn-summary-key' }, 'Chương VIP cần trả xu'),
el('span', { className: 'wn-summary-val' }, `${lockedCount} chương`)
),
el('div', { className: 'wn-summary-row' },
el('span', { className: 'wn-summary-key' }, 'Tổng xu dự kiến'),
el('span', { className: 'wn-summary-val is-cost' }, costLabel)
),
el('div', { className: 'wn-summary-row' },
el('span', { className: 'wn-summary-key' }, 'Số dư hiện tại'),
el('span', { className: 'wn-summary-val' }, renderBalanceText(balance))
)
),
!balance.loggedIn
? el('div', { className: 'wn-alert wn-alert--danger' },
'Chưa đăng nhập tài khoản webnovel.vn (hãy đăng nhập trên web trước khi mở chương VIP)'
)
: null,
notEnoughXu
? el('div', { className: 'wn-alert wn-alert--warning' },
'Số xu hiện tại có thể không đủ mở hết khoảng đã chọn. Script sẽ tự dừng ở chương thiếu xu và hỏi bạn.'
)
: null,
el('div', { className: 'wn-actions wn-actions--stack' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
disabled: !balance.loggedIn,
onClick: () => NS.UiActions.handleRunVipUnlock(state, 0),
}, 'Đồng ý mở khóa VIP & Tải EPUB'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
disabled: openCount + freeClickCount === 0,
onClick: () => {
if (freeClickCount > 0) {
NS.UiActions.handleRunFreeClick(state, true);
} else {
NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false });
}
},
}, 'Chỉ xuất chương miễn phí / đã mở (không trừ xu)'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--outline',
onClick: () => {
state.view = 'setup';
render(state);
},
}, 'Quay lại')
)
);
}
NS.UiViewsSetup = { el, renderBalanceText, renderLoadingToc, renderSetup, renderScan, renderVipConfirm };
})();
(function () {
const NS = WNEpub;
const el = NS.UiViewsSetup.el;
function renderUnlockOrBuild(state) {
const wp = state.workProgress || {};
let headline = wp.message;
let badge = null;
if (state.view === 'building' || wp.phase === 'build') {
headline = wp.message || 'Đang tải ảnh bìa & đóng gói EPUB...';
} else if (wp.phase === 'free-click') {
badge = el('div', { className: 'wn-badge' },
wp.safetyBadge || 'An toàn: chỉ mở chương miễn phí (0 Xu) — tuyệt đối không trừ xu'
);
if (wp.chapterKey !== undefined && wp.total > 0) {
headline = `Đang tải chương miễn phí (0 Xu): Chương ${wp.chapterKey} (${wp.current}/${wp.total})...`;
} else {
headline = wp.message || 'Đang tải chương miễn phí (0 Xu)...';
}
} else if (wp.chapterKey !== undefined && wp.total > 0) {
headline = `Đang mở khóa chương VIP: Chương ${wp.chapterKey} (${wp.current}/${wp.total})...`;
}
const sub = wp.remainingXu !== undefined && wp.remainingXu !== null
? `Số xu ước tính còn lại: ${wp.remainingXu} Xu`
: (wp.subtext || 'Vui lòng giữ nguyên tab trình duyệt cho đến khi hoàn tất.');
return el('div', null,
badge,
el('p', { className: 'wn-progress-text' }, headline),
el('div', { className: 'wn-progress-wrap' },
el('div', { className: 'wn-progress-track' },
el('div', { className: 'wn-progress-bar', style: { width: `${wp.pct}%` } })
)
),
el('p', { className: 'wn-subtext' }, sub),
el('div', { className: 'wn-actions' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
onClick: () => NS.UiActions.handleCancelActiveTask(state),
}, 'Hủy')
)
);
}
function renderInsufficientCoins(state) {
const res = state.insufficientResult || {};
const ch = res.chapter || {};
const titlePart = ch.title ? `: ${ch.title}` : '';
const msg = `Không đủ xu để mở Chương ${ch.key ?? '?'}${titlePart} (cần ${res.xuCost || '?'} Xu, hiện còn ${res.balance?.totalXu ?? 0} Xu). Đã tải được ${res.downloadedCount ?? 0}/${res.totalCount ?? 0} chương.`;
return el('div', null,
el('div', { className: 'wn-alert wn-alert--warning' }, msg),
el('div', { className: 'wn-actions wn-actions--stack' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
onClick: () => NS.UiActions.handleRunVipUnlock(state, Number(res.stoppedAtIndex ?? 0)),
}, 'Tôi đã nạp xu, tải tiếp'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
onClick: () => NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false, stoppedAtChapter: res.chapter }),
}, 'Xuất EPUB các chương đã tải'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--outline',
onClick: closeModal,
}, 'Đóng (giữ tạm chương đã tải)')
)
);
}
function renderPriceMismatch(state) {
const res = state.priceMismatchResult || {};
const ch = res.chapter || {};
const titlePart = ch.title ? `: ${ch.title}` : '';
const chapterPrefix = ch.key !== undefined && ch.key !== null ? `Tại Chương ${ch.key}${titlePart}: ` : '';
const msg = res.message
|| `${chapterPrefix}Giá thực tế cao hơn mức đã xác nhận — script đã dừng trước khi bấm mở khóa nên không trừ thêm xu.`;
return el('div', null,
el('div', { className: 'wn-alert wn-alert--warning' }, msg),
el('div', { className: 'wn-actions wn-actions--stack' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
onClick: () => NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false, stoppedAtChapter: res.chapter }),
}, 'Xuất EPUB các chương đã tải'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--outline',
onClick: closeModal,
}, 'Đóng (giữ tạm chương đã tải)')
)
);
}
function renderPartialFailure(state) {
const list = state.failedChapters || [];
const preview = list.slice(0, 8);
return el('div', null,
el('div', { className: 'wn-alert wn-alert--danger' },
el('strong', null, `Có ${list.length} chương gặp lỗi mạng hoặc chưa tải được.`),
preview.length > 0
? el('ul', { className: 'wn-failed-list' },
...preview.map((item) => {
const ch = item.chapter || item;
const label = `Chương ${ch.key ?? '?'}${ch.title ? ': ' + ch.title : ''}`;
const reason = item.error ? ` — ${item.error}` : '';
return el('li', null, `${label}${reason}`);
}),
list.length > preview.length ? el('li', null, `... và ${list.length - preview.length} chương khác`) : null
)
: null
),
el('div', { className: 'wn-actions wn-actions--stack' },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
onClick: () => NS.UiActions.handleRetryFailed(state),
}, 'Thử lại chương lỗi'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
onClick: () => NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false }),
}, 'Bỏ qua chương lỗi & Xuất EPUB'),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--outline',
onClick: closeModal,
}, 'Đóng (giữ tạm)')
)
);
}
function renderComplete(state) {
const res = state.completionResult || {};
const filename = res.filename || res.fileName || `${state.bookMeta?.slug || 'truyen'}.epub`;
const chapterCount = res.chapterCount ?? res.totalChapters ?? state.selectedChapters.length;
return el('div', { className: 'wn-center-state' },
el('div', { className: 'wn-success-icon', 'aria-hidden': 'true' }, '✓'),
el('p', { className: 'wn-progress-text', style: { fontSize: '16px', margin: '0' } }, 'Đã xuất file EPUB thành công!'),
el('div', { className: 'wn-alert wn-alert--success', style: { width: '100%', textAlign: 'left', margin: '4px 0' } },
el('div', null, el('strong', null, 'Tên file: '), filename),
el('div', null, el('strong', null, 'Số chương đã đóng gói: '), `${chapterCount} chương`),
el('div', { style: { marginTop: '6px' } }, 'Bạn có thể mở file .epub này trong app Lazibook để nghe audio.')
),
el('div', { className: 'wn-actions', style: { width: '100%' } },
el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
onClick: closeModal,
}, 'Đóng')
)
);
}
function renderError(state) {
return el('div', null,
el('div', { className: 'wn-alert wn-alert--danger' }, state.errorMessage || 'Đã xảy ra lỗi không xác định.'),
el('div', { className: 'wn-actions' },
state.canRetryToc
? el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
onClick: () => NS.UiActions.loadBookAndToc(state),
}, 'Thử lại')
: (state.bookMeta
? el('button', {
type: 'button',
className: 'wn-btn wn-btn--primary',
onClick: () => {
state.view = 'setup';
render(state);
},
}, 'Quay lại')
: null),
el('button', {
type: 'button',
className: 'wn-btn wn-btn--secondary',
onClick: closeModal,
}, 'Đóng')
)
);
}
function renderView(state) {
switch (state.view) {
case 'loading-toc':
return NS.UiViewsSetup.renderLoadingToc(state);
case 'setup':
return NS.UiViewsSetup.renderSetup(state);
case 'scan':
return NS.UiViewsSetup.renderScan(state);
case 'vip-confirm':
return NS.UiViewsSetup.renderVipConfirm(state);
case 'unlock':
case 'unlocking':
case 'building':
return renderUnlockOrBuild(state);
case 'insufficient-coins':
return renderInsufficientCoins(state);
case 'price-mismatch':
return renderPriceMismatch(state);
case 'partial-failure':
return renderPartialFailure(state);
case 'complete':
return renderComplete(state);
case 'error':
default:
return renderError(state);
}
}
function render(state) {
if (!state || !state.mount) return;
const busy = NS.UiCore.isBusyView(state.view);
const dialog = el('div', {
className: 'wn-dialog',
role: 'dialog',
'aria-modal': 'true',
'aria-labelledby': 'wn-epub-dialog-title',
},
el('div', { className: 'wn-header' },
el('h2', { id: 'wn-epub-dialog-title', className: 'wn-header__title' }, 'Xuất truyện sang EPUB'),
el('button', {
type: 'button',
className: 'wn-close-x',
'aria-label': 'Đóng',
disabled: busy,
onClick: closeModal,
}, '×')
),
el('div', { className: 'wn-body' }, renderView(state))
);
const backdrop = el('div', {
className: 'wn-backdrop',
onClick: (ev) => {
if (ev.target === ev.currentTarget && !busy) {
NS.UiCore.closeModal();
}
},
}, dialog);
state.mount.replaceChildren(backdrop);
}
NS.UiViews = { el, render };
})();
(function () {
const NS = WNEpub;
function beginAbortableTask(state) {
if (state.abortController) {
try {
state.abortController.abort();
} catch (_err) {
}
}
state.abortController = new AbortController();
return state.abortController;
}
async function loadBookAndToc(state) {
state.view = 'loading-toc';
state.errorMessage = '';
NS.UiViews.render(state);
const controller = beginAbortableTask(state);
try {
const SiteApi = NS.SiteApi;
const CacheStore = NS.CacheStore;
if (!SiteApi || typeof SiteApi.fetchBookMeta !== 'function' || typeof SiteApi.fetchAllChaptersList !== 'function') {
throw new Error('Không tìm thấy mô-đun kết nối webnovel.vn (SiteApi).');
}
const bookMeta = await SiteApi.fetchBookMeta(state.ctx.novelUrl, { signal: controller.signal });
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
const allChapters = await SiteApi.fetchAllChaptersList(bookMeta, { signal: controller.signal });
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
let cachedCount = 0;
if (CacheStore && typeof CacheStore.countChapters === 'function' && bookMeta && bookMeta.slug) {
cachedCount = Number(await CacheStore.countChapters(bookMeta.slug)) || 0;
}
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
state.bookMeta = bookMeta;
state.allChapters = Array.isArray(allChapters) ? allChapters : [];
state.cachedCount = cachedCount;
const total = state.allChapters.length;
if (total === 0) {
throw new Error('Không tìm thấy chương nào trong mục lục truyện.');
}
const isChapterPage = (state.ctx.type || state.ctx.pageType) === 'chapter';
state.rangeMode = isChapterPage ? 'range' : 'all';
state.fromInput = String(isChapterPage ? NS.UiCore.getCurrentChapterOrdinal(state.allChapters, state.ctx) : 1);
state.toInput = String(total);
state.validationError = '';
state.view = 'setup';
NS.UiViews.render(state);
} catch (err) {
if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
state.view = 'error';
state.canRetryToc = true;
state.errorMessage = `Không thể tải mục lục truyện: ${NS.UiCore.formatErrorMessage(err)}`;
NS.UiViews.render(state);
}
}
function validateAndSliceChapters(state) {
const total = state.allChapters.length;
if (state.rangeMode === 'all') {
return { ok: true, chapters: state.allChapters.slice() };
}
const fromRaw = String(state.fromInput ?? '').trim();
const toRaw = String(state.toInput ?? '').trim();
if (!fromRaw || !toRaw) {
return { ok: false, error: 'Vui lòng nhập đầy đủ số chương bắt đầu và kết thúc.' };
}
if (!/^\d+$/.test(fromRaw) || !/^\d+$/.test(toRaw)) {
return { ok: false, error: 'Số chương phải là số nguyên dương.' };
}
const fromNum = Number(fromRaw);
const toNum = Number(toRaw);
if (fromNum < 1 || toNum < 1) {
return { ok: false, error: 'Số chương phải lớn hơn hoặc bằng 1.' };
}
if (fromNum > toNum) {
return { ok: false, error: 'Giá trị "Từ chương" phải nhỏ hơn hoặc bằng "Đến chương".' };
}
if (fromNum > total) {
return { ok: false, error: `Truyện chỉ có ${total} chương.` };
}
const clampedTo = Math.min(toNum, total);
const slice = state.allChapters.slice(fromNum - 1, clampedTo);
if (slice.length === 0) {
return { ok: false, error: 'Khoảng chương đã chọn không có chương nào.' };
}
return { ok: true, chapters: slice };
}
async function handleStartScan(state) {
const check = validateAndSliceChapters(state);
if (!check.ok) {
state.validationError = check.error;
NS.UiViews.render(state);
return;
}
state.validationError = '';
state.skipPaidBuild = false;
state.selectedChapters = check.chapters;
state.view = 'scan';
state.scanProgress = {
current: 0,
total: check.chapters.length,
pct: 0,
message: `Đang kiểm tra chương 0/${check.chapters.length}...`,
};
NS.UiViews.render(state);
const controller = beginAbortableTask(state);
try {
const session = NS.UiCore.createDownloadSession(state.bookMeta, state.selectedChapters, controller.signal);
state.session = session;
const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang kiểm tra chương...');
const scanFn = typeof session.scanChapters === 'function' ? session.scanChapters : session.scan;
if (typeof scanFn !== 'function') {
throw new Error('Phiên tải không hỗ trợ bước kiểm tra chương.');
}
const summary = await scanFn.call(session, { signal: controller.signal, onProgress });
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
let rawBalance = summary && summary.balance ? summary.balance : null;
if (!rawBalance) {
rawBalance = await NS.UiCore.fetchCurrentBalance(controller.signal);
}
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
state.scanSummary = summary || {};
state.balance = NS.UiCore.normalizeBalance(rawBalance);
if (state.CacheStoreDirty) {
state.CacheStoreDirty = false;
}
const locked = Array.isArray(state.scanSummary.lockedChapters) ? state.scanSummary.lockedChapters : [];
const freeClickCount = NS.UiCore.getFreeClickCount(state.scanSummary);
const failed = Array.isArray(state.scanSummary.failedChapters) ? state.scanSummary.failedChapters : [];
if (locked.length > 0) {
state.view = 'vip-confirm';
NS.UiViews.render(state);
return;
}
if (freeClickCount > 0) {
await handleRunFreeClick(state, false);
return;
}
if (failed.length > 0) {
state.failedChapters = failed;
state.failSource = 'scan';
state.view = 'partial-failure';
NS.UiViews.render(state);
return;
}
await runBuildStep(state, { includeMissingPlaceholders: false });
} catch (err) {
if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
state.view = 'error';
state.canRetryToc = false;
state.errorMessage = `Lỗi khi kiểm tra chương: ${NS.UiCore.formatErrorMessage(err)}`;
NS.UiViews.render(state);
}
}
function applyPaidRequiredResult(state, res) {
const prevSummary = state.scanSummary || {};
const nextLocked = Array.isArray(res?.lockedChapters)
? res.lockedChapters
: (Array.isArray(prevSummary.lockedChapters) ? prevSummary.lockedChapters : []);
const nextFreeClick = Array.isArray(res?.freeClickChapters)
? res.freeClickChapters
: (Array.isArray(prevSummary.freeClickChapters) ? prevSummary.freeClickChapters : []);
const nextBalance = res?.balance || prevSummary.balance || state.balance;
state.scanSummary = Object.assign({}, prevSummary, {
lockedChapters: nextLocked,
freeClickChapters: nextFreeClick,
freeClickCount: typeof res?.freeClickCount === 'number' ? res.freeClickCount : nextFreeClick.length,
totalRequiredXu: res?.totalRequiredXu ?? prevSummary.totalRequiredXu ?? 0,
unknownPriceCount: res?.unknownPriceCount ?? prevSummary.unknownPriceCount ?? 0,
openCount: res?.openCount ?? prevSummary.openCount,
balance: nextBalance,
});
if (res?.balance) {
state.balance = NS.UiCore.normalizeBalance(res.balance);
}
state.view = 'vip-confirm';
NS.UiViews.render(state);
}
async function handleRunFreeClick(state, skipPaidBuild = false) {
if (!state.session) return;
const freeClickCount = NS.UiCore.getFreeClickCount(state.scanSummary);
state.skipPaidBuild = Boolean(skipPaidBuild);
state.view = 'unlocking';
state.workProgress = {
phase: 'free-click',
current: 0,
total: freeClickCount,
pct: 0,
message: 'Đang tải chương miễn phí (0 Xu)...',
subtext: '',
safetyBadge: 'An toàn: chỉ mở chương miễn phí (0 Xu) — tuyệt đối không trừ xu',
};
NS.UiViews.render(state);
const controller = beginAbortableTask(state);
try {
if (typeof state.session.runFreeClickLoad !== 'function') {
throw new Error('Phiên tải không hỗ trợ mở chương miễn phí (0 Xu).');
}
const onProgress = NS.UiCore.createProgressReporter(
state,
() => NS.UiViews.render(state),
'Đang tải chương miễn phí (0 Xu)...'
);
const res = await state.session.runFreeClickLoad({
freeOnly: true,
skipPaidBuild: Boolean(skipPaidBuild),
signal: controller.signal,
onProgress,
});
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
if (res && res.status === 'paid_required') {
applyPaidRequiredResult(state, res);
return;
}
const resFailed = Array.isArray(res?.failedChapters) ? res.failedChapters : [];
const sessionFailed = typeof state.session.getState === 'function'
? (state.session.getState()?.failedChapters || [])
: [];
const failed = resFailed.length > 0 ? resFailed : sessionFailed;
if (failed.length > 0) {
state.failedChapters = failed;
state.failSource = resFailed.length > 0 ? 'free-click' : 'scan';
state.view = 'partial-failure';
NS.UiViews.render(state);
return;
}
await runBuildStep(state, { includeMissingPlaceholders: false });
} catch (err) {
if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
state.view = 'error';
state.canRetryToc = false;
state.errorMessage = `Lỗi khi tải chương miễn phí: ${NS.UiCore.formatErrorMessage(err)}`;
NS.UiViews.render(state);
}
}
async function handleRunVipUnlock(state, startIndex = 0) {
if (!state.session) return;
state.skipPaidBuild = false;
const totalLocked = Array.isArray(state.scanSummary?.lockedChapters)
? state.scanSummary.lockedChapters.length
: state.selectedChapters.length;
state.view = 'unlock';
state.workProgress = {
current: startIndex,
total: totalLocked,
pct: totalLocked > 0 ? Math.round((startIndex / totalLocked) * 100) : 0,
phase: 'unlock',
message: startIndex > 0 ? 'Đang kiểm tra lại số dư & tải tiếp...' : 'Đang chuẩn bị mở khóa chương VIP...',
subtext: '',
};
NS.UiViews.render(state);
const controller = beginAbortableTask(state);
try {
if (startIndex > 0) {
const refreshed = await NS.UiCore.fetchCurrentBalance(controller.signal);
if (refreshed) {
state.balance = NS.UiCore.normalizeBalance(refreshed);
}
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
}
const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang mở khóa chương VIP...');
const res = await state.session.runVipUnlock({
startIndex,
signal: controller.signal,
onProgress,
});
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
const isInsufficient = Boolean(
res && (res.status === 'insufficient_coins' || res.stoppedReason === 'insufficient_coins' || res.insufficientCoins)
);
if (isInsufficient) {
state.insufficientResult = res;
state.view = 'insufficient-coins';
NS.UiViews.render(state);
return;
}
if (res && res.status === 'price_mismatch') {
state.priceMismatchResult = res;
state.view = 'price-mismatch';
NS.UiViews.render(state);
return;
}
const resFailed = Array.isArray(res?.failedChapters) ? res.failedChapters : [];
const sessionFailed = typeof state.session.getState === 'function'
? (state.session.getState()?.failedChapters || [])
: [];
const failed = resFailed.length > 0 ? resFailed : sessionFailed;
if (failed.length > 0) {
state.failedChapters = failed;
state.failSource = resFailed.length > 0 ? 'unlock' : 'scan';
state.view = 'partial-failure';
NS.UiViews.render(state);
return;
}
await runBuildStep(state, { includeMissingPlaceholders: false });
} catch (err) {
if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
state.view = 'error';
state.canRetryToc = false;
state.errorMessage = `Lỗi khi mở khóa chương VIP: ${NS.UiCore.formatErrorMessage(err)}`;
NS.UiViews.render(state);
}
}
async function runBuildStep(state, buildOpts) {
if (!state.session) return;
state.view = 'building';
state.workProgress = {
current: 0,
total: 1,
pct: 20,
phase: 'build',
message: 'Đang tải ảnh bìa & đóng gói EPUB...',
subtext: '',
};
NS.UiViews.render(state);
const controller = beginAbortableTask(state);
try {
const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang tải ảnh bìa & đóng gói EPUB...');
const result = await state.session.buildAndDownloadEpub(
Object.assign({ includeMissingPlaceholders: false }, buildOpts || {}),
onProgress
);
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
state.completionResult = result || {};
state.view = 'complete';
NS.UiViews.render(state);
} catch (err) {
if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
state.view = 'error';
state.canRetryToc = false;
state.errorMessage = `Lỗi khi đóng gói file EPUB: ${NS.UiCore.formatErrorMessage(err)}`;
NS.UiViews.render(state);
}
}
async function handleRetryFailed(state) {
if (!state.session) return;
const controller = beginAbortableTask(state);
state.view = 'unlock';
state.workProgress = {
current: 0,
total: state.failedChapters.length,
pct: 0,
phase: 'retry',
message: `Đang thử lại ${state.failedChapters.length} chương bị lỗi...`,
subtext: '',
};
NS.UiViews.render(state);
try {
const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang thử lại chương lỗi...');
let res;
if (typeof state.session.retryFailed === 'function') {
res = await state.session.retryFailed({
failedChapters: state.failedChapters,
signal: controller.signal,
onProgress,
});
} else if (typeof state.session.retryFailedChapters === 'function') {
res = await state.session.retryFailedChapters({
failedChapters: state.failedChapters,
signal: controller.signal,
onProgress,
});
} else if (state.failSource === 'unlock' && typeof state.session.runVipUnlock === 'function') {
res = await state.session.runVipUnlock({
chapters: state.failedChapters,
signal: controller.signal,
onProgress,
});
} else {
const scanFn = typeof state.session.scanChapters === 'function' ? state.session.scanChapters : state.session.scan;
res = await scanFn.call(state.session, { signal: controller.signal, onProgress });
}
if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
const isInsufficient = Boolean(
res && (res.status === 'insufficient_coins' || res.stoppedReason === 'insufficient_coins' || res.insufficientCoins)
);
if (isInsufficient) {
state.insufficientResult = res;
state.view = 'insufficient-coins';
NS.UiViews.render(state);
return;
}
if (res && res.status === 'price_mismatch') {
state.priceMismatchResult = res;
state.view = 'price-mismatch';
NS.UiViews.render(state);
return;
}
if (res && res.status === 'paid_required') {
applyPaidRequiredResult(state, res);
return;
}
const remainingFailed = Array.isArray(res?.failedChapters) ? res.failedChapters : [];
if (remainingFailed.length > 0) {
state.failedChapters = remainingFailed;
state.view = 'partial-failure';
NS.UiViews.render(state);
return;
}
const sessionState = typeof state.session.getState === 'function' ? state.session.getState() : null;
if (sessionState && typeof sessionState === 'object') {
state.scanSummary = Object.assign({}, state.scanSummary || {}, sessionState);
}
if (res && typeof res === 'object') {
state.scanSummary = Object.assign({}, state.scanSummary || {}, res);
}
if (res && res.balance) {
state.balance = NS.UiCore.normalizeBalance(res.balance);
} else if (sessionState && sessionState.balance) {
state.balance = NS.UiCore.normalizeBalance(sessionState.balance);
}
const locked = Array.isArray(res?.lockedChapters)
? res.lockedChapters
: (Array.isArray(sessionState?.lockedChapters)
? sessionState.lockedChapters
: (Array.isArray(state.scanSummary?.lockedChapters) ? state.scanSummary.lockedChapters : []));
const freeClickCount = res && (typeof res.freeClickCount === 'number' || Array.isArray(res.freeClickChapters))
? NS.UiCore.getFreeClickCount(res)
: (sessionState && (typeof sessionState.freeClickCount === 'number' || Array.isArray(sessionState.freeClickChapters))
? NS.UiCore.getFreeClickCount(sessionState)
: NS.UiCore.getFreeClickCount(state.scanSummary));
if (!state.skipPaidBuild && locked.length > 0) {
state.view = 'vip-confirm';
NS.UiViews.render(state);
return;
}
if (freeClickCount > 0) {
await handleRunFreeClick(state, Boolean(state.skipPaidBuild));
return;
}
await runBuildStep(state, { includeMissingPlaceholders: false });
} catch (err) {
if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
state.view = 'error';
state.canRetryToc = false;
state.errorMessage = `Lỗi khi thử lại: ${NS.UiCore.formatErrorMessage(err)}`;
NS.UiViews.render(state);
}
}
function handleCancelActiveTask(state) {
if (state.abortController) {
try {
state.abortController.abort();
} catch (_err) {
}
}
if (state.view === 'scan' && state.bookMeta) {
state.view = 'setup';
NS.UiViews.render(state);
return;
}
NS.UiCore.closeModal();
}
async function handleClearCache(state) {
if (!state.bookMeta || !state.bookMeta.slug || state.busyClearingCache) return;
state.busyClearingCache = true;
NS.UiViews.render(state);
try {
await NS.UiCore.clearBookCache(state.bookMeta.slug);
if (!NS.UiCore.isCurrentModal(state)) return;
state.cachedCount = 0;
} catch (err) {
if (!NS.UiCore.isCurrentModal(state)) return;
state.validationError = `Không xóa được bộ nhớ tạm: ${NS.UiCore.formatErrorMessage(err)}`;
} finally {
if (NS.UiCore.isCurrentModal(state)) {
state.busyClearingCache = false;
NS.UiViews.render(state);
}
}
}
NS.UiActions = {
beginAbortableTask,
loadBookAndToc,
validateAndSliceChapters,
handleStartScan,
applyPaidRequiredResult,
handleRunFreeClick,
handleRunVipUnlock,
runBuildStep,
handleRetryFailed,
handleCancelActiveTask,
handleClearCache
};
})();
(function () {
const NS = WNEpub;
const { MODAL_HOST_ID, TRIGGER_STYLE_ID, TRIGGER_BTN_CLASS, FAB_ID, TRIGGER_CSS, MODAL_CSS } = NS.UiStyles;
function injectTriggerStyles() {
if (typeof document === 'undefined') return;
if (document.getElementById(TRIGGER_STYLE_ID)) return;
const style = document.createElement('style');
style.id = TRIGGER_STYLE_ID;
style.textContent = TRIGGER_CSS;
(document.head || document.documentElement).appendChild(style);
}
function getPageContextSafe() {
const SiteApi = NS.SiteApi;
if (!SiteApi || typeof SiteApi.getPageContext !== 'function') return null;
try {
return SiteApi.getPageContext();
} catch (_err) {
return null;
}
}
function formatErrorMessage(err) {
if (!err) return 'Đã xảy ra lỗi không xác định.';
if (typeof err === 'string') return err;
if (err.name === 'AbortError') return 'Thao tác đã được hủy.';
return err.message || 'Đã xảy ra lỗi không xác định.';
}
function isAbortError(err) {
return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
}
async function clearBookCache(slug) {
const CacheStore = NS.CacheStore;
if (!CacheStore || !slug) return;
if (typeof CacheStore.clearBook === 'function') return CacheStore.clearBook(slug);
if (typeof CacheStore.clearNovel === 'function') return CacheStore.clearNovel(slug);
if (typeof CacheStore.deleteBook === 'function') return CacheStore.deleteBook(slug);
if (typeof CacheStore.clearChapters === 'function') return CacheStore.clearChapters(slug);
}
async function fetchCurrentBalance(signal) {
const SiteApi = NS.SiteApi;
if (SiteApi) {
if (typeof SiteApi.fetchBalance === 'function') return SiteApi.fetchBalance({ signal });
if (typeof SiteApi.fetchUserBalance === 'function') return SiteApi.fetchUserBalance({ signal });
if (typeof SiteApi.getUserBalance === 'function') return SiteApi.getUserBalance({ signal });
if (typeof SiteApi.getBalance === 'function') return SiteApi.getBalance({ signal });
}
return null;
}
function normalizeBalance(raw) {
const b = raw || {};
const xu = Number(b.xu ?? 0) || 0;
const bonusXu = Number(b.bonusXu ?? 0) || 0;
const totalXu = Number(b.totalXu ?? (xu + bonusXu)) || 0;
return {
loggedIn: Boolean(b.loggedIn),
xu,
bonusXu,
totalXu,
hasPlan: Boolean(b.hasPlan),
planEndDate: b.planEndDate ? String(b.planEndDate) : '',
};
}
function getFreeClickCount(summary) {
if (!summary) return 0;
if (typeof summary.freeClickCount === 'number') return summary.freeClickCount;
return summary.freeClickChapters?.length || 0;
}
function getOpenCount(summary) {
if (!summary) return 0;
if (typeof summary.openCount === 'number') return summary.openCount;
if (typeof summary.unlockedCount === 'number') return summary.unlockedCount;
if (Array.isArray(summary.readyChapters)) return summary.readyChapters.length;
if (Array.isArray(summary.openChapters)) return summary.openChapters.length;
if (typeof summary.downloadedCount === 'number') return summary.downloadedCount;
if (Array.isArray(summary.unlockedChapters)) return summary.unlockedChapters.length;
if (summary.resultsMap instanceof Map) return summary.resultsMap.size;
const total = typeof summary.totalCount === 'number' ? summary.totalCount : 0;
const locked = Array.isArray(summary.lockedChapters) ? summary.lockedChapters.length : 0;
const freeClick = getFreeClickCount(summary);
const failed = Array.isArray(summary.failedChapters) ? summary.failedChapters.length : 0;
return Math.max(0, total - locked - freeClick - failed);
}
function createDownloadSession(bookMeta, chapters, signal) {
const Downloader = NS.Downloader;
if (!Downloader || typeof Downloader.createSession !== 'function') {
throw new Error('Không tìm thấy mô-đun tải truyện (Downloader).');
}
return Downloader.createSession({ bookMeta, chapters, signal });
}
function getCurrentChapterOrdinal(allChapters, ctx) {
if (!Array.isArray(allChapters) || allChapters.length === 0 || !ctx) return 1;
const targetKey = ctx.chapterKey ?? ctx.currentChapterKey ?? ctx.chapterNumber ?? ctx.chapterNum;
if (targetKey !== undefined && targetKey !== null && targetKey !== '') {
const idx = allChapters.findIndex((ch) => ch && ch.key != null && String(ch.key) === String(targetKey));
if (idx >= 0) return idx + 1;
const numTarget = Number(targetKey);
if (Number.isFinite(numTarget)) {
const numIdx = allChapters.findIndex((ch) => ch && Number(ch.number) === numTarget);
if (numIdx >= 0) return numIdx + 1;
}
}
if (ctx.chapterUrl) {
const idx = allChapters.findIndex((ch) => ch && ch.url === ctx.chapterUrl);
if (idx >= 0) return idx + 1;
}
return 1;
}
function createProgressReporter(state, renderFn, defaultText) {
return function onProgress(info) {
if (!modalState || modalState !== state) return;
const p = info || {};
const current = Number(p.current ?? p.completed ?? p.index ?? 0);
const total = Number(p.total ?? p.totalCount ?? 0);
const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((current / total) * 100))) : (Number(p.percent) || 0);
if (state.view === 'scan') {
state.scanProgress = {
current,
total,
pct,
message: p.message || `Đang kiểm tra chương ${current}/${total || '?'}...`,
};
} else if (state.view === 'unlock' || state.view === 'unlocking' || state.view === 'building') {
const prev = state.workProgress || {};
const phase = p.phase || prev.phase || (state.view === 'building' ? 'build' : 'unlock');
const chapterKey = p.chapter?.key ?? p.chapterKey;
let msg = p.message || defaultText;
if (phase === 'free-click' && chapterKey !== undefined && total > 0 && !p.message) {
msg = `Đang tải chương miễn phí (0 Xu): Chương ${chapterKey} (${current}/${total})...`;
}
state.workProgress = {
current,
total,
pct,
phase,
message: msg,
subtext: p.subtext || '',
chapterKey,
remainingXu: p.remainingXu,
safetyBadge: p.safetyBadge ?? prev.safetyBadge,
};
}
renderFn();
};
}
function init() {
if (typeof document === 'undefined') return;
if (document.contentType && !/html/i.test(document.contentType)) return;
const ctx = getPageContextSafe();
if (!ctx) return;
injectTriggerStyles();
const pageType = ctx.type || ctx.pageType;
let placedInContainer = false;
if (pageType === 'novel') {
const cta = document.querySelector('.book-detail__cta');
if (cta) {
if (!cta.querySelector(`.${TRIGGER_BTN_CLASS}`)) {
const btn = NS.UiViews.el('button', {
type: 'button',
className: `btn btn--outline ${TRIGGER_BTN_CLASS}`,
onClick: () => openModal(getPageContextSafe() || ctx),
}, 'Tải EPUB');
cta.appendChild(btn);
}
placedInContainer = true;
}
} else if (pageType === 'chapter') {
const actions = document.querySelector('.reader__actions');
if (actions) {
if (!actions.querySelector(`.${TRIGGER_BTN_CLASS}`)) {
const btn = NS.UiViews.el('button', {
type: 'button',
className: `btn btn--outline ${TRIGGER_BTN_CLASS}`,
onClick: () => openModal(getPageContextSafe() || ctx),
}, 'Tải EPUB');
actions.appendChild(btn);
}
placedInContainer = true;
}
}
if (!placedInContainer && !document.getElementById(FAB_ID) && document.body) {
const fab = NS.UiViews.el('button', {
type: 'button',
id: FAB_ID,
onClick: () => openModal(getPageContextSafe() || ctx),
}, 'Tải EPUB');
document.body.appendChild(fab);
}
}
function closeModal() {
if (!modalState) return;
if (modalState.abortController) {
try {
modalState.abortController.abort();
} catch (_err) {
}
modalState.abortController = null;
}
if (modalState.onKeyDown && typeof document !== 'undefined') {
document.removeEventListener('keydown', modalState.onKeyDown);
}
if (typeof document !== 'undefined' && document.body && modalState.prevOverflow !== undefined) {
document.body.style.overflow = modalState.prevOverflow;
}
if (modalState.host && modalState.host.parentNode) {
modalState.host.parentNode.removeChild(modalState.host);
}
modalState = null;
}
async function openModal(ctxOverride) {
const ctx = ctxOverride || getPageContextSafe();
if (!ctx) return;
if (modalState) {
closeModal();
}
const host = document.createElement('div');
host.id = MODAL_HOST_ID;
const shadow = host.attachShadow({ mode: 'open' });
const styleNode = document.createElement('style');
styleNode.textContent = MODAL_CSS;
const mount = document.createElement('div');
shadow.appendChild(styleNode);
shadow.appendChild(mount);
const prevOverflow = document.body ? document.body.style.overflow : '';
if (document.body) {
document.body.style.overflow = 'hidden';
}
(document.body || document.documentElement).appendChild(host);
const state = {
host,
shadow,
mount,
prevOverflow,
ctx,
view: 'loading-toc',
abortController: null,
bookMeta: null,
allChapters: [],
cachedCount: 0,
rangeMode: (ctx.type || ctx.pageType) === 'chapter' ? 'range' : 'all',
fromInput: '1',
toInput: '1',
validationError: '',
selectedChapters: [],
session: null,
scanProgress: { current: 0, total: 0, pct: 0, message: 'Đang kiểm tra chương...' },
scanSummary: null,
balance: normalizeBalance(null),
workProgress: { current: 0, total: 0, pct: 0, phase: 'unlock', message: '', subtext: '' },
insufficientResult: null,
priceMismatchResult: null,
skipPaidBuild: false,
failedChapters: [],
failSource: 'scan',
completionResult: null,
errorMessage: '',
canRetryToc: false,
busyClearingCache: false,
};
const onKeyDown = (ev) => {
if (ev.key === 'Escape' && modalState === state && !isBusyView(state.view)) {
closeModal();
}
};
state.onKeyDown = onKeyDown;
document.addEventListener('keydown', onKeyDown);
modalState = state;
NS.UiViews.render(state);
await NS.UiActions.loadBookAndToc(state);
}
function isBusyView(view) {
return view === 'loading-toc' || view === 'scan' || view === 'unlock' || view === 'unlocking' || view === 'building';
}
function isCurrentModal(state) {
return modalState === state;
}
NS.UiCore = {
isCurrentModal,
isBusyView,
closeModal,
clearBookCache,
fetchCurrentBalance,
normalizeBalance,
getFreeClickCount,
getOpenCount,
createDownloadSession,
getCurrentChapterOrdinal,
createProgressReporter,
formatErrorMessage,
isAbortError
};
NS.UI = { init, openModal, closeModal };
if (typeof globalThis === 'undefined' || !globalThis.__WNEPUB_TEST__) {
init();
}
})();
})();
