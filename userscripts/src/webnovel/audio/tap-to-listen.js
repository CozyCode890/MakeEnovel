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
      // Script tự cuộn (theo dòng đang đọc) không phải người dùng cuộn: không huỷ lần chạm.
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
        // Ngón thứ hai chạm vào (ví dụ phóng to/thu nhỏ): huỷ lần chạm đang theo dõi.
        active = null;
        return;
      }
      active = null;
      if (e.pointerType === 'mouse' && e.button !== 0) return;

      var now = Date.now();
      // Tránh kích hoạt khi người dùng chạm để dừng cú vuốt cuộn quán tính.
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

      // Dựng map dòng trước (nếu audio chưa nạp) rồi tìm text node tại điểm chạm.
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

    // Loại thẻ khối không phải dòng nằm trong #chapter-c (banner, quảng cáo...).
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
    // Khi chữ nằm thẳng trong #chapter-c, e.target là cả #chapter-c nên cần lấy text node tại điểm chạm.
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
  }
});
