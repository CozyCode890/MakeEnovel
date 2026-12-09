(function () {
  'use strict';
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
