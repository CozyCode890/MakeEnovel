/*
 * core.js: lõi dùng chung cho mọi tính năng (đọc trang, map dòng <-> thời gian, trạng thái audio,
 * cài đặt, sự kiện). tools/build.py ghép file này với các module trong một hàm bao:
 *
 *   (function () { 'use strict'; var WN_META = {...}; var WN_SETTINGS = {...};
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

  // init(WN) trả về API của module (tuỳ chọn), lưu ở WN.modules[name].
  // opts.gate: các khoá cài đặt kiểu bool; module chạy khi ít nhất một khoá bật.
  // Mặc định là [name + '.enabled'].
  // opts.anyPage: chạy ngay ở mọi trang webnovel.vn (không cần trang chương hay trình phát audio).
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
    // @match khớp cả tài liệu không phải HTML (sitemap.xml, RSS...): bỏ qua.
    if (document.contentType && !/html/i.test(document.contentType)) return;
    window.__wnfix = window.__wnaudio = WN;
    WN.app = window.WNApp || null;
    runModules(true);
    if (!document.getElementById('chapter-c')) {
      // Trang chương đang khoá có thể chưa render #chapter-c; theo dõi để tự cài khi mở khoá tại chỗ.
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
      }
    });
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

  // Lớp 3 (Harmony Protocol): khi chương khoá được mở khoá tại chỗ (bởi người dùng, trang hoặc script khác),
  // tự cài đặt audio/highlight hoặc nạp lại token và dựng lại map dòng.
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

    // Đã cài sẵn: tránh đụng vào phiên đang nghe nếu autonext đã chuyển chương hoặc audio đã nạp xong.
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
    // Đăng ký trước mọi module: sang chương khác thì bỏ lượt chờ nạp của chương cũ, để lần
    // ensureLoaded() sau gọi loadAudio với token mới thay vì đợi stream cũ.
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

  // Chạy init của các module anyPage (anyPage = true) hoặc module trang chương (false), theo thứ tự
  // trong src/meta.json, mỗi module trong try/catch riêng.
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
      }
    });
  }

  // Ghi lại lúc trang bắt đầu và xong nạp stream, để không gọi loadAudio chồng lên nhau.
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

  // Bọc buildTTSMap đang dùng (của module highlight hoặc của trang) để báo 'mapbuilt'.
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
        // listener của 'error' ném lỗi thì chỉ ghi log, không gọi WN.error (tránh đệ quy vô hạn)
        if (name === 'error') record('error', 'event:error', [e]);
        else WN.error('event:' + name, e);
      }
    }
  };

  // fn({audio, playing, t, line}) được gọi mỗi khung hình (requestAnimationFrame) khi trang đang hiện.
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

  // Báo 'line' khi dòng đang đọc đổi. index = -1 khi audio chưa nạp.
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

  // Thứ tự: window.WNApp.settings (trong app) -> localStorage['wnfix.settings'] -> mặc định trong
  // settings/*.json. Giá trị sai kiểu hoặc ngoài khoảng thì bỏ qua, xét nguồn tiếp theo.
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

  // Ghi vào localStorage (dùng trên trình duyệt, ví dụ gõ trong console). Có tác dụng từ lần tải trang sau.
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
