(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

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
