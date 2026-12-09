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

  // Tắt vòng tự cuộn gốc của trang; rebuildTTSMapDelayed khi đổi cỡ chữ gọi lại tên toàn cục này.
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
      // Chờ cuộn mượt từ nút "Về dòng đang đọc" hoàn tất, tránh huỷ hiệu ứng ngay khung kế tiếp.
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

      // Lệch quá xa (vừa chuyển chương hoặc tua xa) thì nhảy thẳng thay vì kéo chậm.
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

  // Bảng audio của trang nổi ở đáy màn hình: khi bảng đang mở thì đặt nút ngay trên bảng.
  // #panel-tts phủ cả màn hình (pointer-events: none), phần nhìn thấy là .reader-float-panel__card.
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
  }
});
