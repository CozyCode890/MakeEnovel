/*
 * main.js: tự bấm mở chương 0 Xu (đã mua hoặc miễn phí) trên webnovel.vn và cung cấp API
 * mở chương 0 Xu ở khung nền cho script nghe audio. Không bao giờ tự mua chương mất Xu.
 */

// Chỉ chạy ở cửa sổ chính để tránh tự kích hoạt lại bên trong iframe nền.
if (window.top !== window.self) return;
if (window.__wnFreeOpen) return;
// @match có thể khớp tài liệu không phải HTML (sitemap.xml, RSS...): bỏ qua.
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

// Thứ tự ưu tiên: WNApp.scriptSettings['webnovel-free-open'] -> WNApp.settings -> localStorage -> mặc định.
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

// Ghi ngay vào bộ nhớ đệm và localStorage để có hiệu lực tức thì không cần tải lại trang.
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

// Đọc trạng thái nút #click-to-show; chữ hiển thị ghi đè data-xu vì thuộc tính này hay bị cũ (vd data-xu="3.0" dù đã mua 0 Xu).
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

// Chỉ đọc trạng thái công tắc Tự động mở chương của trang, tuyệt đối không bấm hay sửa nó.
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

// Chờ tác vụ nền khác rảnh (hoặc hết maxWaitMs để không bao giờ treo vô hạn).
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
        }
      });
    });
    el.appendChild(disableBtn);
  }

  if (!hasAction) el.className += ' wnfree-toast-plain';
  parent.appendChild(el);
  toastEl = el;
  toastTimer = setTimeout(hideToast, 4000);
}

/* ================= TỰ MỞ TRỰC TIẾP TRÊN TRANG ================= */

