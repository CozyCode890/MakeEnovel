// ==UserScript==
// @name        Nghe Truyện: tự mở chương 0 Xu
// @namespace   io.github.cozycode890.nghetruyen
// @version     0.1.0
// @description Tự bấm mở các chương đã mua hoặc miễn phí (0 Xu) trên webnovel.vn mà không cần bật Tự động mở chương; không bao giờ tự mua chương mất Xu.
// @homepageURL https://github.com/CozyCode890/MakeEnovel
// @updateURL   https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-free-open.user.js
// @downloadURL https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-free-open.user.js
// @match       https://webnovel.vn/*
// @run-at      document-end
// @grant       none
// @inject-into page
// @noframes
// ==/UserScript==

/* Built by userscripts/tools/build.py — do not edit dist/ directly. */
(function () {
  'use strict';
  var WN_META = {"id": "webnovel-free-open", "version": "0.1.0", "minApp": 1};
  var WN_SETTINGS = {"schema": 1, "id": "webnovel-free-open", "items": [{"key": "enabled", "type": "bool", "default": true, "label": "Tự mở chương 0 Xu", "help": "Tự động bấm mở chương hiển thị 0 Xu (đã mua hoặc miễn phí), kể cả khi tắt công tắc Tự động mở chương của web. Không bao giờ tự mua chương mất Xu."}, {"key": "toast", "type": "bool", "default": true, "label": "Thông báo khi tự mở", "help": "Hiện thông báo nhỏ sau khi tự bấm mở chương 0 Xu.", "parent": "enabled"}, {"key": "audio.enabled", "type": "bool", "default": true, "label": "Hỗ trợ khi nghe Audio", "help": "Cho phép script nghe truyện tự mở chương 0 Xu kế tiếp khi chuyển chương hoặc Auto-Next.", "parent": "enabled"}]};
/*
* main.js: tự bấm mở chương 0 Xu (đã mua hoặc miễn phí) trên webnovel.vn và cung cấp API
* mở chương 0 Xu ở khung nền cho script nghe audio. Không bao giờ tự mua chương mất Xu.
*/
if (window.top !== window.self) return;
if (window.__wnFreeOpen) return;
if (document.contentType && !/html/i.test(document.contentType)) return;
var SETTINGS_KEY = 'wnfree.settings';
var UNLOCK_LOCK_ATTR = 'data-wn-unlock-lock';
var UNLOCK_IFRAME_ATTR = 'data-wn-unlock-iframe';
var UNLOCK_OWNER_ATTR = 'data-wn-unlock-owner';
var BG_BUSY_ATTR = 'data-wn-bg-busy';
var BG_BUSY_KEY = 'wn.harmony.bg_busy';
var OWNER = 'free-open';
var LOCK_TTL_MS = 15000;
var IFRAME_TIMEOUT_MS = 15000;
var MAIN_WATCH_TIMEOUT_MS = 12000;
var STYLE_ID = 'wnfree-style';
var FALLBACK_ITEMS = [
{ key: 'enabled', type: 'bool', default: true },
{ key: 'toast', type: 'bool', default: true },
{ key: 'audio.enabled', type: 'bool', default: true }
];
var schemaByKey = {};
var schemaItems = (typeof WN_SETTINGS !== 'undefined' && WN_SETTINGS && WN_SETTINGS.items) || FALLBACK_ITEMS;
for (var si = 0; si < schemaItems.length; si++) {
schemaByKey[schemaItems[si].key] = schemaItems[si];
}
var stored = readStoredSettings();
var attemptedUrls = {};
var mainInFlightUrl = '';
var mainCheckTimer = null;
var mainBgCancel = null;
var mainClickDelayTimer = null;
var lastKnownHref = location.href;
var queueHead = Promise.resolve();
var inFlightByUrl = {};
var toastEl = null;
var toastTimer = null;
/* ================= CÀI ĐẶT ================= */
function readStoredSettings() {
try {
var raw = localStorage.getItem(SETTINGS_KEY);
var obj = raw ? JSON.parse(raw) : null;
return obj && typeof obj === 'object' ? obj : {};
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
var opts = item.options || [];
for (var i = 0; i < opts.length; i++) {
if (opts[i].value === v) return true;
}
return false;
}
if (item.type === 'string') return typeof v === 'string';
return true;
}
function setting(key) {
var item = schemaByKey[key];
var app = window.WNApp || null;
var perScript = app && app.scriptSettings && app.scriptSettings['webnovel-free-open'];
var globalApp = app && app.settings;
var sources = [
perScript && typeof perScript === 'object' ? perScript : null,
globalApp && typeof globalApp === 'object' ? globalApp : null,
stored
];
for (var i = 0; i < sources.length; i++) {
var s = sources[i];
if (s && Object.prototype.hasOwnProperty.call(s, key) && validSetting(item, s[key])) {
return s[key];
}
}
return item ? item.default : undefined;
}
function setSetting(key, value) {
var next = readStoredSettings();
if (value === undefined) delete next[key];
else next[key] = value;
stored = next;
try {
localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
} catch (e) { /* bỏ qua nếu localStorage bị chặn */ }
}
function isEnabled() {
return !!setting('enabled');
}
function isAudioBridgeEnabled() {
return !!setting('enabled') && !!setting('audio.enabled');
}
/* ================= NHẬN DIỆN GIÁ XU & AN TOÀN ================= */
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
var text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
var requiresLogin = /đăng\s*nhập/i.test(text);
var xuCost = 0;
var priceKnown = false;
var rawAttr = btn.getAttribute ? btn.getAttribute('data-xu') : null;
if (rawAttr !== null && rawAttr !== '') {
var attrCost = parseFloat(String(rawAttr).trim().replace(',', '.'));
if (isFinite(attrCost) && attrCost >= 0) {
xuCost = attrCost;
priceKnown = true;
}
}
var match = text.match(/(\d+(?:[.,]\d+)?)\s*xu\b/i);
if (match) {
var textCost = parseFloat(match[1].replace(',', '.'));
if (isFinite(textCost) && textCost >= 0) {
xuCost = textCost;
priceKnown = true;
}
}
if (!priceKnown && /\(\s*0\s*đ\s*\)/i.test(text)) {
xuCost = 0;
priceKnown = true;
}
var isFreeClick = !requiresLogin && priceKnown && xuCost === 0;
return {
xuCost: xuCost,
priceKnown: priceKnown,
isFreeClick: isFreeClick,
requiresLogin: requiresLogin,
buttonText: text
};
}
function isVisible(el, doc) {
if (!el) return false;
var ownerDoc = doc || el.ownerDocument || document;
var win = (ownerDoc && ownerDoc.defaultView) || window;
var style = null;
try {
style = win.getComputedStyle(el);
if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
} catch (e) { /* bỏ qua */ }
if (el.offsetParent === null && (!style || style.position !== 'fixed')) {
return false;
}
return !!(el.getClientRects && el.getClientRects().length > 0);
}
function getBlockingKind(doc) {
if (!doc || !doc.querySelectorAll) return '';
var loginNodes = doc.querySelectorAll('#signin-form, #accounthold form');
for (var i = 0; i < loginNodes.length; i++) {
if (isVisible(loginNodes[i], doc)) return 'login';
}
var checkoutNodes = doc.querySelectorAll('#checkoutBox, .checkout');
for (var j = 0; j < checkoutNodes.length; j++) {
if (isVisible(checkoutNodes[j], doc)) return 'paid';
}
return '';
}
function hasBlockingUi(doc) {
return !!getBlockingKind(doc || document);
}
function isButtonReady(btn, doc) {
var d = doc || document;
return !!(btn && !btn.disabled && isVisible(btn, d) && !hasBlockingUi(d));
}
function isSiteAutoLoadOn() {
var el = document.getElementById('chapterAutoLoad');
if (!el) return false;
if (el.checked) return true;
if (el.getAttribute && el.getAttribute('aria-pressed') === 'true') return true;
if (el.classList && el.classList.contains('active')) return true;
return false;
}
function hasChapterContent(doc) {
var c = doc && doc.getElementById('chapter-c');
if (!c) return false;
if ((c.textContent || '').replace(/\s+/g, '').length > 0) return true;
return !!(c.children && c.children.length > 0);
}
/* ================= GIAO THỨC PHỐI HỢP 4 LỚP ================= */
function markUnlockIframe(iframe) {
if (!iframe) return;
iframe.setAttribute(UNLOCK_IFRAME_ATTR, '1');
iframe.setAttribute(UNLOCK_OWNER_ATTR, OWNER);
}
function claimUnlockLock(btn) {
if (!btn || !btn.getAttribute || !btn.setAttribute) return false;
var cur = btn.getAttribute(UNLOCK_LOCK_ATTR);
if (cur) {
var sep = cur.indexOf(':');
var lockOwner = sep !== -1 ? cur.slice(0, sep) : cur;
var ts = sep !== -1 ? parseInt(cur.slice(sep + 1), 10) : 0;
if (lockOwner && lockOwner !== OWNER && isFinite(ts) && (Date.now() - ts) < LOCK_TTL_MS) {
return false;
}
}
btn.setAttribute(UNLOCK_LOCK_ATTR, OWNER + ':' + Date.now());
var readback = btn.getAttribute(UNLOCK_LOCK_ATTR) || '';
return readback.indexOf(OWNER + ':') === 0;
}
function releaseUnlockLock(btn) {
if (!btn || !btn.getAttribute || !btn.removeAttribute) return;
var cur = btn.getAttribute(UNLOCK_LOCK_ATTR) || '';
if (cur.indexOf(OWNER + ':') === 0) {
btn.removeAttribute(UNLOCK_LOCK_ATTR);
}
}
function notifyChapterUnlocked(url) {
try {
var detail = JSON.stringify({
url: url || location.href,
owner: OWNER,
at: Date.now()
});
document.dispatchEvent(new CustomEvent('wn:chapter-unlocked', { detail: detail }));
} catch (e) { /* bỏ qua nếu trình duyệt không hỗ trợ CustomEvent */ }
}
function isBgBusy() {
try {
if (document.documentElement && document.documentElement.getAttribute(BG_BUSY_ATTR) === '1') {
return true;
}
} catch (e) { /* bỏ qua */ }
try {
var raw = localStorage.getItem(BG_BUSY_KEY);
if (!raw) return false;
var data = JSON.parse(raw);
var leases = data && typeof data === 'object' ? data.leases : null;
if (!leases || typeof leases !== 'object') return false;
var now = Date.now();
var keys = Object.keys(leases);
for (var i = 0; i < keys.length; i++) {
var entry = leases[keys[i]];
var exp = 0;
if (typeof entry === 'number') {
exp = entry;
} else if (entry && typeof entry === 'object') {
exp = entry.expiresAt || entry.expires || entry.until || ((entry.at && entry.ttl) ? (entry.at + entry.ttl) : 0);
}
if (typeof exp === 'number' && isFinite(exp) && exp > now) {
return true;
}
}
} catch (e2) { /* bỏ qua */ }
return false;
}
function waitForBgIdle(maxWaitMs, cb) {
if (!isBgBusy()) {
cb();
return function () {};
}
var finished = false;
var settleTimer = null;
var pollTimer = null;
var maxTimer = null;
function cleanup() {
if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
if (maxTimer) { clearTimeout(maxTimer); maxTimer = null; }
document.removeEventListener('wn:bg-busy-change', onSignal);
window.removeEventListener('storage', onStorage);
}
function done() {
if (finished) return;
finished = true;
cleanup();
cb();
}
function check() {
if (finished || settleTimer) return;
if (!isBgBusy()) {
settleTimer = setTimeout(done, 350);
}
}
function onSignal() {
check();
}
function onStorage(e) {
if (!e || !e.key || e.key === BG_BUSY_KEY) check();
}
document.addEventListener('wn:bg-busy-change', onSignal);
window.addEventListener('storage', onStorage);
pollTimer = setInterval(check, 350);
maxTimer = setTimeout(done, maxWaitMs);
return function cancel() {
if (finished) return;
finished = true;
cleanup();
};
}
/* ================= THÔNG BÁO NHỎ (TOAST) ================= */
function ensureToastStyle() {
if (document.getElementById(STYLE_ID)) return;
var head = document.head || document.documentElement;
if (!head) return;
var style = document.createElement('style');
style.id = STYLE_ID;
style.textContent =
'.wnfree-toast{' +
'position:fixed;' +
'left:50%;' +
'bottom:20px;' +
'bottom:calc(20px + env(safe-area-inset-bottom, 0px));' +
'transform:translateX(-50%);' +
'z-index:2147483000;' +
'display:inline-flex;' +
'align-items:center;' +
'gap:8px;' +
'box-sizing:border-box;' +
'max-width:calc(100vw - 24px);' +
'min-height:44px;' +
'padding:4px 8px 4px 14px;' +
'border-radius:9999px;' +
'background:#212121;' +
'border:1px solid rgba(255,255,255,.28);' +
'color:#fff;' +
'font:600 13px/1.3 sans-serif;' +
'box-shadow:0 4px 14px rgba(0,0,0,.45)' +
'}' +
'.wnfree-toast-plain{padding-right:14px}' +
'.wnfree-toast-text{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
'.wnfree-toast button{' +
'display:inline-flex;' +
'align-items:center;' +
'justify-content:center;' +
'min-width:44px;' +
'min-height:36px;' +
'padding:0 10px;' +
'border:0;' +
'border-radius:9999px;' +
'background:rgba(255,255,255,.16);' +
'color:#fff;' +
'font:700 12px/1 sans-serif;' +
'cursor:pointer;' +
'white-space:nowrap;' +
'-webkit-tap-highlight-color:transparent' +
'}' +
'.wnfree-toast button:active{opacity:.8}';
head.appendChild(style);
}
function hideToast() {
if (toastTimer) {
clearTimeout(toastTimer);
toastTimer = null;
}
if (toastEl && toastEl.parentNode) {
toastEl.parentNode.removeChild(toastEl);
}
toastEl = null;
}
function showToast(msg, opts) {
if (!setting('toast') && !(opts && opts.force)) return;
var parent = document.body || document.documentElement;
if (!parent) return;
ensureToastStyle();
hideToast();
var el = document.createElement('div');
el.className = 'wnfree-toast';
el.setAttribute('role', 'status');
el.setAttribute('aria-live', 'polite');
var span = document.createElement('span');
span.className = 'wnfree-toast-text';
span.textContent = msg;
el.appendChild(span);
var hasAction = false;
if (opts && opts.actionLabel && typeof opts.onAction === 'function') {
hasAction = true;
var customBtn = document.createElement('button');
customBtn.type = 'button';
customBtn.textContent = opts.actionLabel;
customBtn.addEventListener('click', function () {
hideToast();
opts.onAction();
});
el.appendChild(customBtn);
} else if (!window.WNApp && opts && opts.allowDisable) {
hasAction = true;
var disableBtn = document.createElement('button');
disableBtn.type = 'button';
disableBtn.textContent = 'Tắt';
disableBtn.addEventListener('click', function () {
setSetting('enabled', false);
showToast('Đã tắt tự mở 0 Xu', {
force: true,
actionLabel: 'Hoàn tác',
onAction: function () {
setSetting('enabled', true);
scheduleMainCheck(40);
}});
});
el.appendChild(disableBtn);
}
if (!hasAction) el.className += ' wnfree-toast-plain';
parent.appendChild(el);
toastEl = el;
toastTimer = setTimeout(hideToast, 4000);
}
/* ================= TỰ MỞ TRỰC TIẾP TRÊN TRANG ================= */
function cancelPendingMainAttempt() {
if (mainBgCancel) {
mainBgCancel();
mainBgCancel = null;
}
if (mainClickDelayTimer) {
clearTimeout(mainClickDelayTimer);
mainClickDelayTimer = null;
}
mainInFlightUrl = '';
}
function watchMainUnlock(targetUrl, btn) {
var done = false;
var obs = null;
var pollTimer = null;
var timeoutTimer = null;
function cleanup() {
if (obs) { obs.disconnect(); obs = null; }
if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
}
function finish(succeeded) {
if (done) return;
done = true;
cleanup();
if (mainInFlightUrl === targetUrl) mainInFlightUrl = '';
if (!succeeded) releaseUnlockLock(btn);
}
function check() {
if (done) return;
if (location.href !== targetUrl || hasBlockingUi(document)) {
finish(false);
return;
}
if (!document.getElementById('click-to-show') && hasChapterContent(document)) {
releaseUnlockLock(btn);
finish(true);
notifyChapterUnlocked(targetUrl);
showToast('Đã tự mở chương 0 Xu', { allowDisable: true });
}
}
if (typeof MutationObserver === 'function' && document.body) {
obs = new MutationObserver(check);
obs.observe(document.body, { childList: true, subtree: true });
}
pollTimer = setInterval(check, 250);
timeoutTimer = setTimeout(function () { finish(false); }, MAIN_WATCH_TIMEOUT_MS);
check();
}
function checkMainPage() {
if (!isEnabled()) return;
var targetUrl = location.href;
if (attemptedUrls[targetUrl] || mainInFlightUrl === targetUrl) return;
var btn = document.getElementById('click-to-show');
if (!isButtonReady(btn, document)) return;
var info = parseUnlockButton(btn);
if (info.requiresLogin || !info.isFreeClick) return;
cancelPendingMainAttempt();
mainInFlightUrl = targetUrl;
mainBgCancel = waitForBgIdle(1500, function () {
mainBgCancel = null;
if (location.href !== targetUrl || !isEnabled()) {
if (mainInFlightUrl === targetUrl) mainInFlightUrl = '';
return;
}
var delayMs = isSiteAutoLoadOn() ? 350 : 150;
mainClickDelayTimer = setTimeout(function () {
mainClickDelayTimer = null;
if (location.href !== targetUrl || !isEnabled() || attemptedUrls[targetUrl]) {
if (mainInFlightUrl === targetUrl) mainInFlightUrl = '';
return;
}
var liveBtn = document.getElementById('click-to-show');
if (!isButtonReady(liveBtn, document)) {
if (mainInFlightUrl === targetUrl) mainInFlightUrl = '';
return;
}
var liveInfo = parseUnlockButton(liveBtn);
if (liveInfo.requiresLogin || !liveInfo.isFreeClick) {
if (mainInFlightUrl === targetUrl) mainInFlightUrl = '';
return;
}
if (!claimUnlockLock(liveBtn)) {
if (mainInFlightUrl === targetUrl) mainInFlightUrl = '';
return;
}
attemptedUrls[targetUrl] = true;
liveBtn.click();
watchMainUnlock(targetUrl, liveBtn);
}, delayMs);
});
}
function scheduleMainCheck(delayMs) {
if (mainCheckTimer) clearTimeout(mainCheckTimer);
mainCheckTimer = setTimeout(function () {
mainCheckTimer = null;
checkMainPage();
}, typeof delayMs === 'number' ? delayMs : 60);
}
function startMainObserver() {
scheduleMainCheck(0);
if (typeof MutationObserver === 'function' && document.body) {
var bodyObs = new MutationObserver(function () {
if (location.href !== lastKnownHref) {
lastKnownHref = location.href;
cancelPendingMainAttempt();
}
scheduleMainCheck(60);
});
bodyObs.observe(document.body, { childList: true, subtree: true });
}
window.addEventListener('popstate', function () {
lastKnownHref = location.href;
cancelPendingMainAttempt();
scheduleMainCheck(60);
});
document.addEventListener('wn:chapterchange', function () {
lastKnownHref = location.href;
cancelPendingMainAttempt();
scheduleMainCheck(60);
});
}
/* ================= MỞ CHƯƠNG NỀN CHO AUDIO (IFRAME) ================= */
function normalizeUrl(rawUrl) {
try {
return new URL(String(rawUrl || ''), location.href).href;
} catch (e) {
return '';
}
}
function extractToastError(doc) {
if (!doc || !doc.querySelectorAll) return null;
var nodes = doc.querySelectorAll('.toast, .toast-message, .swal2-html-container, .swal2-title');
for (var i = 0; i < nodes.length; i++) {
if (!isVisible(nodes[i], doc)) continue;
var msg = (nodes[i].textContent || '').replace(/\s+/g, ' ').trim();
if (!msg) continue;
if (/đăng\s*nhập/i.test(msg)) return { status: 'login', message: msg };
if (/không\s*đủ\s*xu|nạp\s*xu|mua\s*chương|hết\s*xu/i.test(msg)) return { status: 'paid', message: msg };
}
return null;
}
function preflightCheck(url) {
if (typeof fetch !== 'function' || typeof DOMParser !== 'function') {
return Promise.resolve(null);
}
return fetch(url, { credentials: 'include' }).then(function (res) {
if (!res.ok) return null;
return res.text().then(function (html) {
var doc = new DOMParser().parseFromString(html, 'text/html');
var btn = doc.getElementById('click-to-show');
if (!btn && doc.getElementById('chapter-c')) {
return { status: 'unlocked', alreadyOpen: true, xuCost: 0 };
}
if (btn) {
var info = parseUnlockButton(btn);
if (info.requiresLogin) return { status: 'login', message: info.buttonText };
if (!info.isFreeClick) return { status: 'paid', xuCost: info.xuCost, message: info.buttonText };
} else if (doc.querySelector('#signin-form, #accounthold form')) {
return { status: 'login', message: 'Vui lòng đăng nhập để mở chương.' };
}
return null;
});
}).catch(function () {
return null;
});
}
function unlockViaIframe(url) {
return new Promise(function (resolve) {
var parent = document.body || document.documentElement;
if (!parent) {
resolve({ status: 'error', message: 'Trang chưa sẵn sàng.' });
return;
}
var iframe = document.createElement('iframe');
iframe.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:1024px;height:800px;opacity:0;pointer-events:none;border:0;';
iframe.setAttribute('aria-hidden', 'true');
iframe.setAttribute('tabindex', '-1');
markUnlockIframe(iframe);
var settled = false;
var clickedOnce = false;
var lockedBtn = null;
var watchObs = null;
var pollTimer = null;
var loadDelayTimer = null;
var overallTimer = null;
function stopWatchers() {
if (loadDelayTimer) { clearTimeout(loadDelayTimer); loadDelayTimer = null; }
if (watchObs) { watchObs.disconnect(); watchObs = null; }
if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}
function cleanup() {
stopWatchers();
if (overallTimer) { clearTimeout(overallTimer); overallTimer = null; }
iframe.removeEventListener('load', onLoad);
iframe.removeEventListener('error', onError);
releaseUnlockLock(lockedBtn);
lockedBtn = null;
if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
}
function finish(result) {
if (settled) return;
settled = true;
cleanup();
resolve(result);
}
function startWatch(liveDoc) {
stopWatchers();
function checkWatch() {
if (settled) return;
var blocking = getBlockingKind(liveDoc);
if (blocking === 'login') {
finish({ status: 'login', message: 'Vui lòng đăng nhập để mở chương.' });
return;
}
if (blocking === 'paid') {
finish({ status: 'paid', message: 'Chương yêu cầu Xu.' });
return;
}
var toastErr = extractToastError(liveDoc);
if (toastErr) {
finish(toastErr);
return;
}
if (!liveDoc.getElementById('click-to-show') && hasChapterContent(liveDoc)) {
notifyChapterUnlocked(url);
showToast('Đã tự mở chương 0 Xu kế tiếp', { allowDisable: true });
finish({ status: 'unlocked', xuCost: 0 });
}
}
var target = liveDoc.body || liveDoc.documentElement;
if (typeof MutationObserver === 'function' && target) {
watchObs = new MutationObserver(checkWatch);
watchObs.observe(target, { childList: true, subtree: true, characterData: true, attributes: true });
}
pollTimer = setInterval(checkWatch, 250);
checkWatch();
}
function inspectLiveDoc() {
loadDelayTimer = null;
if (settled) return;
var liveDoc = null;
try {
liveDoc = iframe.contentDocument || (iframe.contentWindow && iframe.contentWindow.document);
if (!liveDoc || !liveDoc.location || !liveDoc.location.href) liveDoc = null;
} catch (e) {
liveDoc = null;
}
if (!liveDoc) {
finish({ status: 'error', message: 'Không thể truy cập trang chương trong khung nền.' });
return;
}
var blocking = getBlockingKind(liveDoc);
if (blocking === 'login') {
finish({ status: 'login', message: 'Vui lòng đăng nhập để mở chương.' });
return;
}
if (blocking === 'paid') {
finish({ status: 'paid', message: 'Chương yêu cầu Xu.' });
return;
}
var btn = liveDoc.getElementById('click-to-show');
if (!btn) {
if (hasChapterContent(liveDoc)) {
notifyChapterUnlocked(url);
showToast('Đã tự mở chương 0 Xu kế tiếp', { allowDisable: true });
finish({ status: 'unlocked', xuCost: 0 });
return;
}
var toastErr = extractToastError(liveDoc);
if (toastErr) {
finish(toastErr);
return;
}
startWatch(liveDoc);
return;
}
var info = parseUnlockButton(btn);
if (info.requiresLogin) {
finish({ status: 'login', message: info.buttonText });
return;
}
if (!info.isFreeClick) {
finish({ status: 'paid', xuCost: info.xuCost, message: info.buttonText });
return;
}
if (clickedOnce) {
startWatch(liveDoc);
return;
}
if (!claimUnlockLock(btn)) {
startWatch(liveDoc);
return;
}
lockedBtn = btn;
clickedOnce = true;
btn.click();
startWatch(liveDoc);
}
function onLoad() {
if (settled) return;
stopWatchers();
loadDelayTimer = setTimeout(inspectLiveDoc, 350);
}
function onError() {
finish({ status: 'error', message: 'Lỗi tải khung nền.' });
}
iframe.addEventListener('load', onLoad);
iframe.addEventListener('error', onError);
overallTimer = setTimeout(function () {
finish({ status: 'timeout', message: 'Hết thời gian mở chương 0 Xu.' });
}, IFRAME_TIMEOUT_MS);
iframe.src = url;
parent.appendChild(iframe);
});
}
function runUnlockJob(url) {
if (!isAudioBridgeEnabled()) {
return Promise.resolve({ status: 'disabled', message: 'Tính năng hỗ trợ mở chương 0 Xu đang tắt.' });
}
return new Promise(function (resolve) {
waitForBgIdle(8000, function () {
if (!isAudioBridgeEnabled()) {
resolve({ status: 'disabled', message: 'Tính năng hỗ trợ mở chương 0 Xu đang tắt.' });
return;
}
preflightCheck(url).then(function (pre) {
if (pre) {
resolve(pre);
return;
}
unlockViaIframe(url).then(resolve);
});
});
});
}
function unlockFreeUrl(url, opts) {
void opts;
if (!isAudioBridgeEnabled()) {
return Promise.resolve({ status: 'disabled', message: 'Tính năng hỗ trợ mở chương 0 Xu đang tắt.' });
}
var normalized = normalizeUrl(url);
if (!normalized) {
return Promise.resolve({ status: 'error', message: 'URL không hợp lệ.' });
}
try {
if (new URL(normalized).origin !== location.origin) {
return Promise.resolve({ status: 'error', message: 'URL khác nguồn không được phép.' });
}
} catch (e) {
return Promise.resolve({ status: 'error', message: 'URL không hợp lệ.' });
}
if (inFlightByUrl[normalized]) {
return inFlightByUrl[normalized];
}
var taskPromise = queueHead.then(function () {
return runUnlockJob(normalized);
}, function () {
return runUnlockJob(normalized);
});
queueHead = taskPromise.then(function () {}, function () {});
inFlightByUrl[normalized] = taskPromise;
function clearInFlight() {
if (inFlightByUrl[normalized] === taskPromise) {
delete inFlightByUrl[normalized];
}
}
taskPromise.then(clearInFlight, clearInFlight);
return taskPromise;
}
window.addEventListener('storage', function (e) {
if (e && e.key === SETTINGS_KEY) {
stored = readStoredSettings();
scheduleMainCheck(40);
}});
window.__wnFreeOpen = window.__wnUnlock = {
version: '1',
isEnabled: isEnabled,
isAudioBridgeEnabled: isAudioBridgeEnabled,
parseUnlockButton: parseUnlockButton,
unlockFreeUrl: unlockFreeUrl,
setting: setting,
setSetting: setSetting
};
if (document.readyState === 'loading') {
document.addEventListener('DOMContentLoaded', startMainObserver);
} else {
startMainObserver();
}
})();
