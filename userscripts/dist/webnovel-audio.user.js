// ==UserScript==
// @name        Nghe Truyện: audio webnovel.vn
// @namespace   io.github.cozycode890.nghetruyen
// @version     0.2.2
// @description Sửa trình phát audio của webnovel.vn: chuyển chương liền mạch, tô sáng đúng dòng, tự cuộn, chạm dòng để nghe, menu tốc độ, nhớ vị trí, điều khiển trên màn hình khoá.
// @homepageURL https://github.com/CozyCode890/MakeEnovel
// @updateURL   https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-audio.user.js
// @downloadURL https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-audio.user.js
// @match       https://webnovel.vn/*
// @run-at      document-end
// @grant       none
// @inject-into page
// @noframes
// ==/UserScript==

/* Built by userscripts/tools/build.py — do not edit dist/ directly. */
(function () {
  'use strict';
  var WN_META = {"id": "webnovel-audio", "version": "0.2.2", "minApp": 1};
  var WN_SETTINGS = {"schema": 1, "id": "webnovel-audio", "items": [{"key": "autonext.enabled", "type": "bool", "default": true, "label": "Chuyển chương liền mạch", "help": "Hết chương thì phát tiếp chương sau ngay trên trang, không tải lại trang (cần bật \"Auto play & next\" trong bảng audio của trang). Nút Trước/Tiếp cũng chuyển như vậy. Chương chưa mở khoá thì dừng và báo, không tự mua."}, {"key": "highlight.enabled", "type": "bool", "default": true, "label": "Tô sáng đúng dòng đang đọc", "help": "Sửa lỗi tô sáng chạy trước giọng đọc một dòng."}, {"key": "recover.enabled", "type": "bool", "default": true, "label": "Tự nạp lại khi audio bị đứng", "help": "Audio đang phát mà không chạy tiếp thì nạp lại đúng chỗ đó, lấy token mới nếu cần."}, {"key": "recover.stallSeconds", "type": "int", "default": 10, "min": 5, "max": 60, "unit": "giây", "label": "Coi là bị đứng sau", "parent": "recover.enabled"}, {"key": "recover.rewind", "type": "bool", "default": true, "label": "Nghe lại từ đầu câu sau khi dừng", "help": "Bấm phát lại sau khi bị ngắt hoặc dừng lâu thì đọc lại từ đầu dòng đang đọc."}, {"key": "recover.rewindAfterSeconds", "type": "int", "default": 5, "min": 1, "max": 600, "unit": "giây", "label": "Dừng lâu hơn", "parent": "recover.rewind"}, {"key": "tapToListen.enabled", "type": "bool", "default": true, "label": "Chạm giữ dòng để nghe từ dòng đó", "help": "Chạm giữ ngắn vào một dòng thì audio nhảy tới đầu dòng đó."}, {"key": "tapToListen.holdMs", "type": "int", "default": 100, "min": 50, "max": 600, "unit": "ms", "label": "Thời gian chạm giữ", "parent": "tapToListen.enabled"}, {"key": "follow.enabled", "type": "bool", "default": true, "label": "Tự cuộn theo dòng đang đọc", "help": "Tự cuộn tay thì ngừng tự cuộn và hiện nút \"Về dòng đang đọc\"."}, {"key": "follow.position", "type": "int", "default": 33, "min": 10, "max": 60, "unit": "%", "label": "Vị trí dòng đang đọc (tính từ trên xuống)", "parent": "follow.enabled"}, {"key": "speed.enabled", "type": "bool", "default": true, "label": "Menu tốc độ kiểu YouTube", "help": "Số to, nút −/+, thanh kéo 0.5x–2.5x, nút chọn nhanh. Một tốc độ cho mọi truyện."}, {"key": "resume.enabled", "type": "bool", "default": true, "label": "Nhớ vị trí đang nghe", "help": "Mỗi truyện nhớ chương, giây và dòng đang nghe. Mở lại đúng chương thì cuộn tới dòng đó, bấm Phát là nghe tiếp."}, {"key": "mediasession.enabled", "type": "bool", "default": true, "label": "Điều khiển trên màn hình khoá (trong trình duyệt)", "help": "Hiện tên chương, tên truyện, Dòng x/y và ảnh bìa trên màn hình khoá và thông báo, có nút Phát/Dừng, Chương trước, Chương sau. Trong app Nghe Truyện thì app tự làm phần này."}, {"key": "hideAppBanner.enabled", "type": "bool", "default": true, "label": "Ẩn quảng cáo \"Tải ngay ứng dụng\"", "help": "Ẩn bảng quảng cáo app của trang nổi ở đáy màn hình trên điện thoại (che bảng nghe)."}]};
/*
* core.js: lõi dùng chung cho mọi tính năng (đọc trang, map dòng <-> thời gian, trạng thái audio,
* cài đặt, sự kiện). tools/build.py ghép file này với các module trong một hàm bao:
*
*   (function () {  var WN_META = {...}; var WN_SETTINGS = {...};
*     <core.js> <các module> WN.start(); })();
*
* Mỗi module gọi WN.define(tên, init): init(WN) chạy một lần khi trang chương đã có trình phát
* (module khai { anyPage: true } thì chạy ngay ở mọi trang), theo thứ tự trong src/meta.json, và chỉ
* khi cài đặt "<tên>.enabled" bật (xem settings/*.json).
* Interface của WN mô tả ở docs/core.md.
*
* Trang (tts.js) khai báo hàm và biến bằng `function x` / `var x` ở phạm vi toàn cục, nên chúng là
* thuộc tính của window: gán lại window.x thì các lời gọi tên trần của trang dùng bản mới.
*/
var WN = (function () {
var TAG = 'wnfix';
var LOAD_TIMEOUT = 20000;
var SETTINGS_KEY = 'wnfix.settings';
var listeners = {};
var defs = [];
var frameFns = [];
var logs = [];
var errors = [];
var started = false;
var installed = false;
var watchingLocked = false;
var refreshingUnlock = false;
var unlockObserver = null;
var onUnlockedListener = null;
var lastLine = -2;
var stored = readStoredSettings();
var schemaByKey = {};
((typeof WN_SETTINGS !== 'undefined' && WN_SETTINGS && WN_SETTINGS.items) || []).forEach(function (it) {
schemaByKey[it.key] = it;
});
var WN = {
version: typeof WN_META !== 'undefined' ? WN_META.version : 'dev',
modules: {},
logs: logs,
errors: errors,
app: null
};
var _rt = WN._rt = {
TAG: TAG, LOAD_TIMEOUT: LOAD_TIMEOUT, loadingSince: 0, loadWait: null,
loadCancel: null, seekGen: 0, chapterGen: 0, navigator_: null, autoScrollUntil: 0
};
/* ================= MODULE ================= */
WN.define = function (name, init, opts) {
defs.push({
name: name,
init: init,
gate: (opts && opts.gate) || [name + '.enabled'],
anyPage: !!(opts && opts.anyPage)
});
};
WN.start = function () {
if (started) return;
started = true;
if (window.__wnfix || window.__wnaudio) {
console.warn('[' + TAG + '] đã có một bản script khác đang chạy (tắt bản cũ "Webnovel Audio Fix"), bỏ qua');
return;
}
if (document.contentType && !/html/i.test(document.contentType)) return;
window.__wnfix = window.__wnaudio = WN;
WN.app = window.WNApp || null;
runModules(true);
if (!document.getElementById('chapter-c')) {
if (document.getElementById('click-to-show')) watchLockedChapter();
return; // phần còn lại chỉ chạy ở trang chương
}
waitFor(hasPlayerReady, 5000, function (ok) {
if (ok) {
install();
if (document.getElementById('click-to-show')) watchLockedChapter();
} else {
WN.log('core', 'trang không có trình phát audio, bỏ qua');
if (document.getElementById('click-to-show')) watchLockedChapter();
}});
};
function hasPlayerReady() {
return WN.audio() && typeof window.loadAudio === 'function' && typeof window.buildTTSMap === 'function' && window.jQuery;
}
function hasChapterContent() {
var c = document.getElementById('chapter-c');
return !!(c && (c.children.length > 0 || (c.textContent && c.textContent.trim().length > 0)));
}
function applyFetchedUnlockData(ch) {
if (!ch || !ch.token) return false;
var a = WN.audio();
if (a) a.setAttribute('data-token', ch.token);
if (ch.vars) {
Object.keys(ch.vars).forEach(function (k) { window[k] = ch.vars[k]; });
}
return true;
}
function cleanupLockedWatcher() {
watchingLocked = false;
if (unlockObserver) {
try { unlockObserver.disconnect(); } catch (e) { /* bỏ qua */ }
unlockObserver = null;
}
if (onUnlockedListener) {
document.removeEventListener('wn:chapter-unlocked', onUnlockedListener);
onUnlockedListener = null;
}
}
function finishUnlockCaseB() {
var content = WN.content();
if (content) {
delete content.dataset.wnfixBuilt;
delete content.dataset.wnfixHow;
delete content.dataset.wnfixFor;
}
window.loaded = false;
window.timelineData = [];
window.ttsMap = [];
window.currentActiveIndex = -1;
if (typeof window.buildTTSMap === 'function') {
try { window.buildTTSMap(); } catch (e) { WN.error('core', e); }
}
WN.emit('chapterchange', WN.chapter());
if (installed && !document.getElementById('click-to-show')) cleanupLockedWatcher();
refreshingUnlock = false;
}
function refreshAfterUnlock() {
if (refreshingUnlock) return;
if (document.getElementById('click-to-show')) return;
if (!installed) {
if (!document.getElementById('chapter-c')) return;
refreshingUnlock = true;
waitFor(hasPlayerReady, 8000, function (ok) {
if (!ok) {
refreshingUnlock = false;
WN.log('core', 'hết thời gian chờ trình phát sau mở khoá');
return;
}
var finishCaseA = function () {
install();
if (installed && !document.getElementById('click-to-show')) cleanupLockedWatcher();
refreshingUnlock = false;
};
if (WN.hasToken()) {
finishCaseA();
return;
}
WN.fetchChapter(location.href).then(function (ch) {
applyFetchedUnlockData(ch);
finishCaseA();
}, function (e) {
WN.warn('core', 'lấy token sau mở khoá lỗi', e);
finishCaseA();
});
});
return;
}
var an = WN.modules && WN.modules.autonext;
if (an && typeof an.state === 'function') {
try {
var st = an.state();
if (st && (st.busy || st.swaps > 0)) {
if (!document.getElementById('click-to-show')) cleanupLockedWatcher();
return;
}
} catch (e) { /* bỏ qua */ }
}
if (WN.hasToken() && WN.isLoaded() && WN.map().length) {
cleanupLockedWatcher();
return;
}
refreshingUnlock = true;
if (WN.hasToken()) {
finishUnlockCaseB();
return;
}
WN.fetchChapter(location.href).then(function (ch) {
applyFetchedUnlockData(ch);
finishUnlockCaseB();
}, function (e) {
WN.warn('core', 'lấy token sau mở khoá lỗi', e);
finishUnlockCaseB();
});
}
function watchLockedChapter() {
if (watchingLocked) return;
if (installed && !document.getElementById('click-to-show')) return;
watchingLocked = true;
onUnlockedListener = function () {
refreshAfterUnlock();
};
document.addEventListener('wn:chapter-unlocked', onUnlockedListener);
var root = document.body || document.documentElement;
if (typeof MutationObserver === 'function' && root) {
unlockObserver = new MutationObserver(function () {
if (document.getElementById('click-to-show')) return;
if (hasChapterContent()) refreshAfterUnlock();
});
unlockObserver.observe(root, { childList: true, subtree: true });
}
}
function install() {
if (installed) return;
installed = true;
var audio = WN.audio();
wrapLoadAudio();
WN.on('chapterchange', function () {
_rt.chapterGen++;
_rt.loadingSince = 0;
if (_rt.loadCancel) _rt.loadCancel(new Error('chapterchange'));
});
runModules(false);
wrapBuildMap();
['timeupdate', 'seeked', 'emptied', 'loadedmetadata', 'durationchange'].forEach(function (ev) {
audio.addEventListener(ev, function () {
if (ev === 'loadedmetadata') _rt.loadingSince = 0;
checkLine();
});
});
requestAnimationFrame(tick);
WN.log('core', 'v' + WN.version + ' đã cài' + (WN.app ? ' (trong app)' : ''));
WN.emit('ready', {});
}
function runModules(anyPage) {
defs.forEach(function (d) {
if (d.anyPage !== anyPage) return;
var on = d.gate.some(function (k) { return WN.setting(k) !== false; });
if (!on) {
WN.log('core', 'tắt: ' + d.name);
return;
}
try {
WN.modules[d.name] = d.init(WN) || {};
WN.log('core', 'bật: ' + d.name);
} catch (e) {
WN.error(d.name, e);
}});
}
function wrapLoadAudio() {
var orig = window.loadAudio;
window.loadAudio = function (onReady) {
_rt.loadingSince = Date.now();
WN.emit('loadstart', {});
return orig.call(this, function () {
_rt.loadingSince = 0;
WN.emit('streamready', {});
if (typeof onReady === 'function') return onReady.apply(this, arguments);
});
};
}
function wrapBuildMap() {
var orig = window.buildTTSMap;
window.buildTTSMap = function () {
var r = orig.apply(this, arguments);
lastLine = -2;
WN.emit('mapbuilt', { count: WN.lineCount() });
checkLine();
return r;
};
}
/* ================= SỰ KIỆN ================= */
WN.on = function (name, fn) {
(listeners[name] = listeners[name] || []).push(fn);
return function () { WN.off(name, fn); };
};
WN.off = function (name, fn) {
var l = listeners[name];
if (!l) return;
var i = l.indexOf(fn);
if (i >= 0) l.splice(i, 1);
};
WN.emit = function (name, data) {
var l = (listeners[name] || []).slice();
for (var i = 0; i < l.length; i++) {
try {
l[i](data || {});
} catch (e) {
if (name === 'error') record('error', 'event:error', [e]);
else WN.error('event:' + name, e);
}
}
};
WN.onFrame = function (fn) {
frameFns.push(fn);
return function () {
var i = frameFns.indexOf(fn);
if (i >= 0) frameFns.splice(i, 1);
};
};
function tick() {
requestAnimationFrame(tick);
var a = WN.audio();
if (!a) return;
checkLine();
var info = { audio: a, playing: !a.paused && !a.ended, t: a.currentTime, line: lastLine };
for (var i = 0; i < frameFns.length; i++) {
try {
frameFns[i](info);
} catch (e) {
WN.error('frame', e);
frameFns.splice(i--, 1);
}
}
}
function checkLine() {
var i = WN.isLoaded() ? WN.currentLine() : -1;
if (i === lastLine) return;
var prev = lastLine;
lastLine = i;
WN.emit('line', { index: i, prev: prev, count: WN.lineCount() });
}
/* ================= CÀI ĐẶT ================= */
function readStoredSettings() {
try {
var raw = localStorage.getItem(SETTINGS_KEY);
var o = raw ? JSON.parse(raw) : null;
return o && typeof o === 'object' ? o : {};
} catch (e) {
return {};
}
}
function validSetting(item, v) {
if (v === undefined || v === null) return false;
if (!item) return true;
if (item.type === 'bool') return typeof v === 'boolean';
if (item.type === 'int' || item.type === 'number') {
if (typeof v !== 'number' || !isFinite(v)) return false;
if (item.type === 'int' && Math.round(v) !== v) return false;
if (typeof item.min === 'number' && v < item.min) return false;
if (typeof item.max === 'number' && v > item.max) return false;
return true;
}
if (item.type === 'enum') {
return (item.options || []).some(function (o) { return o.value === v; });
}
if (item.type === 'string') return typeof v === 'string';
return true;
}
WN.setting = function (key) {
var item = schemaByKey[key];
var app = window.WNApp && window.WNApp.settings;
var sources = [app && typeof app === 'object' ? app : null, stored];
for (var i = 0; i < sources.length; i++) {
var s = sources[i];
if (s && Object.prototype.hasOwnProperty.call(s, key) && validSetting(item, s[key])) return s[key];
}
return item ? item.default : undefined;
};
WN.setSetting = function (key, value) {
stored = readStoredSettings();
if (value === undefined) delete stored[key];
else stored[key] = value;
WN.store.set(SETTINGS_KEY, stored);
};
/* ================= LƯU TRỮ, LOG ================= */
WN.store = {
get: function (key, def) {
try {
var raw = localStorage.getItem(key);
return raw == null ? def : JSON.parse(raw);
} catch (e) {
return def;
}
},
set: function (key, value) {
try {
localStorage.setItem(key, JSON.stringify(value));
return true;
} catch (e) {
WN.warn('store', 'ghi lỗi', key, e);
return false;
}
},
remove: function (key) {
try { localStorage.removeItem(key); } catch (e) { /* bỏ qua */ }
}
};
function record(level, tag, args) {
var parts = Array.prototype.slice.call(args);
var text = parts.map(function (x) {
if (x instanceof Error) return x.name + ': ' + x.message;
if (typeof x === 'object') {
try { return JSON.stringify(x); } catch (e) { return String(x); }
}
return String(x);
}).join(' ');
logs.push({ t: Date.now(), level: level, tag: tag, msg: text });
if (logs.length > 300) logs.shift();
var c = level === 'info' ? console.info : console.warn;
c.apply(console, ['[' + TAG + ':' + tag + ']'].concat(parts));
}
WN.log = function (tag) { record('info', tag, Array.prototype.slice.call(arguments, 1)); };
WN.warn = function (tag) { record('warn', tag, Array.prototype.slice.call(arguments, 1)); };
WN.error = function (tag, err) {
errors.push({ t: Date.now(), tag: tag, msg: err && err.stack ? String(err.stack) : String(err) });
if (errors.length > 50) errors.shift();
record('error', tag, Array.prototype.slice.call(arguments, 1));
WN.emit('error', { tag: tag, error: err });
};
/* ================= TRANG, CHƯƠNG ================= */
return WN;
})();
(function () {
var _rt = WN._rt;
var TAG = _rt.TAG;
var LOAD_TIMEOUT = _rt.LOAD_TIMEOUT;
WN.audio = function () { return document.getElementById('audio1'); };
WN.content = function () { return document.getElementById('chapter-c'); };
WN.chapter = function () {
var el = document.querySelector('.reader__chapter');
var title = el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
if (!title) title = String(document.title || '').split(' - ')[0].trim();
var og = document.querySelector('meta[property="og:image"]');
return {
storyId: toNum(window.story_id),
story: typeof window.sname === 'string' ? window.sname : '',
slug: typeof window.slug === 'string' ? window.slug : '',
number: toNum(window.cnumber),
chapId: toNum(window.chap_id),
title: title,
url: location.href,
cover: og && og.content ? og.content : ''
};
};
WN.navUrl = function (rel) {
var a = document.querySelector('.reader__actions a[rel="' + rel + '"]');
if (!a || a.hasAttribute('disabled')) return null;
var href = a.getAttribute('href');
if (!href || /^javascript:/i.test(href)) return null;
return new URL(href, location.href).href;
};
WN.autonextOn = function () {
var b = document.getElementById('autonext');
return !!b && b.getAttribute('aria-pressed') === 'true';
};
WN.setNavigator = function (fn) { _rt.navigator_ = fn; };
WN.go = function (dir, opts) {
if (_rt.navigator_) return _rt.navigator_(dir, opts || {});
var url = WN.navUrl(dir);
if (!url) {
WN.notify(dir === 'next' ? 'Đã hết chương.' : 'Không có chương trước.');
return false;
}
if (!WN.autonextOn()) {
location.href = url;
return true;
}
WN.fetchChapter(url).then(function (ch) {
if (ch.token) location.href = url;
else WN.notify('Chương đó chưa nghe được (có thể là chương VIP chưa mở khoá). Đã dừng, không tự mua.', 'error');
}, function (e) {
WN.warn('core', 'tải chương lỗi', e);
});
return true;
};
WN.fetchChapter = function (url, timeoutMs) {
var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || LOAD_TIMEOUT) : 0;
var opts = { credentials: 'include' };
if (ctrl) opts.signal = ctrl.signal;
return fetch(url, opts).then(function (res) {
if (!res.ok) throw new Error('HTTP ' + res.status);
return res.text().then(function (html) {
clearTimeout(timer);
var doc = new DOMParser().parseFromString(html, 'text/html');
var a = doc.getElementById('audio1');
var token = a && a.getAttribute('data-token');
return {
url: res.url || url,
doc: doc,
title: doc.title,
token: token && token !== 'false' ? token : null,
hasContent: !!doc.getElementById('chapter-c'),
vars: WN.readPageVars(doc)
};
});
}).catch(function (e) {
clearTimeout(timer);
throw e;
});
};
WN.readPageVars = function (doc) {
var vars = {};
var scripts = doc.querySelectorAll('script:not([src])');
for (var i = 0; i < scripts.length; i++) {
var s = scripts[i].textContent;
if (!/chap_id\s*=/.test(s)) continue;
var re = /\b(story_id|sname|slug|cnumber|chap_id)\s*=\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|-?\d+)/g;
var m;
while ((m = re.exec(s))) {
vars[m[1]] = /^-?\d+$/.test(m[2]) ? +m[2] : m[2].slice(1, -1).replace(/\\(.)/g, '$1');
}
break;
}
return vars;
};
/* ================= DÒNG <-> THỜI GIAN ================= */
WN.map = function () {
var m = window.ttsMap;
return Array.isArray(m) ? m : [];
};
WN.lineCount = function () { return WN.map().length; };
WN.lineAt = function (t, map) {
map = map || WN.map();
var n = map.length;
if (!n) return -1;
if (!(t > map[0].start)) return 0;
if (t >= map[n - 1].end) return n - 1;
var lo = 0;
var hi = n - 1;
while (lo <= hi) {
var mid = (lo + hi) >> 1;
if (map[mid].end <= t) lo = mid + 1;
else if (map[mid].start > t) hi = mid - 1;
else return mid;
}
return Math.max(0, Math.min(n - 1, lo));
};
WN.currentLine = function () {
var a = WN.audio();
return WN.lineAt(a ? a.currentTime : 0);
};
WN.lines = function () {
if (!WN.map().length && typeof window.buildTTSMap === 'function') {
try {
window.buildTTSMap();
} catch (e) {
WN.error('core', e);
}
}
return WN.map().map(function (m) { return m.el; });
};
WN.lineOf = function (node) {
if (!node) return -1;
var map = WN.map();
for (var i = 0; i < map.length; i++) {
var el = map[i].el;
if (el && (el === node || el.contains(node))) return i;
}
return -1;
};
/* ================= AUDIO ================= */
WN.hasToken = function () {
var a = WN.audio();
var t = a && a.getAttribute('data-token');
return !!t && t !== 'false';
};
WN.isLoaded = function () {
var a = WN.audio();
return !!(window.loaded && a && a.readyState >= 1 && isFinite(a.duration) && a.duration > 0);
};
WN.isLoading = function () {
return _rt.loadingSince > 0 && Date.now() - _rt.loadingSince < LOAD_TIMEOUT;
};
WN.ensureLoaded = function (timeoutMs) {
if (WN.isLoaded()) return Promise.resolve();
if (_rt.loadWait) return _rt.loadWait;
var a = WN.audio();
if (!a || typeof window.loadAudio !== 'function') return Promise.reject(new Error('noaudio'));
if (!WN.hasToken()) return Promise.reject(new Error('notoken'));
_rt.loadWait = new Promise(function (resolve, reject) {
var done = false;
var timer = setTimeout(function () {
_rt.loadingSince = 0; // lượt nạp treo: lần sau gọi loadAudio lại
finish(new Error('timeout'));
}, timeoutMs || LOAD_TIMEOUT);
function check() {
if (WN.isLoaded()) setTimeout(function () { finish(null); }, 0);
}
function finish(err) {
if (done) return;
done = true;
clearTimeout(timer);
a.removeEventListener('loadedmetadata', check);
a.removeEventListener('durationchange', check);
_rt.loadWait = null;
_rt.loadCancel = null;
if (err) reject(err);
else resolve();
}
_rt.loadCancel = finish;
a.addEventListener('loadedmetadata', check);
a.addEventListener('durationchange', check);
if (!WN.isLoading()) window.loadAudio(check);
check();
});
return _rt.loadWait;
};
WN.speed = function () {
var v = NaN;
var el = document.getElementById('speed');
if (el) v = parseFloat(el.value);
if (!(v > 0)) {
try { v = parseFloat(localStorage.getItem('tts_speed')); } catch (e) { v = NaN; }
}
return v > 0 ? v : 1;
};
WN.play = function () {
var a = WN.audio();
return WN.ensureLoaded().then(function () {
a.playbackRate = WN.speed();
return a.play();
}).then(function () {
WN.updatePlayButton();
return true;
}, function (err) {
WN.updatePlayButton();
if (err && err.name === 'NotAllowedError') WN.notify('Trình duyệt chặn tự phát. Bấm ▶ để nghe tiếp.');
else if (err && err.message === 'notoken') WN.notify('Chương này chưa nghe được (cần đăng nhập hội viên hoặc chương chưa mở khoá).');
else WN.warn('core', 'phát lỗi', err);
return false;
});
};
WN.pause = function () {
var a = WN.audio();
if (a && !a.paused) a.pause();
WN.updatePlayButton();
};
WN.seek = function (t) {
var a = WN.audio();
if (!WN.isLoaded() || !(t >= 0)) return false;
a.currentTime = Math.min(t, Math.max(0, a.duration - 0.25));
return true;
};
WN.seekToLine = function (target, opts) {
opts = opts || {};
var index = typeof target === 'number' ? target : WN.lineOf(target);
var m = WN.map()[index];
var anchor = firstText(m && m.el) || (target && target.nodeType ? target : null);
var gen = ++_rt.seekGen;
var chapter = _rt.chapterGen;
if (opts.user) WN.emit('userseek', { index: index });
return WN.ensureLoaded().then(function () {
if (gen !== _rt.seekGen || chapter !== _rt.chapterGen) return false;
var map = WN.map();
var i = anchor && anchor.isConnected ? WN.lineOf(anchor) : -1;
if (i < 0) i = index;
if (!(i >= 0 && i < map.length)) return false;
WN.seek(map[i].start + 0.01);
checkLine();
if (opts.play && WN.audio().paused) return WN.play();
return true;
}, function (err) {
if (err && err.message === 'notoken') WN.notify('Chương này chưa nghe được (cần đăng nhập hội viên hoặc chương chưa mở khoá).');
else if (!(err && err.message === 'chapterchange')) WN.warn('core', 'tua tới dòng lỗi', err);
return false;
});
};
WN.updatePlayButton = function () {
if (typeof window.updatePlayButton === 'function') {
try { window.updatePlayButton(); } catch (e) { /* bỏ qua */ }
}
};
/* ================= CUỘN, GIAO DIỆN ================= */
WN.followPosition = function () {
var p = WN.setting('follow.position');
return (typeof p === 'number' ? p : 33) / 100;
};
WN.scrollTo = function (y, smooth) {
var max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
y = Math.max(0, Math.min(max, y));
_rt.autoScrollUntil = Date.now() + (smooth ? 1000 : 150);
window.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' });
};
WN.isAutoScrolling = function () {
return Date.now() < _rt.autoScrollUntil;
};
WN.scrollToLine = function (i, smooth) {
var m = WN.map()[i];
if (!m || !m.el) return false;
var r = m.el.getBoundingClientRect();
WN.scrollTo(r.top + window.pageYOffset - window.innerHeight * WN.followPosition(), smooth);
return true;
};
WN.css = function (id, text) {
var elId = 'wnfix-css-' + id;
var s = document.getElementById(elId);
if (!s) {
s = document.createElement('style');
s.id = elId;
(document.head || document.documentElement).appendChild(s);
}
s.textContent = text;
return s;
};
WN.el = function (tag, className, text) {
var e = document.createElement(tag);
e.setAttribute('data-wnfix-ui', '');
if (className) e.className = className;
if (text != null) e.textContent = text;
return e;
};
WN.isUi = function (node) {
var e = node && (node.nodeType === 1 ? node : node.parentElement);
return !!(e && e.closest && e.closest('[data-wnfix-ui]'));
};
WN.notify = function (msg, type) {
WN.log('notify', msg);
if (typeof window.toast === 'function') {
try {
window.toast(type || 'warning', msg);
return;
} catch (e) { /* dùng hộp báo riêng bên dưới */ }
}
var box = WN.el('div', null, msg);
box.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:2147483647;padding:12px 16px;border-radius:8px;background:#222;color:#fff;font:14px/1.4 sans-serif;text-align:center';
document.body.appendChild(box);
setTimeout(function () { box.remove(); }, 6000);
};
/* ================= TIỆN ÍCH ================= */
function toNum(v) {
var n = typeof v === 'number' ? v : parseInt(v, 10);
return isFinite(n) ? n : null;
}
function firstText(el) {
if (!el) return null;
var w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
var n;
while ((n = w.nextNode())) {
if (n.textContent.trim()) return n;
}
return null;
}
function waitFor(cond, timeout, done) {
var t0 = Date.now();
(function poll() {
var ok = false;
try { ok = !!cond(); } catch (e) { ok = false; }
if (ok) return done(true);
if (Date.now() - t0 > timeout) return done(false);
setTimeout(poll, 100);
})();
}
WN.waitFor = waitFor;
})();
/*
* highlight.js: tô sáng đúng dòng đang đọc (từ webnovel-audio-fix.user.js 0.1.0).
*
* Lỗi của trang: server trả timeline gồm thời lượng (ms) của từng dòng. Trang chia nội dung thành dòng
* bằng cách cắt ở hai <br> liên tiếp, nhưng banner quảng cáo truyện (div.bastorypush) chèn vào giữa
* nội dung thay cho một <br>. Bộ chia của trang gặp thẻ div thì đặt lại bộ đếm <br>, nên gộp hai dòng
* làm một; từ chỗ banner trở đi tô sáng luôn đi trước một dòng.
* Ở đây: coi mọi thẻ khối là ranh giới dòng, chọn cách chia có số dòng khớp với timeline, không dựng
* lại lồng nhau khi đổi cỡ chữ, và tô sáng theo sự kiện 'line' của lõi (mỗi khung hình khi trang
* hiện, theo timeupdate khi tắt màn hình) thay vì chỉ theo timeupdate.
*
* Dựng dòng trước khi audio nạp (WN.lines()) được: khi đó chưa có timeline nên chia kiểu "coarse";
* lúc có timeline mà số dòng không khớp thì gỡ ra chia lại.
*/
WN.define('highlight', function (WN) {
var INLINE = { A: 1, ABBR: 1, B: 1, CITE: 1, CODE: 1, EM: 1, FONT: 1, I: 1, MARK: 1, Q: 1, S: 1, SMALL: 1, SPAN: 1, STRONG: 1, SUB: 1, SUP: 1, TIME: 1, U: 1 };
var origBuild = window.buildTTSMap;
var api = { last: null };
window.buildTTSMap = function () {
try {
buildMap();
} catch (e) {
WN.warn('highlight', 'dựng map lỗi, dùng bản gốc của trang', e);
origBuild();
}
};
var audio = WN.audio();
if (audio.readyState >= 1 && WN.map().length) window.buildTTSMap();
WN.on('line', function (e) { setActive(e.index); });
return api;
function buildMap() {
var content = WN.content();
if (!content) return;
var tl = Array.isArray(window.timelineData)
? window.timelineData.map(function (v) { return Math.max(0, parseInt(v, 10) || 0); })
: [];
clearActive();
window.currentActiveIndex = -1;
var lines, how;
if (content.querySelector('p > span[data-banquyen]')) {
lines = buildVipLines(content);
how = 'vip';
} else {
var r = buildNormalLines(content, tl.length);
lines = r.lines;
how = r.how;
}
var a = WN.audio();
var map = computeTimes(lines, tl, a && a.duration);
window.ttsMap = map.items;
api.last = { how: how, lines: lines.length, timeline: tl.length, timing: map.mode, scale: +map.scale.toFixed(4) };
if (tl.length && lines.length !== tl.length) WN.warn('highlight', 'số dòng không khớp timeline, chia theo độ dài chữ', api.last);
else WN.log('highlight', 'map', api.last);
}
function buildNormalLines(content, expected) {
if (content.dataset.wnfixBuilt === '1') {
var built = content.querySelectorAll('[data-wnfix-line]');
var reuse = built.length && (!expected || built.length === expected || content.dataset.wnfixFor === String(expected));
if (reuse) return { lines: slice(built), how: content.dataset.wnfixHow || 'cached' };
unwrapOwnLines(content);
}
unwrapPageLines(content);
var coarse = groupNodes(content, false);
var fine = groupNodes(content, true);
var groups, how;
if (!expected || coarse.length === expected) {
groups = coarse;
how = 'coarse';
} else if (fine.length === expected) {
groups = fine;
how = 'fine';
} else {
var useFine = Math.abs(fine.length - expected) < Math.abs(coarse.length - expected);
groups = useFine ? fine : coarse;
how = (useFine ? 'fine' : 'coarse') + '-mismatch';
}
var lines = groups.map(wrapGroup);
content.dataset.wnfixBuilt = '1';
content.dataset.wnfixHow = how;
content.dataset.wnfixFor = String(expected || 0);
return { lines: lines, how: how };
}
function buildVipLines(content) {
unwrapOwnLines(content);
var lines = [];
slice(content.querySelectorAll('p')).forEach(function (p) {
var spans = slice(p.children).filter(function (c) {
return c.tagName === 'SPAN' && c.hasAttribute('data-banquyen');
});
if (!spans.length) return;
var st = window.getComputedStyle(p);
if (st.display === 'flex' && st.flexDirection === 'column' && spans.length >= 2) {
var keyed = spans.map(function (s, i) {
return { el: s, order: parseInt(window.getComputedStyle(s).order, 10) || 0, i: i };
});
keyed.sort(function (a, b) { return a.order - b.order || a.i - b.i; });
spans = keyed.map(function (k) { return k.el; });
}
spans.forEach(function (s) {
if (!s.textContent.trim()) return;
s.classList.add('tts-line');
s.setAttribute('data-i', String(lines.length));
lines.push(s);
});
});
return lines;
}
function unwrapOwnLines(content) {
slice(content.querySelectorAll('[data-wnfix-line]')).reverse().forEach(function (el) {
el.classList.remove('tts-line', 'tts-active');
el.removeAttribute('data-i');
el.removeAttribute('data-wnfix-line');
if (el.hasAttribute('data-wnfix-wrap')) el.replaceWith.apply(el, slice(el.childNodes));
});
delete content.dataset.wnfixBuilt;
delete content.dataset.wnfixHow;
delete content.dataset.wnfixFor;
}
function unwrapPageLines(content) {
slice(content.querySelectorAll('span.tts-line')).reverse().forEach(function (sp) {
sp.replaceWith.apply(sp, slice(sp.childNodes));
});
}
function groupNodes(content, fine) {
var groups = [];
var cur = [];
var pending = [];
var br = 0;
function add(n) {
if (cur.length) cur = cur.concat(pending);
pending = [];
cur.push(n);
br = 0;
}
function flush() {
if (cur.length) groups.push(cur);
cur = [];
pending = [];
br = 0;
}
Array.prototype.forEach.call(content.childNodes, function (n) {
if (n.nodeType === 3) {
if (n.textContent.trim()) add(n);
else if (cur.length) pending.push(n);
return;
}
if (n.nodeType !== 1) return;
var tag = n.tagName;
if (tag === 'BR') {
if (!cur.length) return;
br++;
if (fine || br >= 2) flush();
else pending.push(n);
return;
}
if (INLINE[tag]) {
if (n.textContent.trim()) add(n);
else if (cur.length) pending.push(n);
return;
}
flush();
if (tag === 'P' && n.textContent.trim()) groups.push([n]);
});
flush();
return groups;
}
function wrapGroup(g, i) {
var el;
if (g.length === 1 && g[0].nodeType === 1 && g[0].tagName === 'P') {
el = g[0];
} else {
el = document.createElement('span');
el.setAttribute('data-wnfix-wrap', '');
g[0].parentNode.insertBefore(el, g[0]);
g.forEach(function (n) { el.appendChild(n); });
}
el.classList.add('tts-line');
el.setAttribute('data-i', String(i));
el.setAttribute('data-wnfix-line', '');
return el;
}
function computeTimes(lines, tl, duration) {
var n = lines.length;
var durs, mode;
if (n && tl.length === n) {
durs = tl.map(function (ms) { return ms / 1000; });
mode = 'timeline';
} else {
durs = lines.map(function (el) { return Math.max(1, el.textContent.trim().length) * 0.055; });
mode = 'chars';
}
var sum = durs.reduce(function (a, b) { return a + b; }, 0);
var scale = 1;
if (isFinite(duration) && duration > 0 && sum > 0) {
var r = duration / sum;
if (mode === 'chars' || (r > 0.9 && r < 1.1)) scale = r;
}
var items = [];
var t = 0;
for (var i = 0; i < n; i++) {
var d = durs[i] * scale;
items.push({ el: lines[i], start: t, end: t + d });
t += d;
}
return { items: items, mode: mode, scale: scale };
}
function setActive(idx) {
var map = WN.map();
var item = idx >= 0 ? map[idx] : null;
if (item && idx === window.currentActiveIndex && item.el.classList.contains('tts-active')) return;
clearActive();
window.currentActiveIndex = item ? idx : -1;
if (item) item.el.classList.add('tts-active');
}
function clearActive() {
var act = document.querySelectorAll('#chapter-c .tts-active');
for (var i = 0; i < act.length; i++) act[i].classList.remove('tts-active');
}
function slice(list) {
return Array.prototype.slice.call(list);
}});
/*
* autonext.js: chuyển chương liền mạch (từ webnovel-audio-fix.user.js 0.1.0).
*
* Lỗi của trang: khi hết chương trang bấm link chương sau, cả trang tải lại, rồi trang mới tự gọi
* play() mà không có thao tác người dùng nên trình duyệt chặn, nhất là khi tắt màn hình.
* Ở đây: tải ngầm trang chương sau (khoảng 60 giây trước khi hết), thay tiêu đề, nội dung, link
* trước/sau và token audio ngay trên trang đang mở, đổi URL bằng history.pushState rồi phát tiếp
* trên chính thẻ <audio> cũ. Nút Trước/Tiếp của bảng audio và WN.go() (màn hình khoá) cũng đi đường này.
* Chương sau chưa có token (thường là chương VIP chưa mở khoá) thì dừng và báo, không tự mua.
*/
WN.define('autonext', function (WN) {
var PREFETCH_BEFORE_END = 60; // giây trước khi hết chương thì tải ngầm chương sau
var PREFETCH_MAX_AGE = 5 * 60 * 1000; // bản tải sẵn quá 5 phút thì tải lại (token có thể hết hạn)
var busy = false;
var prefetch = null;
var swaps = 0;
var audio = WN.audio();
audio.onended = onEnded; // thay handler của trang (bấm link chương sau, tải lại trang)
audio.addEventListener('timeupdate', maybePrefetch);
window.addEventListener('click', onPanelNavClick, true);
window.addEventListener('popstate', function () {
if (swaps) location.reload();
});
WN.setNavigator(navigate);
return {
goTo: goTo,
state: function () { return { busy: busy, swaps: swaps, prefetch: prefetch ? prefetch.url : null }; }
};
function onEnded() {
WN.updatePlayButton();
if (!WN.autonextOn()) return;
var url = WN.navUrl('next');
if (!url) {
WN.notify('Đã hết chương.');
return;
}
goTo(url, { autoplay: true, auto: true });
}
function maybePrefetch() {
if (busy || !WN.autonextOn()) return;
if (!isFinite(audio.duration) || audio.duration - audio.currentTime > PREFETCH_BEFORE_END) return;
var url = WN.navUrl('next');
if (!url) return;
if (prefetch && prefetch.url === url && Date.now() - prefetch.at < PREFETCH_MAX_AGE) return;
prefetch = { url: url, at: Date.now(), promise: WN.fetchChapter(url) };
prefetch.promise.catch(function (e) { WN.warn('autonext', 'tải ngầm chương sau lỗi', e); });
}
function navigate(dir, opts) {
var url = WN.navUrl(dir);
if (!url) {
WN.notify(dir === 'next' ? 'Đã hết chương.' : 'Không có chương trước.');
return false;
}
if (busy) return true;
var autoplay = typeof opts.autoplay === 'boolean' ? opts.autoplay : !audio.paused || audio.ended;
goTo(url, { autoplay: autoplay, auto: false });
return true;
}
function onPanelNavClick(e) {
var t = e.target;
var btn = t && t.closest && t.closest('.reader-float-panel__btn[aria-label="Tiếp"], .reader-float-panel__btn[aria-label="Trước"]');
if (!btn) return;
var dir = btn.getAttribute('aria-label') === 'Tiếp' ? 'next' : 'prev';
if (!WN.navUrl(dir)) return; // để trang tự báo hết chương
e.preventDefault();
e.stopImmediatePropagation();
if (!busy) navigate(dir, {});
}
function reloadAllowed() {
return !WN.autonextOn();
}
function waitLoadIdle() {
return new Promise(function (resolve) {
WN.waitFor(function () { return !WN.isLoading(); }, 5000, function () { resolve(); });
});
}
function handleLockedChapter(url, opts) {
if (opts.auto) {
WN.notify('Chương sau chưa nghe được (có thể là chương VIP chưa mở khoá). Đã dừng, không tự mua.', 'error');
return;
}
if (!reloadAllowed()) {
WN.notify('Chương đó chưa nghe được (có thể là chương VIP chưa mở khoá). Không mở trang chương vì "Auto play & next" đang bật sẽ làm trang tự mua. Muốn mở khoá thì tắt công tắc đó rồi bấm lại.', 'error');
return;
}
location.href = url; // "Auto play & next" tắt: trang chương hiện cách mở khoá, không tự mua
}
function canTryUnlockBridge(ch) {
var bridge = window.__wnUnlock;
return !!(
ch &&
ch.doc &&
ch.doc.getElementById('click-to-show') &&
bridge &&
typeof bridge.unlockFreeUrl === 'function' &&
(!bridge.isAudioBridgeEnabled || bridge.isAudioBridgeEnabled())
);
}
function resolvePlayableChapter(ch, url, opts) {
if (ch && ch.token && ch.hasContent) return Promise.resolve(ch);
if (!canTryUnlockBridge(ch)) return Promise.resolve(null);
var unlockPromise;
try {
unlockPromise = Promise.resolve(window.__wnUnlock.unlockFreeUrl(url, { source: 'autonext', auto: !!opts.auto }));
} catch (e) {
WN.warn('autonext', 'cầu nối mở khoá lỗi', e);
return Promise.resolve(null);
}
return unlockPromise.then(function (res) {
if (!res || res.status !== 'unlocked') return null;
return WN.fetchChapter(url).then(function (ch2) {
return ch2 && ch2.token && ch2.hasContent ? ch2 : null;
}, function () {
return null;
});
}).then(null, function (err) {
WN.warn('autonext', 'cầu nối mở khoá lỗi', err);
return null;
});
}
function goTo(url, opts) {
if (busy) return;
busy = true;
var wasLoaded = !!window.loaded;
var p = prefetch && prefetch.url === url && Date.now() - prefetch.at < PREFETCH_MAX_AGE
? prefetch.promise.catch(function () { return null; })
: Promise.resolve(null);
p.then(function (ch) {
return ch && ch.token ? ch : WN.fetchChapter(url);
}).then(function (ch) {
return resolvePlayableChapter(ch, url, opts);
}).then(function (ch) {
if (!ch) {
handleLockedChapter(url, opts);
return;
}
return waitLoadIdle().then(function () {
applyChapter(ch);
WN.emit('chapterchange', WN.chapter());
if (opts.autoplay) return WN.play();
if (!wasLoaded) {
WN.updatePlayButton(); // chưa từng bấm Phát: không nạp audio, chờ người dùng
return;
}
return WN.ensureLoaded().then(function () { WN.updatePlayButton(); });
});
}).catch(function (e) {
if (reloadAllowed() && !opts.auto) {
WN.warn('autonext', 'chuyển chương liền mạch lỗi, tải lại trang', e);
location.href = url;
return;
}
WN.warn('autonext', 'chuyển chương liền mạch lỗi', e);
WN.notify('Không tải được chương ' + (opts.auto ? 'sau' : 'mới') + ' (mạng?). Đã dừng, bấm lại để thử.', 'error');
}).then(function () {
busy = false;
});
}
function applyChapter(ch) {
var doc = ch.doc;
['nav.breadcrumb', '.reader__chapter', '.word-count-container', 'p.storypush'].forEach(function (sel) {
var cur = document.querySelector(sel);
var nxt = doc.querySelector(sel);
if (cur && nxt) cur.replaceWith(document.adoptNode(nxt));
});
['prev', 'next'].forEach(function (rel) {
var curs = document.querySelectorAll('.reader__actions a[rel="' + rel + '"]');
var nxts = doc.querySelectorAll('.reader__actions a[rel="' + rel + '"]');
Array.prototype.forEach.call(curs, function (a, i) {
var b = nxts[i] || nxts[0];
if (!b) {
a.setAttribute('href', 'javascript:void(0)');
a.setAttribute('disabled', '');
return;
}
['href', 'disabled', 'title'].forEach(function (attr) {
if (b.hasAttribute(attr)) a.setAttribute(attr, b.getAttribute(attr));
else a.removeAttribute(attr);
});
});
});
var content = WN.content();
var nc = doc.getElementById('chapter-c');
content.replaceChildren.apply(content, Array.prototype.slice.call(nc.childNodes).map(function (n) {
return document.adoptNode(n);
}));
['class', 'style'].forEach(function (attr) {
if (nc.hasAttribute(attr)) content.setAttribute(attr, nc.getAttribute(attr));
else content.removeAttribute(attr);
});
delete content.dataset.wnfixBuilt;
delete content.dataset.wnfixHow;
delete content.dataset.wnfixFor;
Array.prototype.forEach.call(document.querySelectorAll('style'), function (s) {
if (s.textContent.indexOf('data-banquyen') !== -1) s.remove();
});
Array.prototype.forEach.call(doc.querySelectorAll('style'), function (s) {
if (s.textContent.indexOf('data-banquyen') !== -1) document.head.appendChild(document.adoptNode(s));
});
Object.keys(ch.vars).forEach(function (k) { window[k] = ch.vars[k]; });
document.title = ch.title;
history.pushState({ wnfix: true }, '', ch.url);
swaps++;
prefetch = null;
window.loaded = false;
window.timelineData = [];
window.ttsMap = [];
window.currentActiveIndex = -1;
audio.setAttribute('data-token', ch.token);
var header = document.querySelector('.reader__header');
if (header) WN.scrollTo(header.getBoundingClientRect().top + window.pageYOffset, false);
}});
/*
* follow.js: tự cuộn mượt theo dòng đang đọc và hiện nút "Về dòng đang đọc" khi người dùng tự cuộn.
*
* Thay vòng smoothAutoScroll của trang (chỉ dừng 3 giây khi chạm rồi tự bật lại): tắt hẳn vòng gốc,
* dùng WN.onFrame để nội suy theo tiến độ đọc trong từng dòng, và giữ trạng thái ngừng theo dõi cho
* đến khi người dùng bấm nút, chọn nghe dòng khác hoặc chuyển chương.
*/
WN.define('follow', function (WN) {
var TOUCH_MOVE_PX = 10;
var MIN_DIFF_PX = 0.5;
var SNAP_SCREENS = 3;
var MAX_DT_MS = 100;
var SMOOTH_HANDOFF_MS = 600;
var LABEL_UP = '↑ Về dòng đang đọc';
var LABEL_DOWN = '↓ Về dòng đang đọc';
var SCROLL_KEYS = {
PageUp: 1,
PageDown: 1,
ArrowUp: 1,
ArrowDown: 1,
Home: 1,
End: 1,
' ': 1
};
var following = true;
var lastFrameAt = 0;
var smoothUntil = 0;
var touchStart = null;
var passiveCapture = { passive: true, capture: true };
var passiveOnly = { passive: true };
window.smoothAutoScroll = function () {};
if (window.smoothScrollRAF) {
try {
cancelAnimationFrame(window.smoothScrollRAF);
} catch (e) { /* bỏ qua */ }
window.smoothScrollRAF = 0;
}
WN.css(
'follow',
'.wnfix-follow-btn{' +
'position:fixed;' +
'left:50%;' +
'bottom:96px;' +
'bottom:calc(96px + env(safe-area-inset-bottom));' +
'transform:translateX(-50%);' +
'z-index:2147483647;' +
'display:inline-flex;' +
'align-items:center;' +
'justify-content:center;' +
'box-sizing:border-box;' +
'min-width:44px;' +
'min-height:44px;' +
'max-width:calc(100vw - 32px);' +
'padding:10px 16px;' +
'border-radius:9999px;' +
'background:#212121;' +
'border:1px solid rgba(255,255,255,.35);' +
'color:#fff;' +
'font:700 14px/1.2 sans-serif;' +
'white-space:nowrap;' +
'box-shadow:0 4px 14px rgba(0,0,0,.45);' +
'cursor:pointer;' +
'user-select:none;' +
'-webkit-tap-highlight-color:transparent' +
'}' +
'.wnfix-follow-btn:active{opacity:.85}' +
'.wnfix-follow-btn[hidden]{display:none!important}'
);
var btn = WN.el('button', 'wnfix-follow-btn', LABEL_UP);
btn.type = 'button';
btn.hidden = true;
btn.setAttribute('aria-label', 'Về dòng đang đọc');
document.body.appendChild(btn);
btn.addEventListener('click', onButtonClick);
window.addEventListener('wheel', onWheel, passiveCapture);
window.addEventListener('touchstart', onTouchStart, passiveCapture);
window.addEventListener('touchmove', onTouchMove, passiveCapture);
window.addEventListener('touchend', onTouchEnd, passiveCapture);
window.addEventListener('touchcancel', onTouchEnd, passiveCapture);
window.addEventListener('keydown', onKeyDown, passiveCapture);
window.addEventListener('scroll', onScroll, passiveOnly);
WN.onFrame(onFrame);
WN.on('userseek', function () {
following = true;
smoothUntil = 0;
updateButton();
});
WN.on('chapterchange', function () {
following = true;
smoothUntil = 0;
touchStart = null;
updateButton();
});
WN.on('line', updateButton);
WN.on('mapbuilt', updateButton);
WN.on('streamready', updateButton);
WN.on('loadstart', updateButton);
return {
isFollowing: function () { return following; },
attach: attach,
detach: detach
};
function getNow() {
return window.performance && typeof performance.now === 'function' ? performance.now() : Date.now();
}
function onFrame(info) {
try {
var now = getNow();
var dt = lastFrameAt ? now - lastFrameAt : 16.7;
lastFrameAt = now;
if (dt < 0) dt = 0;
else if (dt > MAX_DT_MS) dt = MAX_DT_MS;
if (!following) {
if (!btn.hidden && (!WN.isLoaded() || !WN.lineCount())) btn.hidden = true;
return;
}
if (!info.playing || !WN.isLoaded()) return;
if (smoothUntil && Date.now() < smoothUntil) return;
smoothUntil = 0;
var map = WN.map();
var n = map.length;
if (!n) return;
var i = WN.lineAt(info.t, map);
if (i < 0) return;
var item = map[i];
if (!item || !item.el || !item.el.isConnected) return;
var dur = item.end - item.start;
var progress = dur > 0 ? (info.t - item.start) / dur : 0;
if (!isFinite(progress) || progress < 0) progress = 0;
else if (progress > 1) progress = 1;
var curY = window.pageYOffset;
var rect = item.el.getBoundingClientRect();
var topI = rect.top + curY;
var topNext = topI + rect.height;
if (i + 1 < n && map[i + 1] && map[i + 1].el && map[i + 1].el.isConnected) {
var nextTop = map[i + 1].el.getBoundingClientRect().top + curY;
if (nextTop >= topI) topNext = nextTop;
}
var vh = window.innerHeight || document.documentElement.clientHeight || 0;
var maxScroll = Math.max(0, document.documentElement.scrollHeight - vh);
var rawTarget = topI + (topNext - topI) * progress - vh * WN.followPosition();
var target = Math.max(0, Math.min(maxScroll, rawTarget));
if (!isFinite(target)) return;
var diff = target - curY;
if (Math.abs(diff) < MIN_DIFF_PX) return;
if (vh > 0 && Math.abs(diff) > SNAP_SCREENS * vh) {
WN.scrollTo(target, false);
return;
}
var k = 1 - Math.pow(0.92, dt / 16.7);
WN.scrollTo(curY + diff * k, false);
} catch (err) {
WN.error('follow', err);
}
}
function onButtonClick(e) {
try {
e.stopPropagation();
attach();
} catch (err) {
WN.error('follow', err);
}
}
function onWheel(e) {
try {
if (!WN.isLoaded()) return;
if (isIgnoredTarget(e.target)) return;
detach();
} catch (err) {
WN.error('follow', err);
}
}
function onTouchStart(e) {
try {
var list = e.touches && e.touches.length ? e.touches : e.changedTouches;
if (!list || list.length !== 1) {
touchStart = null;
return;
}
var t = list[0];
if (isIgnoredTarget(e.target) || isIgnoredTarget(t.target)) {
touchStart = null;
return;
}
touchStart = { id: t.identifier, y: t.clientY };
} catch (err) {
WN.error('follow', err);
}
}
function onTouchMove(e) {
try {
if (!touchStart) return;
var t = findTouch(e.touches, touchStart.id) || findTouch(e.changedTouches, touchStart.id);
if (!t) return;
if (Math.abs(t.clientY - touchStart.y) > TOUCH_MOVE_PX) {
touchStart = null;
if (WN.isLoaded()) detach();
}
} catch (err) {
WN.error('follow', err);
}
}
function onTouchEnd(e) {
try {
if (!touchStart) return;
if (!e.touches || !e.touches.length || !findTouch(e.touches, touchStart.id)) {
touchStart = null;
}
} catch (err) {
WN.error('follow', err);
}
}
function onKeyDown(e) {
try {
if (!WN.isLoaded()) return;
if (!SCROLL_KEYS[e.key]) return;
if (isIgnoredTarget(e.target) || isEditable(e.target)) return;
detach();
} catch (err) {
WN.error('follow', err);
}
}
function onScroll() {
try {
if (!following && !btn.hidden) {
placeButton();
updateButtonLabel();
}
} catch (err) {
WN.error('follow', err);
}
}
function attach() {
following = true;
updateButton();
var idx = WN.currentLine();
if (idx >= 0 && WN.scrollToLine(idx, true)) {
smoothUntil = Date.now() + SMOOTH_HANDOFF_MS;
} else {
smoothUntil = 0;
}
WN.log('follow', 'theo dõi lại', idx);
}
function detach() {
var wasFollowing = following;
following = false;
smoothUntil = 0;
if (wasFollowing) WN.log('follow', 'ngừng tự cuộn');
updateButton();
}
function shouldShowButton() {
return !following && WN.isLoaded() && WN.lineCount() > 0;
}
function updateButton() {
var show = shouldShowButton();
btn.hidden = !show;
if (show) {
placeButton();
updateButtonLabel();
}
}
function placeButton() {
var p = document.getElementById('panel-tts');
var bottom = '';
if (p && !p.classList.contains('tts-panel-hidden')) {
var card = p.querySelector('.reader-float-panel__card') || p;
var r = card.getBoundingClientRect();
var vh = window.innerHeight || 0;
if (r.height > 0 && r.top < vh && r.top > vh / 3) bottom = Math.round(vh - r.top + 12) + 'px';
}
if (btn.style.bottom !== bottom) btn.style.bottom = bottom;
}
function updateButtonLabel() {
var map = WN.map();
var idx = WN.currentLine();
var item = idx >= 0 ? map[idx] : null;
if (!item || !item.el || !item.el.isConnected) return;
var rect = item.el.getBoundingClientRect();
var vh = window.innerHeight || document.documentElement.clientHeight || 0;
var label = rect.top > vh * WN.followPosition() ? LABEL_DOWN : LABEL_UP;
if (btn.textContent !== label) btn.textContent = label;
}
function findTouch(list, id) {
if (!list) return null;
for (var i = 0; i < list.length; i++) {
if (list[i].identifier === id) return list[i];
}
return null;
}
function isIgnoredTarget(node) {
if (!node) return false;
if (WN.isUi(node)) return true;
var el = node.nodeType === 1 ? node : node.parentElement;
return !!(el && el.closest && el.closest('#panel-tts'));
}
function isEditable(node) {
var el = node && (node.nodeType === 1 ? node : node.parentElement);
if (!el) return false;
if (el.isContentEditable) return true;
var tag = el.tagName;
if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
return !!(el.closest && el.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'));
}});
(function () {
function formatShort(v) { return v.toFixed(1).replace(/\.0$/, '') + 'x'; }
function formatBig(v) { return v.toFixed(2) + 'x'; }
function formatChip(v) { return v.toFixed(2).replace(/0$/, '').replace(/\.0$/, '') + 'x'; }
function vibrateSnap() { try { if (navigator.vibrate) navigator.vibrate(10); } catch (e) {} }
function findExactMark(v, marks) {
for (var i = 0; i < marks.length; i++) { if (Math.abs(marks[i] - v) < 0.005) return marks[i]; }
return null;
}
function valueFromClientX(clientX, sliderTrack, minSpeed, maxSpeed, marks, clampRound) {
var rect = sliderTrack.getBoundingClientRect();
if (!rect.width) return minSpeed;
var pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
var raw = minSpeed + pct * (maxSpeed - minSpeed);
var best = null;
for (var i = 0; i < marks.length; i++) {
if (Math.abs(marks[i] - raw) < 0.035) { best = marks[i]; break; }
}
return best !== null ? best : clampRound(raw);
}
function bindStepHold(btn, stepOnce) {
var holdDelay = null, holdTimer = null, holdStart = 0, didHold = false;
function stopHold() {
if (holdDelay) { clearTimeout(holdDelay); holdDelay = null; }
if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
}
function tickHold() {
stepOnce();
var elapsed = Date.now() - holdStart;
var interval = elapsed > 2000 ? 60 : elapsed > 800 ? 110 : 180;
holdTimer = setTimeout(tickHold, interval);
}
btn.addEventListener('pointerdown', function (e) {
if (e.button && e.button !== 0) return;
e.preventDefault(); didHold = false; stopHold();
holdDelay = setTimeout(function () { didHold = true; holdStart = Date.now(); tickHold(); }, 350);
});
btn.addEventListener('pointerup', stopHold);
btn.addEventListener('pointercancel', stopHold);
btn.addEventListener('pointerleave', stopHold);
btn.addEventListener('click', function (e) {
e.stopPropagation(); stopHold();
if (didHold) { didHold = false; return; }
stepOnce();
});
}
function createStepButton(symbol, label, dir, getCurrent, apply, clampRound, step) {
var btn = WN.el('button', 'wnfix-spd-step', symbol);
btn.type = 'button';
btn.setAttribute('aria-label', label);
bindStepHold(btn, function () {
var next = clampRound(getCurrent() + dir * step);
if (next !== getCurrent()) { apply(next, true); vibrateSnap(); }
});
return btn;
}
function installCss() {
WN.css(
'speed',
'.wnfix-speed-hidden{display:none!important}' +
'.wnfix-speed-btn{' +
'display:inline-flex;align-items:center;justify-content:center;' +
'min-width:44px;min-height:44px;padding:0 12px;border-radius:8px;' +
'border:1px solid rgba(255,255,255,0.2);background:#212121;color:#ffffff;' +
'font-size:14px;font-weight:600;line-height:1;cursor:pointer;' +
'font-variant-numeric:tabular-nums;box-sizing:border-box;' +
'-webkit-tap-highlight-color:transparent' +
'}' +
'.wnfix-speed-btn:active{background:#333333}' +
'.wnfix-speed-overlay{' +
'position:fixed;top:0;right:0;bottom:0;left:0;z-index:2147483647;' +
'display:none;align-items:flex-end;justify-content:center;' +
'background:rgba(0,0,0,0.45);overscroll-behavior:contain;touch-action:none' +
'}' +
'.wnfix-speed-overlay.wnfix-speed-open{display:flex}' +
'.wnfix-speed-panel{' +
'width:100%;max-width:520px;box-sizing:border-box;' +
'background:#212121;color:#ffffff;border-radius:16px 16px 0 0;' +
'padding:16px 16px calc(16px + env(safe-area-inset-bottom));' +
'box-shadow:0 -4px 24px rgba(0,0,0,0.45);' +
'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;' +
'touch-action:none' +
'}' +
'.wnfix-speed-big{' +
'font-size:30px;font-weight:700;line-height:1.2;text-align:center;' +
'color:#ffffff;font-variant-numeric:tabular-nums' +
'}' +
'.wnfix-speed-rem{' +
'font-size:13px;line-height:1.4;text-align:center;margin-top:4px;' +
'color:rgba(255,255,255,0.6);font-variant-numeric:tabular-nums' +
'}' +
'.wnfix-speed-row{display:flex;align-items:center;margin-top:16px}' +
'.wnfix-speed-step{' +
'width:44px;height:44px;min-width:44px;min-height:44px;flex-shrink:0;' +
'border-radius:50%;border:none;padding:0;margin:0;' +
'background:rgba(255,255,255,0.12);color:#ffffff;' +
'font-size:24px;line-height:1;font-weight:400;cursor:pointer;' +
'display:inline-flex;align-items:center;justify-content:center;' +
'user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent' +
'}' +
'.wnfix-speed-step:active{background:rgba(255,255,255,0.24)}' +
'.wnfix-speed-step-limit{opacity:0.4}' +
'.wnfix-speed-slider{' +
'flex:1;height:44px;margin:0 14px;position:relative;' +
'display:flex;align-items:center;cursor:pointer;' +
'touch-action:none;user-select:none;-webkit-user-select:none' +
'}' +
'.wnfix-speed-track{' +
'width:100%;height:4px;border-radius:2px;position:relative;' +
'background:rgba(255,255,255,0.25);pointer-events:none' +
'}' +
'.wnfix-speed-fill{' +
'position:absolute;left:0;top:0;height:4px;border-radius:2px;' +
'background:#ffffff;pointer-events:none' +
'}' +
'.wnfix-speed-thumb{' +
'position:absolute;top:50%;width:20px;height:20px;border-radius:50%;' +
'background:#ffffff;transform:translate(-50%,-50%);' +
'box-shadow:0 1px 4px rgba(0,0,0,0.45);pointer-events:none' +
'}' +
'.wnfix-speed-chips{' +
'position:relative;display:flex;flex-direction:row;align-items:flex-start;gap:8px;' +
'margin-top:16px;padding-bottom:2px;overflow-x:auto;' +
'scrollbar-width:none;-ms-overflow-style:none;' +
'touch-action:pan-x;overscroll-behavior-x:contain;-webkit-overflow-scrolling:touch' +
'}' +
'.wnfix-speed-chips::-webkit-scrollbar{display:none}' +
'.wnfix-speed-chip-wrap{display:flex;flex-direction:column;align-items:center;flex-shrink:0}' +
'.wnfix-speed-chip{' +
'min-width:58px;min-height:44px;padding:0 14px;border-radius:22px;border:none;' +
'background:rgba(255,255,255,0.12);color:#ffffff;' +
'font-size:15px;font-weight:500;line-height:1;cursor:pointer;' +
'display:inline-flex;align-items:center;justify-content:center;' +
'font-variant-numeric:tabular-nums;-webkit-tap-highlight-color:transparent' +
'}' +
'.wnfix-speed-chip:active{background:rgba(255,255,255,0.24)}' +
'.wnfix-speed-chip.wnfix-speed-chip-active{background:#ffffff;color:#111111;font-weight:600}' +
'.wnfix-speed-normal{' +
'font-size:11px;line-height:1.2;margin-top:4px;text-align:center;' +
'color:rgba(255,255,255,0.6);white-space:nowrap' +
'}'
);
}
function updateRemaining(remEl, current) {
if (!remEl) return;
var a = WN.audio();
if (!WN.isLoaded() || !a) { remEl.style.display = 'none'; return; }
var remSec = Math.max(0, a.duration - (a.currentTime || 0)) / current;
if (!isFinite(remSec)) { remEl.style.display = 'none'; return; }
remEl.textContent = remSec < 60
? 'Còn < 1 phút ở ' + formatBig(current)
: 'Còn ~' + Math.round(remSec / 60) + ' phút ở ' + formatBig(current);
remEl.style.display = '';
}
function scrollActiveChipIntoView(chipsWrapEl, chipItems, current) {
if (!chipsWrapEl) return;
for (var i = 0; i < chipItems.length; i++) {
if (Math.abs(chipItems[i].v - current) < 0.001) {
var wrap = chipItems[i].wrap;
chipsWrapEl.scrollLeft = Math.max(0, wrap.offsetLeft - (chipsWrapEl.clientWidth - wrap.offsetWidth) / 2);
return;
}
}
}
WN._speedUi = { formatShort: formatShort, formatBig: formatBig, formatChip: formatChip, vibrateSnap: vibrateSnap, findExactMark: findExactMark, valueFromClientX: valueFromClientX, createStepButton: createStepButton, installCss: installCss, updateRemaining: updateRemaining, scrollActiveChipIntoView: scrollActiveChipIntoView };
})();
/*
* speed.js: menu chỉnh tốc độ đọc kiểu YouTube (0.5x–2.5x, bước 0.05) và nhớ tốc độ chung cho mọi truyện.
*
* Trang gốc chỉ có 4 mức trong #speed (0.75, 1, 1.25, 1.5) và ghi thẳng $('#speed').val() vào
* localStorage.tts_speed qua saveSettings(). Nếu tts_speed chứa giá trị ngoài 4 mức này thì lần tải
* sau của trang sẽ lỗi playbackRate = NaN. Do đó:
* - Lưu tốc độ chính xác ở WN.store ('wnfix.speed') kèm giá trị gần nhất đã ghi vào tts_speed.
* - Thêm option tạm vào #speed để trang đọc được đúng tốc độ hiện tại (khi bấm Phát / nạp metadata).
* - Bọc saveSettings() để luôn giữ tts_speed nằm trong danh sách option gốc của trang.
*/
WN.define('speed', function (WN) {
var STORE_KEY = 'wnfix.speed';
var MIN = 0.5;
var MAX = 2.5;
var STEP = 0.05;
var SNAP_TOL = 0.05;
var HOLD_DELAY_MS = 400;
var HOLD_INTERVAL_MS = 120;
var DEFAULT_PAGE_VALUES = ['0.75', '1', '1.25', '1.5'];
var MARKS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5];
var selectEl = document.getElementById('speed');
var pageValues = readPageValues(selectEl);
var current = 1;
var lastSaved = null;
var btnEl = null;
var isOpen = false;
var overlayEl = null;
var panelEl = null;
var bigEl = null;
var remEl = null;
var minusBtn = null;
var plusBtn = null;
var sliderEl = null;
var fillEl = null;
var thumbEl = null;
var chipsWrapEl = null;
var chipItems = [];
var dragging = false;
var dragPointerId = null;
var dragValue = 1;
var snappedMark = null;
var activeHold = null;
installCss();
wrapSaveSettings();
if (selectEl) {
setupTriggerButton();
selectEl.addEventListener('change', onSelectChange);
}
var audioEl = WN.audio();
if (audioEl) {
audioEl.addEventListener('loadedmetadata', onAudioEvent);
audioEl.addEventListener('durationchange', onAudioEvent);
audioEl.addEventListener('timeupdate', onAudioTimeUpdate);
audioEl.addEventListener('emptied', onAudioEvent);
audioEl.addEventListener('play', onAudioPlay);
}
WN.on('chapterchange', function () {
if (isOpen) updateRemaining();
});
var initial = resolveInitialSpeed();
apply(initial, true);
WN.log('speed', 'khởi tạo', current);
return {
get: function () { return current; },
set: function (v) { apply(v, true); return current; },
open: open,
close: close,
nearest: nearest
};
/* ================= LƯU & ĐỒNG BỘ TỐC ĐỘ ================= */
function readPageValues(sel) {
var vals = [];
if (sel && sel.options) {
for (var i = 0; i < sel.options.length; i++) {
var opt = sel.options[i];
if (opt.classList && opt.classList.contains('wnfix-speed-opt')) continue;
var num = parseFloat(opt.value);
if (isFinite(num) && num > 0) vals.push(opt.value);
}
}
return vals.length ? vals : DEFAULT_PAGE_VALUES.slice();
}
function nearest(v) {
var num = parseFloat(v);
if (!isFinite(num)) num = current;
var best = pageValues[0];
var bestDiff = Math.abs(parseFloat(best) - num);
for (var i = 1; i < pageValues.length; i++) {
var diff = Math.abs(parseFloat(pageValues[i]) - num);
if (diff < bestDiff) {
bestDiff = diff;
best = pageValues[i];
}
}
return String(best);
}
function readPageSpeed() {
try {
return localStorage.getItem('tts_speed');
} catch (e) {
return null;
}
}
function writePageSpeed(val) {
try {
localStorage.setItem('tts_speed', val);
} catch (e) {
WN.warn('speed', 'ghi tts_speed lỗi', e);
}
}
function resolveInitialSpeed() {
var saved = WN.store.get(STORE_KEY, null);
var ts = readPageSpeed();
var tsEmpty = ts == null || String(ts).trim() === '';
var savedValid = !!(
saved &&
typeof saved === 'object' &&
typeof saved.v === 'number' &&
isFinite(saved.v) &&
saved.v > 0
);
if (savedValid && (tsEmpty || ts === saved.page)) {
return saved.v;
}
var tsNum = tsEmpty ? NaN : parseFloat(ts);
if (isFinite(tsNum) && tsNum > 0) {
return tsNum;
}
return WN.speed();
}
function clampRound(v) {
var n = parseFloat(v);
if (!isFinite(n)) n = current || 1;
n = Math.round(n * 100) / 100;
if (n < MIN) n = MIN;
if (n > MAX) n = MAX;
return n;
}
function apply(v, save) {
v = clampRound(v);
current = v;
syncSelect(v);
applyPlaybackRate(v);
if (save) {
var pageVal = nearest(v);
WN.store.set(STORE_KEY, { v: v, page: pageVal });
writePageSpeed(pageVal);
if (lastSaved !== null && Math.abs(lastSaved - v) >= 0.001) {
WN.log('speed', 'đổi tốc độ', v);
}
lastSaved = v;
}
updateButton();
updatePanel();
}
function syncSelect(v) {
if (!selectEl) return;
var valStr = String(+v.toFixed(2));
var matched = null;
var oldCustoms = [];
var opts = selectEl.options;
for (var i = 0; i < opts.length; i++) {
var opt = opts[i];
if (opt.classList && opt.classList.contains('wnfix-speed-opt')) {
oldCustoms.push(opt);
continue;
}
var num = parseFloat(opt.value);
if (isFinite(num) && Math.abs(num - v) < 0.001) {
matched = opt;
}
}
if (matched) {
for (var j = 0; j < oldCustoms.length; j++) oldCustoms[j].remove();
selectEl.value = matched.value;
return;
}
var keep = null;
for (var k = 0; k < oldCustoms.length; k++) {
if (!keep && oldCustoms[k].value === valStr) {
keep = oldCustoms[k];
} else {
oldCustoms[k].remove();
}
}
if (!keep) {
keep = WN.el('option', 'wnfix-speed-opt', valStr + 'x');
keep.value = valStr;
selectEl.appendChild(keep);
}
selectEl.value = keep.value;
}
function applyPlaybackRate(v) {
var a = WN.audio();
if (!a) return;
try {
a.playbackRate = v;
} catch (e) {
WN.warn('speed', 'đặt playbackRate lỗi', e);
}
}
function wrapSaveSettings() {
if (typeof window.saveSettings !== 'function') return;
var orig = window.saveSettings;
window.saveSettings = function () {
var r;
try {
r = orig.apply(this, arguments);
} finally {
writePageSpeed(nearest(current));
}
return r;
};
}
function onSelectChange() {
try {
var v = parseFloat(selectEl.value);
if (isFinite(v) && v > 0) apply(v, true);
} catch (e) {
WN.error('speed', e);
}
}
function onAudioEvent() {
try {
var a = WN.audio();
if (a && Math.abs(a.playbackRate - current) > 0.001) {
applyPlaybackRate(current);
}
if (isOpen) updateRemaining();
} catch (e) {
WN.error('speed', e);
}
}
function onAudioPlay() {
try {
if (!selectEl) applyPlaybackRate(current);
if (isOpen) updateRemaining();
} catch (e) {
WN.error('speed', e);
}
}
function onAudioTimeUpdate() {
try {
if (isOpen) updateRemaining();
} catch (e) {
WN.error('speed', e);
}
}
/* ================= NÚT MỞ BẢNG ================= */
function setupTriggerButton() {
selectEl.classList.add('wnfix-speed-hidden');
btnEl = WN.el('button', 'wnfix-speed-btn', formatShort(current));
btnEl.type = 'button';
btnEl.setAttribute('aria-label', 'Tốc độ đọc');
btnEl.setAttribute('aria-haspopup', 'dialog');
btnEl.addEventListener('click', function (e) {
try {
e.preventDefault();
e.stopPropagation();
open();
} catch (err) {
WN.error('speed', err);
}});
if (selectEl.parentNode) {
selectEl.parentNode.insertBefore(btnEl, selectEl.nextSibling);
}
}
function updateButton() {
if (btnEl) btnEl.textContent = formatShort(current);
}
var SUI = WN._speedUi;
var formatShort = SUI.formatShort, formatBig = SUI.formatBig, formatChip = SUI.formatChip;
var vibrateSnap = SUI.vibrateSnap, installCss = SUI.installCss;
function createStepButton(sym, lbl, dir) { return SUI.createStepButton(sym, lbl, dir, function () { return current; }, apply, clampRound, STEP); }
function findExactMark(v) { return SUI.findExactMark(v, MARKS); }
function valueFromClientX(x) { return SUI.valueFromClientX(x, sliderTrack, MIN_SPEED, MAX_SPEED, MARKS, clampRound); }
function ensurePanel() {
if (overlayEl) return;
overlayEl = WN.el('div', 'wnfix-speed-overlay');
overlayEl.addEventListener('click', function (e) {
try {
e.stopPropagation();
if (e.target === overlayEl) close();
} catch (err) {
WN.error('speed', err);
}});
panelEl = WN.el('div', 'wnfix-speed-panel');
panelEl.setAttribute('role', 'dialog');
panelEl.setAttribute('aria-modal', 'true');
panelEl.setAttribute('aria-label', 'Tốc độ đọc');
bigEl = WN.el('div', 'wnfix-speed-big', formatBig(current));
remEl = WN.el('div', 'wnfix-speed-rem');
var rowEl = WN.el('div', 'wnfix-speed-row');
minusBtn = createStepButton('\u2212', 'Giảm tốc độ', -1);
plusBtn = createStepButton('+', 'Tăng tốc độ', 1);
sliderEl = WN.el('div', 'wnfix-speed-slider');
sliderEl.setAttribute('role', 'slider');
sliderEl.setAttribute('tabindex', '0');
sliderEl.setAttribute('aria-label', 'Thanh chọn tốc độ');
sliderEl.setAttribute('aria-valuemin', String(MIN));
sliderEl.setAttribute('aria-valuemax', String(MAX));
var trackEl = WN.el('div', 'wnfix-speed-track');
fillEl = WN.el('div', 'wnfix-speed-fill');
thumbEl = WN.el('div', 'wnfix-speed-thumb');
trackEl.appendChild(fillEl);
trackEl.appendChild(thumbEl);
sliderEl.appendChild(trackEl);
bindSliderEvents();
rowEl.appendChild(minusBtn);
rowEl.appendChild(sliderEl);
rowEl.appendChild(plusBtn);
chipsWrapEl = WN.el('div', 'wnfix-speed-chips');
chipItems = [];
for (var i = 0; i < MARKS.length; i++) {
chipItems.push(createChip(MARKS[i]));
}
panelEl.appendChild(bigEl);
panelEl.appendChild(remEl);
panelEl.appendChild(rowEl);
panelEl.appendChild(chipsWrapEl);
overlayEl.appendChild(panelEl);
document.body.appendChild(overlayEl);
document.addEventListener('keydown', onDocumentKeyDown);
}
function createChip(val) {
var wrap = WN.el('div', 'wnfix-speed-chip-wrap');
var chip = WN.el('button', 'wnfix-speed-chip', formatChip(val));
chip.type = 'button';
chip.addEventListener('click', function (e) {
try {
e.preventDefault();
e.stopPropagation();
apply(val, true);
} catch (err) {
WN.error('speed', err);
}});
wrap.appendChild(chip);
if (val === 1) {
wrap.appendChild(WN.el('div', 'wnfix-speed-normal', 'Bình thường'));
}
chipsWrapEl.appendChild(wrap);
return { v: val, el: chip, wrap: wrap };
}
function bindSliderEvents() {
sliderEl.addEventListener('pointerdown', function (e) {
try {
if (e.pointerType === 'mouse' && e.button !== 0) return;
e.preventDefault();
dragging = true;
dragPointerId = e.pointerId;
snappedMark = findExactMark(current);
try { sliderEl.setPointerCapture(e.pointerId); } catch (err) { /* bỏ qua */ }
dragValue = valueFromClientX(e.clientX);
apply(dragValue, false);
} catch (err) {
WN.error('speed', err);
}});
sliderEl.addEventListener('pointermove', function (e) {
try {
if (!dragging || e.pointerId !== dragPointerId) return;
e.preventDefault();
var v = valueFromClientX(e.clientX);
if (v !== dragValue) {
dragValue = v;
apply(v, false);
}
} catch (err) {
WN.error('speed', err);
}});
function onSliderEnd(e) {
try {
if (!dragging) return;
if (e && e.pointerId != null && e.pointerId !== dragPointerId) return;
var pid = dragPointerId;
dragging = false;
dragPointerId = null;
snappedMark = null;
try {
if (pid != null && sliderEl.hasPointerCapture && sliderEl.hasPointerCapture(pid)) {
sliderEl.releasePointerCapture(pid);
}
} catch (err) { /* bỏ qua */ }
apply(dragValue, true);
} catch (err) {
WN.error('speed', err);
}
}
sliderEl.addEventListener('pointerup', onSliderEnd);
sliderEl.addEventListener('pointercancel', onSliderEnd);
sliderEl.addEventListener('lostpointercapture', onSliderEnd);
sliderEl.addEventListener('keydown', function (e) {
try {
if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
e.preventDefault();
apply(clampRound(current - STEP), true);
} else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
e.preventDefault();
apply(clampRound(current + STEP), true);
}
} catch (err) {
WN.error('speed', err);
}});
}
function onDocumentKeyDown(e) {
try {
if (!isOpen) return;
if (e.key === 'Escape' || e.keyCode === 27) {
e.preventDefault();
close();
}
} catch (err) {
WN.error('speed', err);
}
}
function open() {
ensurePanel();
if (overlayEl.nextSibling || overlayEl.parentNode !== document.body) document.body.appendChild(overlayEl);
isOpen = true;
updatePanel();
overlayEl.classList.add('wnfix-speed-open');
scrollActiveChipIntoView();
}
function close() {
if (activeHold) activeHold.stop(true);
if (dragging) {
dragging = false;
dragPointerId = null;
snappedMark = null;
apply(dragValue, true);
}
isOpen = false;
if (overlayEl) overlayEl.classList.remove('wnfix-speed-open');
}
function updatePanel() {
if (!panelEl) return;
bigEl.textContent = formatBig(current);
updateRemaining();
var pct = ((current - MIN) / (MAX - MIN)) * 100;
if (pct < 0) pct = 0;
if (pct > 100) pct = 100;
fillEl.style.width = pct + '%';
thumbEl.style.left = pct + '%';
sliderEl.setAttribute('aria-valuenow', String(current));
var atMin = current <= MIN + 0.001;
var atMax = current >= MAX - 0.001;
minusBtn.classList.toggle('wnfix-speed-step-limit', atMin);
minusBtn.setAttribute('aria-disabled', atMin ? 'true' : 'false');
plusBtn.classList.toggle('wnfix-speed-step-limit', atMax);
plusBtn.setAttribute('aria-disabled', atMax ? 'true' : 'false');
for (var i = 0; i < chipItems.length; i++) {
var item = chipItems[i];
var on = Math.abs(item.v - current) < 0.001;
item.el.classList.toggle('wnfix-speed-chip-active', on);
item.el.setAttribute('aria-pressed', on ? 'true' : 'false');
}
}
function updateRemaining() { SUI.updateRemaining(remEl, current); }
function scrollActiveChipIntoView() { SUI.scrollActiveChipIntoView(chipsWrapEl, chipItems, current); }
});
/*
* recover.js: tự phục hồi khi audio bị đứng và nghe lại từ đầu câu sau khi dừng lâu.
*
* Phần A (recover.enabled): theo dõi currentTime mỗi giây khi đang phát; quá stallSeconds giây
* không chạy tiếp hoặc thẻ audio báo lỗi thì kiểm token (lấy token mới nếu hỏng), nạp lại stream,
* tua lại đúng giây cũ rồi phát tiếp. Thử tối đa 3 lần (cách nhau 10s, 20s, 40s), hết thì báo
* người dùng; phát ổn định liên tục 30 giây thì đặt lại bộ đếm.
*
* Phần B (recover.rewind): khi dừng quá rewindAfterSeconds giây rồi bấm phát lại thì lùi về đầu
* dòng đang đọc (nếu đang ở sâu hơn 0.3 giây trong dòng) để khỏi mất đầu câu.
*/
WN.define('recover', function (WN) {
var CHECK_INTERVAL_MS = 1000;
var PROGRESS_EPS = 0.05;
var DEFAULT_STALL_SECONDS = 10;
var DEFAULT_REWIND_AFTER_SECONDS = 5;
var REWIND_THRESHOLD_SEC = 0.3;
var REWIND_OFFSET_SEC = 0.01;
var MAX_ATTEMPTS = 3;
var BACKOFF_MS = [10000, 20000, 40000];
var RESET_NORMAL_MS = 30000;
var FETCH_TIMEOUT_MS = 15000;
var OWN_PLAY_GUARD_MS = 500;
var audio = WN.audio();
var stallEnabled = WN.setting('recover.enabled') !== false;
var rewindEnabled = WN.setting('recover.rewind') !== false;
var attempts = 0;
var recovering = false;
var recoverPromise = null;
var gaveUp = false;
var pendingRetry = false;
var nextRetryAt = 0;
var savedTime = 0;
var lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : 0;
var lastProgressAt = Date.now();
var normalSince = 0;
var pausedAt = 0;
var chapterGen = 0;
var ownPlay = false;
var ownPlayTimer = 0;
var userPaused = false;
if (stallEnabled) {
setInterval(onTick, CHECK_INTERVAL_MS);
audio.addEventListener('error', onAudioError);
}
audio.addEventListener('play', onPlay);
audio.addEventListener('pause', onPause);
if (rewindEnabled) {
audio.addEventListener('emptied', onEmptied);
audio.addEventListener('ended', onEnded);
WN.on('userseek', function () {
pausedAt = 0;
});
}
WN.on('chapterchange', onChapterChange);
return {
state: getState,
recoverNow: recoverNow
};
function getStallSeconds() {
var v = WN.setting('recover.stallSeconds');
return typeof v === 'number' && isFinite(v) && v > 0 ? v : DEFAULT_STALL_SECONDS;
}
function getRewindAfterSeconds() {
var v = WN.setting('recover.rewindAfterSeconds');
return typeof v === 'number' && isFinite(v) && v > 0 ? v : DEFAULT_REWIND_AFTER_SECONDS;
}
function isAutonextBusy() {
var an = WN.modules && WN.modules.autonext;
if (!an || typeof an.state !== 'function') return false;
try {
var st = an.state();
return !!(st && st.busy);
} catch (e) {
return false;
}
}
function isPlaying() {
return !!(
WN.isLoaded() &&
audio &&
!audio.paused &&
!audio.ended &&
!WN.isLoading() &&
!isAutonextBusy() &&
!recovering
);
}
function getStalledFor() {
if (!stallEnabled || !isPlaying() || !lastProgressAt) return 0;
if (Math.abs((audio.currentTime || 0) - lastTime) > PROGRESS_EPS) return 0;
return Math.max(0, Math.round((Date.now() - lastProgressAt) / 100) / 10);
}
function getState() {
return {
stalledFor: getStalledFor(),
attempts: attempts,
recovering: recovering,
pausedAt: pausedAt
};
}
function onTick() {
try {
var now = Date.now();
var playing = isPlaying();
if (playing) {
var t = audio.currentTime || 0;
if (Math.abs(t - lastTime) > PROGRESS_EPS) {
lastTime = t;
lastProgressAt = now;
pendingRetry = false;
if (!normalSince) normalSince = now;
if (attempts > 0 && now - normalSince >= RESET_NORMAL_MS) {
attempts = 0;
nextRetryAt = 0;
WN.log('recover', 'phát ổn định 30s, đặt lại bộ đếm thử lại');
}
return;
}
if (now - lastProgressAt >= 2000) normalSince = 0;
if (!gaveUp && now - lastProgressAt >= getStallSeconds() * 1000) {
if (attempts >= MAX_ATTEMPTS) {
giveUp();
} else if (now >= nextRetryAt) {
triggerAutoRecover(t, 'stall');
}
}
return;
}
lastProgressAt = now;
lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : 0;
normalSince = 0;
if (pendingRetry && !gaveUp && !recovering && !WN.isLoading() && !isAutonextBusy() && now >= nextRetryAt) {
if (attempts >= MAX_ATTEMPTS) {
giveUp();
} else {
var target = WN.isLoaded() && audio.currentTime > 0 ? audio.currentTime : savedTime;
triggerAutoRecover(target, 'retry');
}
}
} catch (e) {
WN.error('recover', e);
}
}
function onAudioError() {
try {
if (!stallEnabled || recovering || gaveUp || WN.isLoading() || isAutonextBusy()) return;
if (!window.loaded || audio.paused || audio.ended) return;
var t = isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : savedTime;
if (attempts >= MAX_ATTEMPTS) {
giveUp();
return;
}
if (Date.now() < nextRetryAt) {
savedTime = t;
pendingRetry = true;
return;
}
triggerAutoRecover(t, 'error');
} catch (e) {
WN.error('recover', e);
}
}
function onPause() {
try {
if (recovering && !WN.isLoading()) userPaused = true;
if (stallEnabled && pendingRetry && !recovering && !WN.isLoading() && !isAutonextBusy()) {
pendingRetry = false;
}
if (!rewindEnabled) return;
if (audio.ended || recovering || WN.isLoading() || isAutonextBusy()) return;
pausedAt = Date.now();
} catch (e) {
WN.error('recover', e);
}
}
function onPlay() {
try {
if (recovering || ownPlay) {
clearOwnPlay();
return;
}
if (stallEnabled) {
if (gaveUp || pendingRetry) {
if (gaveUp) WN.log('recover', 'người dùng phát lại, bật lại tự phục hồi');
gaveUp = false;
attempts = 0;
nextRetryAt = 0;
pendingRetry = false;
}
lastProgressAt = Date.now();
lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : 0;
normalSince = 0;
}
if (rewindEnabled && pausedAt) {
var pausedMs = Date.now() - pausedAt;
pausedAt = 0;
if (pausedMs > getRewindAfterSeconds() * 1000 && WN.isLoaded()) {
var map = WN.map();
var i = WN.currentLine();
var item = i >= 0 ? map[i] : null;
if (item && audio.currentTime - item.start > REWIND_THRESHOLD_SEC) {
audio.currentTime = item.start + REWIND_OFFSET_SEC;
lastTime = audio.currentTime;
lastProgressAt = Date.now();
WN.log('recover', 'nghe lại từ đầu dòng ' + i + ' (dừng ' + Math.round(pausedMs / 1000) + 's)');
}
}
}
} catch (e) {
WN.error('recover', e);
}
}
function onEmptied() {
try {
pausedAt = 0;
} catch (e) {
WN.error('recover', e);
}
}
function onEnded() {
try {
pausedAt = 0;
} catch (e) {
WN.error('recover', e);
}
}
function onChapterChange() {
chapterGen++;
recovering = false;
recoverPromise = null;
userPaused = false;
attempts = 0;
gaveUp = false;
pendingRetry = false;
nextRetryAt = 0;
savedTime = 0;
lastTime = 0;
lastProgressAt = Date.now();
normalSince = 0;
pausedAt = 0;
clearOwnPlay();
}
function triggerAutoRecover(t, reason) {
if (recovering || gaveUp) return;
if (attempts >= MAX_ATTEMPTS) {
giveUp();
return;
}
var gen = chapterGen;
attempts++;
savedTime = typeof t === 'number' && isFinite(t) && t >= 0 ? t : 0;
pendingRetry = false;
normalSince = 0;
WN.log('recover', 'bắt đầu phục hồi (' + reason + ', lần ' + attempts + '/' + MAX_ATTEMPTS + ') tại ' + formatSec(savedTime));
doRecover(savedTime).then(function (ok) {
if (gen !== chapterGen) return;
if (userPaused) {
pendingRetry = false;
return;
}
var delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
if (ok) {
normalSince = Date.now();
nextRetryAt = Date.now() + delay;
pendingRetry = false;
} else if (attempts >= MAX_ATTEMPTS) {
giveUp();
} else {
nextRetryAt = Date.now() + delay;
pendingRetry = true;
WN.warn('recover', 'phục hồi thất bại (lần ' + attempts + '/' + MAX_ATTEMPTS + '), sẽ thử lại sau ' + (delay / 1000) + 's');
}});
}
function giveUp() {
if (gaveUp) return;
gaveUp = true;
pendingRetry = false;
WN.notify('Audio bị đứng, đã thử nạp lại 3 lần không được. Kiểm tra mạng rồi bấm ▶.', 'error');
}
function recoverNow() {
var t = audio && isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : 0;
return doRecover(t).then(function (ok) {
if (ok) {
gaveUp = false;
pendingRetry = false;
}
return ok;
});
}
function doRecover(t) {
if (recovering && recoverPromise) return recoverPromise;
var target = typeof t === 'number' && isFinite(t) && t >= 0 ? t : 0;
var gen = chapterGen;
recovering = true;
userPaused = false;
var p = ensureToken(gen).then(function () {
if (gen !== chapterGen) throw new Error('chapterchange');
if (userPaused) throw new Error('userpause');
window.loaded = false;
return WN.ensureLoaded();
}).then(function () {
if (gen !== chapterGen) throw new Error('chapterchange');
WN.seek(target);
if (userPaused) throw new Error('userpause');
ownPlay = true;
if (ownPlayTimer) {
clearTimeout(ownPlayTimer);
ownPlayTimer = 0;
}
return WN.play();
}).then(function (ok) {
if (gen !== chapterGen) {
clearOwnPlay();
return false;
}
if (!ok) {
clearOwnPlay();
WN.warn('recover', 'không phát lại được sau khi nạp stream');
return false;
}
if (ownPlay) armOwnPlayTimer();
lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : target;
lastProgressAt = Date.now();
WN.log('recover', 'đã phục hồi tại ' + formatSec(target));
return true;
}, function (err) {
clearOwnPlay();
if (err && (err.message === 'chapterchange' || err.message === 'userpause')) {
if (err.message === 'userpause') WN.log('recover', 'người dùng dừng, thôi phục hồi');
return false;
}
WN.warn('recover', 'phục hồi lỗi', err);
return false;
}).then(function (ok) {
if (recoverPromise === p) {
recovering = false;
recoverPromise = null;
}
return ok;
});
recoverPromise = p;
return p;
}
function ensureToken(gen) {
return checkToken().then(function (ok) {
if (gen !== chapterGen) throw new Error('chapterchange');
if (ok) return;
WN.log('recover', 'token không dùng được, đang lấy token mới');
return withTimeout(WN.fetchChapter(location.href), FETCH_TIMEOUT_MS).then(function (ch) {
if (gen !== chapterGen) throw new Error('chapterchange');
if (!ch || !ch.token) throw new Error('notoken');
audio.setAttribute('data-token', ch.token);
WN.log('recover', 'đã cập nhật token mới');
});
});
}
function checkToken() {
if (!WN.hasToken() || typeof window.getAudioUrl !== 'function') {
return Promise.resolve(false);
}
var url;
try {
url = window.getAudioUrl();
} catch (e) {
return Promise.resolve(false);
}
if (!url) return Promise.resolve(false);
var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
var opts = { cache: 'no-store' };
if (ctrl) opts.signal = ctrl.signal;
var p = fetch(url, opts).then(function (res) {
if (res.status !== 200) return false;
return res.text().then(function (text) {
return typeof text === 'string' && text.indexOf('#EXTM3U') !== -1;
});
});
return withTimeout(p, FETCH_TIMEOUT_MS, ctrl).catch(function () {
return false;
});
}
function withTimeout(promise, ms, ctrl) {
return new Promise(function (resolve, reject) {
var done = false;
var timer = setTimeout(function () {
if (done) return;
done = true;
if (ctrl) {
try { ctrl.abort(); } catch (e) { /* bỏ qua */ }
}
reject(new Error('timeout'));
}, ms);
promise.then(function (val) {
if (done) return;
done = true;
clearTimeout(timer);
resolve(val);
}, function (err) {
if (done) return;
done = true;
clearTimeout(timer);
reject(err);
});
});
}
function armOwnPlayTimer() {
if (ownPlayTimer) clearTimeout(ownPlayTimer);
ownPlayTimer = setTimeout(function () {
ownPlay = false;
ownPlayTimer = 0;
}, OWN_PLAY_GUARD_MS);
}
function clearOwnPlay() {
ownPlay = false;
if (ownPlayTimer) {
clearTimeout(ownPlayTimer);
ownPlayTimer = 0;
}
}
function formatSec(t) {
return (Math.round(t * 10) / 10) + 's';
}
}, { gate: ['recover.enabled', 'recover.rewind'] });
/*
* tap-to-listen.js: chạm giữ ngắn vào một dòng trong nội dung chương để nghe từ đầu dòng đó.
*
* Tránh kích hoạt nhầm khi người dùng đang cuộn, vừa chạm để dừng cú vuốt cuộn, di ngón tay,
* giữ lâu để bôi đen chữ, hoặc chạm vào link/nút/banner quảng cáo.
*/
WN.define('tapToListen', function (WN) {
var DEFAULT_HOLD_MS = 100;
var MAX_HOLD_MS = 1000;
var MAX_MOVE_PX = 10;
var MAX_SCROLL_PX = 2;
var SCROLL_COOLDOWN_MS = 250;
var FLASH_MS = 450;
var IGNORE_SEL = 'a, button, input, select, textarea, label, [role="button"], [onclick], [contenteditable], #panel-tts, .bastorypush, ins, iframe';
var INLINE_TAGS = {
ABBR: 1, B: 1, BR: 1, CITE: 1, CODE: 1, EM: 1, FONT: 1, I: 1,
MARK: 1, Q: 1, S: 1, SMALL: 1, SPAN: 1, STRONG: 1, SUB: 1, SUP: 1, TIME: 1, U: 1
};
var active = null;
var lastScrollAt = 0;
var flashEl = null;
var flashTimer = 0;
var passiveOpts = { passive: true };
WN.css(
'tapToListen',
'#chapter-c .tts-line{transition:background-color 0.2s ease}' +
'#chapter-c .wnfix-tap{background-color:rgba(255,213,79,0.35)!important;border-radius:3px;transition:background-color 0.2s ease}'
);
document.addEventListener('pointerdown', onPointerDown, passiveOpts);
document.addEventListener('pointermove', onPointerMove, passiveOpts);
document.addEventListener('pointerup', onPointerUp, passiveOpts);
document.addEventListener('pointercancel', onPointerCancel, passiveOpts);
window.addEventListener('scroll', onScroll, passiveOpts);
WN.on('chapterchange', function () {
active = null;
clearFlash();
});
return {
tapAt: function (node) {
return WN.seekToLine(node, { play: true, user: true });
}
};
function getHoldMs() {
var v = WN.setting('tapToListen.holdMs');
return typeof v === 'number' ? v : DEFAULT_HOLD_MS;
}
function onScroll() {
try {
if (WN.isAutoScrolling()) {
if (active) active.auto = true;
return;
}
lastScrollAt = Date.now();
active = null;
} catch (e) {
WN.error('tapToListen', e);
}
}
function onPointerDown(e) {
try {
if (!e.isPrimary) {
active = null;
return;
}
active = null;
if (e.pointerType === 'mouse' && e.button !== 0) return;
var now = Date.now();
if (now - lastScrollAt <= SCROLL_COOLDOWN_MS) return;
if (!isValidTarget(e.target)) return;
active = {
id: e.pointerId,
x: e.clientX,
y: e.clientY,
at: now,
scrollY: window.pageYOffset,
auto: WN.isAutoScrolling(),
target: e.target
};
} catch (err) {
WN.error('tapToListen', err);
}
}
function onPointerMove(e) {
try {
if (!active || e.pointerId !== active.id) return;
var dx = e.clientX - active.x;
var dy = e.clientY - active.y;
if (dx * dx + dy * dy > MAX_MOVE_PX * MAX_MOVE_PX) active = null;
} catch (err) {
WN.error('tapToListen', err);
}
}
function onPointerCancel(e) {
try {
if (active && e.pointerId === active.id) active = null;
} catch (err) {
WN.error('tapToListen', err);
}
}
function onPointerUp(e) {
try {
if (!active || !e.isPrimary || e.pointerId !== active.id) return;
if (e.pointerType === 'mouse' && e.button !== 0) return;
var st = active;
active = null;
var dur = Date.now() - st.at;
if (dur < getHoldMs() || dur > MAX_HOLD_MS) return;
var dx = e.clientX - st.x;
var dy = e.clientY - st.y;
if (dx * dx + dy * dy > MAX_MOVE_PX * MAX_MOVE_PX) return;
if (!st.auto && Math.abs(window.pageYOffset - st.scrollY) > MAX_SCROLL_PX) return;
if (hasSelection()) return;
WN.lines();
var node = nodeFromPoint(e.clientX, e.clientY, e.target, st.target);
var idx = WN.lineOf(node);
if (idx < 0) return;
var item = WN.map()[idx];
if (item && item.el) flashLine(item.el);
WN.log('tapToListen', 'dòng', idx);
WN.seekToLine(node, { play: true, user: true });
} catch (err) {
WN.error('tapToListen', err);
}
}
function isValidTarget(target) {
var content = WN.content();
if (!content || !target) return false;
var el = target.nodeType === 1 ? target : target.parentElement;
if (!el || !content.contains(el)) return false;
if (WN.isUi(el)) return false;
if (el.closest && el.closest(IGNORE_SEL)) return false;
for (var cur = el; cur && cur !== content; cur = cur.parentElement) {
if (
(cur.classList && cur.classList.contains('tts-line')) ||
cur.hasAttribute('data-wnfix-line') ||
cur.hasAttribute('data-banquyen')
) {
break;
}
var tag = cur.tagName;
if (tag !== 'P' && !INLINE_TAGS[tag]) return false;
}
return true;
}
function hasSelection() {
var sel = window.getSelection && window.getSelection();
if (!sel || sel.isCollapsed) return false;
return !!sel.toString().trim();
}
function nodeFromPoint(x, y, fallback, downTarget) {
var node = null;
if (typeof document.caretPositionFromPoint === 'function') {
var pos = document.caretPositionFromPoint(x, y);
if (pos && pos.offsetNode) node = pos.offsetNode;
}
if (!node && typeof document.caretRangeFromPoint === 'function') {
var range = document.caretRangeFromPoint(x, y);
if (range && range.startContainer) node = range.startContainer;
}
if (node && WN.lineOf(node) >= 0) return node;
if (fallback && WN.lineOf(fallback) >= 0) return fallback;
if (downTarget && WN.lineOf(downTarget) >= 0) return downTarget;
return node || fallback || downTarget;
}
function flashLine(el) {
clearFlash();
flashEl = el;
el.classList.add('wnfix-tap');
flashTimer = setTimeout(clearFlash, FLASH_MS);
}
function clearFlash() {
if (flashTimer) {
clearTimeout(flashTimer);
flashTimer = 0;
}
if (flashEl) {
flashEl.classList.remove('wnfix-tap');
flashEl = null;
}
}});
/*
* resume.js: nhớ vị trí đang nghe (chương, giây, dòng) theo từng truyện trong localStorage.
*
* Khi mở lại đúng chương đang nghe dở, cuộn tới dòng đã nhớ, đánh dấu dòng đó và chờ người dùng
* bấm Phát (không tự gọi play()). Khi audio nạp xong lần đầu thì tua tới vị trí đã nhớ (hoặc đầu
* dòng đó nếu bật recover.rewind). Dữ liệu dùng chung với app Android (danh sách "Đang nghe") nên
* giữ cố định khoá và cấu trúc trong localStorage['wnfix.resume'].
*/
WN.define('resume', function (WN) {
var STORAGE_KEY = 'wnfix.resume';
var SCHEMA_VERSION = 1;
var MAX_STORIES = 200;
var SAVE_INTERVAL_MS = 5000;
var MIN_RESTORE_SEC = 2;
var SCROLL_DELAY_MS = 300;
var audio = WN.audio();
var pending = null;
var markedEl = null;
var scrollTimer = 0;
var applyTimer = 0;
var lastSaveAt = 0;
WN.css(
'resume',
'#chapter-c .wnfix-resume-mark{border-left:3px solid #ffc107;padding-left:6px}'
);
if (audio) {
audio.addEventListener('timeupdate', onTimeUpdate);
audio.addEventListener('pause', onPause);
audio.addEventListener('ended', onEnded);
audio.addEventListener('loadedmetadata', onMediaReady);
audio.addEventListener('durationchange', onMediaReady);
}
window.addEventListener('pagehide', onPageHide);
document.addEventListener('visibilitychange', onVisibilityChange);
WN.on('streamready', onMediaReady);
WN.on('userseek', onUserSeek);
WN.on('chapterchange', onChapterChange);
initRestore();
return {
data: readData,
pending: function () { return pending; },
saveNow: saveNow
};
/* ================= ĐỌC / GHI DỮ LIỆU ================= */
function readData() {
var raw = WN.store.get(STORAGE_KEY, null);
if (
!raw ||
typeof raw !== 'object' ||
Array.isArray(raw) ||
raw.v !== SCHEMA_VERSION ||
!raw.stories ||
typeof raw.stories !== 'object' ||
Array.isArray(raw.stories)
) {
return { v: SCHEMA_VERSION, stories: {} };
}
return raw;
}
function storyKey(ch) {
if (!ch) return null;
if (typeof ch.storyId === 'number' && isFinite(ch.storyId)) return String(ch.storyId);
if (typeof ch.slug === 'string' && ch.slug) return ch.slug;
return null;
}
function pruneStories(stories) {
var keys = Object.keys(stories);
if (keys.length <= MAX_STORIES) return;
keys.sort(function (a, b) {
var ta = stories[a] && typeof stories[a].at === 'number' ? stories[a].at : 0;
var tb = stories[b] && typeof stories[b].at === 'number' ? stories[b].at : 0;
return ta - tb;
});
var excess = keys.length - MAX_STORIES;
for (var i = 0; i < excess; i++) {
delete stories[keys[i]];
}
}
function saveRecord(ch, time, line, lines) {
var key = storyKey(ch);
if (!key) return false;
var data = readData();
var t = typeof time === 'number' && isFinite(time) && time > 0 ? Math.round(time * 10) / 10 : 0;
var l = typeof line === 'number' && isFinite(line) && line >= 0 ? Math.floor(line) : 0;
var n = typeof lines === 'number' && isFinite(lines) && lines >= 0 ? Math.floor(lines) : 0;
data.stories[key] = {
storyId: ch.storyId,
slug: ch.slug || '',
story: ch.story || '',
chapter: ch.number,
chapId: ch.chapId,
title: ch.title || '',
url: ch.url || location.href,
time: t,
line: l,
lines: n,
cover: ch.cover || '',
at: Date.now()
};
pruneStories(data.stories);
var ok = WN.store.set(STORAGE_KEY, data);
if (ok) lastSaveAt = Date.now();
return ok;
}
function saveNow() {
if (pending || !audio || !WN.isLoaded()) return false;
var t = audio.ended && isFinite(audio.duration) && audio.duration > 0 ? audio.duration : audio.currentTime;
if (!(t > 0)) return false;
var line = WN.lineAt(t);
return saveRecord(WN.chapter(), t, line >= 0 ? line : 0, WN.lineCount());
}
/* ================= SỰ KIỆN GHI ================= */
function onTimeUpdate() {
try {
if (pending || !audio || !WN.isLoaded()) return;
if (audio.paused || audio.ended) return;
if (!(audio.currentTime > 0)) return;
if (Date.now() - lastSaveAt < SAVE_INTERVAL_MS) return;
saveNow();
} catch (e) {
WN.error('resume', e);
}
}
function onPause() {
try {
if (!audio || audio.ended) return;
saveNow();
} catch (e) {
WN.error('resume', e);
}
}
function onEnded() {
try {
if (pending || !audio) return;
var dur = audio.duration;
if (!isFinite(dur) || !(dur > 0)) return;
var line = WN.lineAt(dur);
saveRecord(WN.chapter(), dur, line >= 0 ? line : 0, WN.lineCount());
} catch (e) {
WN.error('resume', e);
}
}
function onPageHide() {
try {
saveNow();
} catch (e) {
WN.error('resume', e);
}
}
function onVisibilityChange() {
try {
if (document.visibilityState === 'hidden') saveNow();
} catch (e) {
WN.error('resume', e);
}
}
function onChapterChange(ch) {
if (scrollTimer) {
clearTimeout(scrollTimer);
scrollTimer = 0;
}
if (pending) {
WN.log('resume', 'huỷ khôi phục vì chuyển chương');
clearPending(true);
}
var info = ch && typeof ch === 'object' && (ch.storyId != null || ch.slug) ? ch : WN.chapter();
saveRecord(info, 0, 0, 0);
WN.log('resume', 'đổi chương', info.chapId || info.url);
}
/* ================= KHÔI PHỤC ================= */
function pathnameOf(url) {
if (!url || typeof url !== 'string') return '';
try {
var p = new URL(url, location.href).pathname;
return p.replace(/\/+$/, '') || '/';
} catch (e) {
return '';
}
}
function isSameChapter(rec, ch) {
if (!rec || !ch) return false;
if (rec.chapId != null && ch.chapId != null) return rec.chapId === ch.chapId;
var p1 = pathnameOf(rec.url);
var p2 = pathnameOf(ch.url);
return !!(p1 && p2 && p1 === p2);
}
function initRestore() {
var ch = WN.chapter();
var key = storyKey(ch);
if (!key) return;
var data = readData();
var rec = data.stories[key];
if (!rec || typeof rec !== 'object') return;
if (!isSameChapter(rec, ch)) return;
if (typeof rec.time !== 'number' || !isFinite(rec.time) || !(rec.time > MIN_RESTORE_SEC)) return;
pending = rec;
var lines = WN.lines();
var n = lines.length;
if (n > 0) {
var recLine = typeof rec.line === 'number' && isFinite(rec.line) && rec.line >= 0 ? Math.floor(rec.line) : 0;
var i = Math.min(recLine, n - 1);
markedEl = lines[i];
if (markedEl) markedEl.classList.add('wnfix-resume-mark');
scrollTimer = setTimeout(function () {
scrollTimer = 0;
try {
WN.scrollToLine(i, false);
} catch (e) {
WN.error('resume', e);
}
}, SCROLL_DELAY_MS);
WN.notify('Đang nghe dở ở dòng ' + (i + 1) + '/' + n + '. Bấm ▶ để nghe tiếp.', 'success');
WN.log('resume', 'chờ khôi phục dòng', i, 'giây', rec.time);
} else {
WN.log('resume', 'chờ khôi phục giây', rec.time);
}
if (WN.isLoaded()) applyPending();
}
function onMediaReady() {
try {
if (!pending) return;
if (applyTimer) return;
applyTimer = setTimeout(function () {
applyTimer = 0;
try {
applyPending();
} catch (e) {
WN.error('resume', e);
}
}, 0);
} catch (e) {
WN.error('resume', e);
}
}
function applyPending() {
if (!pending || !audio || !WN.isLoaded()) return;
var rec = pending;
var dur = audio.duration;
var target = rec.time;
if (WN.setting('recover.rewind') === true) {
var map = WN.map();
if (map.length) {
var idx = WN.lineAt(rec.time, map);
if (idx >= 0 && map[idx] && isFinite(map[idx].start)) {
target = map[idx].start + 0.01;
}
}
}
var skipped = !(isFinite(dur) && rec.time <= dur - 1 && target <= dur - 1);
clearPending(true);
if (!skipped) {
var ok = WN.seek(target);
WN.log('resume', 'tua khôi phục tới', Math.round(target * 10) / 10, 's', ok ? '' : '(không tua được)');
if (ok && audio.paused) WN.scrollToLine(WN.lineAt(target), false);
} else {
WN.log('resume', 'bỏ qua khôi phục vì quá gần cuối chương', target, dur);
}
}
function onUserSeek() {
if (scrollTimer) {
clearTimeout(scrollTimer);
scrollTimer = 0;
}
if (!pending) return;
WN.log('resume', 'huỷ khôi phục vì người dùng chọn dòng khác');
clearPending(true);
}
function clearPending(cancelScroll) {
pending = null;
if (applyTimer) {
clearTimeout(applyTimer);
applyTimer = 0;
}
if (cancelScroll && scrollTimer) {
clearTimeout(scrollTimer);
scrollTimer = 0;
}
clearMark();
}
function clearMark() {
if (markedEl) {
markedEl.classList.remove('wnfix-resume-mark');
markedEl = null;
}
var content = WN.content();
if (!content) return;
var marks = content.querySelectorAll('.wnfix-resume-mark');
for (var i = 0; i < marks.length; i++) {
marks[i].classList.remove('wnfix-resume-mark');
}
}});
/*
* mediasession.js: điều khiển phát trên màn hình khoá và thông báo của trình duyệt (Media Session API).
*
* Khi nghe bằng Firefox/Chrome trên điện thoại (không có app Nghe Truyện), màn hình khoá và thông báo
* hiện tên chương, "Dòng x/y · tên truyện" và ảnh bìa, với nút Phát/Dừng, Chương trước, Chương sau
* (không có thanh tua). Chuyển chương đi qua WN.go() để chuyển liền mạch và phát tiếp khi tắt màn hình.
*/
WN.define('mediasession', function (WN) {
if (WN.app) return {};
var ms = typeof navigator !== 'undefined' && navigator.mediaSession;
if (!ms || typeof window.MediaMetadata !== 'function') return {};
var audio = WN.audio();
var lastArtist = null;
var handlers = {
play: function () {
try {
WN.log('mediasession', 'play');
return WN.play();
} catch (e) {
WN.error('mediasession', e);
}
},
pause: function () {
try {
WN.log('mediasession', 'pause');
WN.pause();
} catch (e) {
WN.error('mediasession', e);
}
},
stop: function () {
try {
WN.log('mediasession', 'stop');
WN.pause();
} catch (e) {
WN.error('mediasession', e);
}
},
previoustrack: function () {
try {
WN.log('mediasession', 'previoustrack');
return WN.go('prev', { autoplay: true });
} catch (e) {
WN.error('mediasession', e);
}
},
nexttrack: function () {
try {
WN.log('mediasession', 'nexttrack');
return WN.go('next', { autoplay: true });
} catch (e) {
WN.error('mediasession', e);
}
}
};
bindAction('play', handlers.play);
bindAction('pause', handlers.pause);
bindAction('stop', handlers.stop);
bindAction('previoustrack', handlers.previoustrack);
bindAction('nexttrack', handlers.nexttrack);
bindAction('seekto', null);
bindAction('seekbackward', null);
bindAction('seekforward', null);
WN.on('line', function () { update(true); });
WN.on('mapbuilt', function () { update(false); });
WN.on('chapterchange', function () { update(false); });
if (audio) {
audio.addEventListener('play', onPlay);
audio.addEventListener('playing', onPlaying);
audio.addEventListener('pause', onPaused);
audio.addEventListener('ended', onPaused);
}
update(false);
if (audio && !audio.paused && !audio.ended) {
setPlaybackState('playing');
}
return {
update: function () { update(false); },
handlers: handlers
};
function bindAction(action, fn) {
if (typeof ms.setActionHandler !== 'function') return;
try {
ms.setActionHandler(action, fn);
} catch (e) {
}
}
function setPlaybackState(state) {
try {
ms.playbackState = state;
} catch (e) {
WN.error('mediasession', e);
}
}
function artworkType(url) {
var clean = String(url || '').split(/[?#]/)[0].toLowerCase();
if (/\.webp$/.test(clean)) return 'image/webp';
if (/\.png$/.test(clean)) return 'image/png';
return 'image/jpeg';
}
function update(onlyIfArtistChanged) {
try {
var c = WN.chapter();
var title = c.title || document.title || '';
var story = c.story || '';
var n = WN.lineCount();
var i = WN.isLoaded() ? WN.currentLine() : -1;
var artist = (n > 0 && i >= 0)
? ('Dòng ' + (i + 1) + '/' + n + (story ? ' · ' + story : ''))
: story;
if (onlyIfArtistChanged && artist === lastArtist) return;
lastArtist = artist;
var cover = c.cover ? String(c.cover).trim() : '';
var artwork = cover
? [{ src: cover, sizes: '512x512', type: artworkType(cover) }]
: [];
ms.metadata = new window.MediaMetadata({
title: title,
artist: artist,
album: story,
artwork: artwork
});
} catch (e) {
WN.error('mediasession', e);
}
}
function onPlay() {
try {
setPlaybackState('playing');
update(false);
} catch (e) {
WN.error('mediasession', e);
}
}
function onPlaying() {
try {
setPlaybackState('playing');
} catch (e) {
WN.error('mediasession', e);
}
}
function onPaused() {
try {
setPlaybackState('paused');
} catch (e) {
WN.error('mediasession', e);
}
}});
/*
* hide-app-banner.js: ẩn bảng quảng cáo "Tải ngay ứng dụng / Đọc truyện online" (#wnAppFloatBanner).
*
* mbapp.js của trang tạo bảng này trên điện thoại (mỗi phiên một lần), nổi ở đáy màn hình với z-index
* tối đa nên che bảng nghe audio. CSS của trang ép `#wnAppFloatBanner { display: block !important }` và
* thẻ <style> đó có thể nằm sau thẻ của script, nên ở đây dùng bộ chọn hai lần id (độ ưu tiên cao hơn
* mọi bộ chọn một id của trang, không phụ thuộc loại thẻ) để luôn thắng.
* Chạy ở mọi trang webnovel.vn (anyPage).
*/
WN.define('hideAppBanner', function (WN) {
WN.css('hideAppBanner', '#wnAppFloatBanner#wnAppFloatBanner{display:none!important}');
return {};
}, { anyPage: true });
  WN.start();
})();
