(function () {
  'use strict';
  var _rt = WN._rt;
  var TAG = _rt.TAG;
  var LOAD_TIMEOUT = _rt.LOAD_TIMEOUT;

  WN.audio = function () { return document.getElementById('audio1'); };
  WN.content = function () { return document.getElementById('chapter-c'); };

  // Thông tin chương đang mở. Biến của trang: var story_id = 110,sname = '...',slug = '...',cnumber=2,chap_id=113270;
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

  // Link chương trước/sau ('prev' | 'next'), null nếu không có.
  WN.navUrl = function (rel) {
    var a = document.querySelector('.reader__actions a[rel="' + rel + '"]');
    if (!a || a.hasAttribute('disabled')) return null;
    var href = a.getAttribute('href');
    if (!href || /^javascript:/i.test(href)) return null;
    return new URL(href, location.href).href;
  };

  // Công tắc "Tự chuyển chương" của trang.
  WN.autonextOn = function () {
    var b = document.getElementById('autonext');
    return !!b && b.getAttribute('aria-pressed') === 'true';
  };

  // Module autonext đăng ký fn(dir, opts) để chuyển chương liền mạch; không có thì tải trang chương đó.
  WN.setNavigator = function (fn) { _rt.navigator_ = fn; };

  // dir: 'next' | 'prev'. opts.autoplay: phát luôn sau khi chuyển (mặc định: nếu đang phát).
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
    // "Auto play & next" bật: trang chương VIP chưa mở khoá vừa tải sẽ tự bật mở khoá (tự mua),
    // nên chỉ chuyển khi chương đó đã nghe được.
    WN.fetchChapter(url).then(function (ch) {
      if (ch.token) location.href = url;
      else WN.notify('Chương đó chưa nghe được (có thể là chương VIP chưa mở khoá). Đã dừng, không tự mua.', 'error');
    }, function (e) {
      WN.warn('core', 'tải chương lỗi', e);
    });
    return true;
  };

  // Tải trang chương (có cookie), trả {url, doc, title, token, hasContent, vars}.
  // token = null khi chương chưa nghe được (chưa mở khoá, chưa đăng nhập...).
  // Quá timeoutMs (mặc định 20 giây, mạng di động có thể treo) thì huỷ và báo lỗi.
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

  // window.ttsMap: [{el, start, end}] (giây), theo thứ tự dòng.
  WN.map = function () {
    var m = window.ttsMap;
    return Array.isArray(m) ? m : [];
  };

  WN.lineCount = function () { return WN.map().length; };

  // Dòng chứa giây t (tìm nhị phân). Trước dòng đầu -> 0, sau dòng cuối -> dòng cuối, map rỗng -> -1.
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

  // Dòng ứng với giây hiện tại của audio (-1 nếu chưa có map). Không xét audio đã nạp hay chưa.
  WN.currentLine = function () {
    var a = WN.audio();
    return WN.lineAt(a ? a.currentTime : 0);
  };

  // Các phần tử dòng. Chưa có map (audio chưa nạp) thì dựng trước bằng buildTTSMap của trang/module
  // highlight; khi audio nạp xong map được dựng lại theo timeline thật (số dòng có thể đổi).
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

  // Chỉ số dòng chứa node (phần tử hoặc text node), -1 nếu không thuộc dòng nào.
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

  // Stream của chương hiện tại đã nạp và có thời lượng.
  WN.isLoaded = function () {
    var a = WN.audio();
    return !!(window.loaded && a && a.readyState >= 1 && isFinite(a.duration) && a.duration > 0);
  };

  // Trang đang nạp stream (loadAudio chưa xong).
  WN.isLoading = function () {
    return _rt.loadingSince > 0 && Date.now() - _rt.loadingSince < LOAD_TIMEOUT;
  };

  // Promise xong khi audio đã nạp (gọi loadAudio của trang nếu cần, không phát).
  // Lỗi: Error('notoken') chương chưa nghe được, Error('timeout'), Error('noaudio').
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
        // để handler loadedmetadata của trang (dựng map) chạy trước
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

  // Tốc độ đang chọn ở #speed của trang (hoặc localStorage.tts_speed), mặc định 1.
  WN.speed = function () {
    var v = NaN;
    var el = document.getElementById('speed');
    if (el) v = parseFloat(el.value);
    if (!(v > 0)) {
      try { v = parseFloat(localStorage.getItem('tts_speed')); } catch (e) { v = NaN; }
    }
    return v > 0 ? v : 1;
  };

  // Nạp nếu cần rồi phát. Promise<boolean>, không bao giờ reject. Tự báo khi bị chặn tự phát.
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

  // Tua tới giây t (chỉ khi đã nạp). Trả true nếu tua được.
  WN.seek = function (t) {
    var a = WN.audio();
    if (!WN.isLoaded() || !(t >= 0)) return false;
    a.currentTime = Math.min(t, Math.max(0, a.duration - 0.25));
    return true;
  };

  // Tua tới đầu một dòng. target: chỉ số dòng, hoặc một node nằm trong dòng.
  // opts.play: phát sau khi tua. opts.user: người dùng chọn dòng (báo 'userseek').
  // Nạp audio nếu cần; giữ một text node của dòng để tìm lại dòng sau khi map được dựng lại.
  // Promise<boolean>, không bao giờ reject.
  WN.seekToLine = function (target, opts) {
    opts = opts || {};
    var index = typeof target === 'number' ? target : WN.lineOf(target);
    var m = WN.map()[index];
    var anchor = firstText(m && m.el) || (target && target.nodeType ? target : null);
    var gen = ++_rt.seekGen;
    var chapter = _rt.chapterGen;
    // Báo ngay (trước khi nạp) để resume huỷ khôi phục, follow theo dõi lại...
    if (opts.user) WN.emit('userseek', { index: index });
    return WN.ensureLoaded().then(function () {
      // Có lần tua mới hơn, hoặc đã sang chương khác trong lúc nạp: bỏ lần này.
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

  // Vị trí dòng đang đọc khi tự cuộn, tính từ trên xuống (0..1).
  WN.followPosition = function () {
    var p = WN.setting('follow.position');
    return (typeof p === 'number' ? p : 33) / 100;
  };

  // Mọi lần script tự cuộn trang đi qua đây, để module khác phân biệt với người dùng cuộn
  // (sự kiện 'scroll' không cho biết ai cuộn).
  WN.scrollTo = function (y, smooth) {
    var max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    y = Math.max(0, Math.min(max, y));
    _rt.autoScrollUntil = Date.now() + (smooth ? 1000 : 150);
    window.scrollTo({ top: y, behavior: smooth ? 'smooth' : 'auto' });
  };

  // Đang có cuộn do script gây ra (trong 150 ms sau WN.scrollTo, hoặc 1 giây nếu cuộn mượt).
  WN.isAutoScrolling = function () {
    return Date.now() < _rt.autoScrollUntil;
  };

  // Cuộn để dòng i nằm ở vị trí followPosition() của màn hình.
  WN.scrollToLine = function (i, smooth) {
    var m = WN.map()[i];
    if (!m || !m.el) return false;
    var r = m.el.getBoundingClientRect();
    WN.scrollTo(r.top + window.pageYOffset - window.innerHeight * WN.followPosition(), smooth);
    return true;
  };

  // Thẻ <style> riêng của module (gọi lại thì thay nội dung).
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

  // Tạo phần tử giao diện của script (có thuộc tính data-wnfix-ui).
  WN.el = function (tag, className, text) {
    var e = document.createElement(tag);
    e.setAttribute('data-wnfix-ui', '');
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  };

  // node thuộc giao diện của script?
  WN.isUi = function (node) {
    var e = node && (node.nodeType === 1 ? node : node.parentElement);
    return !!(e && e.closest && e.closest('[data-wnfix-ui]'));
  };

  // Báo ngắn bằng toast của trang. type: 'success' | 'warning' | 'error' (mặc định 'warning').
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
