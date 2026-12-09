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
    // Nhường một nhịp nhỏ nếu trang đang bật sẵn công tắc Tự động mở chương.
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

      // Kiểm tra khoá tầng 2 để không bấm đúp nếu script khác đang thao tác trên cùng nút.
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
  }
});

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
