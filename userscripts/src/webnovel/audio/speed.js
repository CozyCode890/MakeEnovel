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
  // Khôi phục tốc độ: ưu tiên giá trị của script nếu trang chưa đổi tts_speed khi tắt script.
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
  // Bọc saveSettings của trang: sau khi trang ghi tts_speed = $('#speed').val(),
  // khôi phục lại giá trị gần nhất thuộc 4 option gốc để tránh lỗi khi tải lại trang.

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
      // Đảm bảo giữ đúng tốc độ sau khi trình phát nạp stream mới (nhất là khi không có #speed).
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
      }
    });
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
      }
    });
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
      }
    });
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
      }
    });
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
      }
    });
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
      }
    });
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
    // Quảng cáo nổi của trang (#wnAppFloatBanner) cũng dùng z-index tối đa: gắn bảng vào cuối body
    // để nằm trên nó.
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
