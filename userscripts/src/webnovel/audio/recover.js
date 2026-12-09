/*
 * recover.js: tự phục hồi khi audio bị đứng và nghe lại từ đầu câu sau khi dừng lâu.
 *
 * Phần A (recover.enabled): theo dõi currentTime mỗi giây khi đang phát; quá stallSeconds giây
 * không chạy tiếp hoặc thẻ audio báo lỗi thì kiểm token (lấy token mới nếu hỏng), nạp lại stream,
 * tua lại đúng giây cũ rồi phát tiếp. Thử tối đa 3 lần (cách nhau 10s, 20s, 40s), hết thì báo
 * người dùng; phát ổn định liên tục 30 giây thì đặt lại bộ đếm.
 *
 * Phần B (recover.rewind): khi dừng quá rewindAfterSeconds giây rồi bấm phát lại thì lùi về đầu
 * dòng đang đọc (nếu đang ở sâu hơn 0.3 giây trong dòng) để khỏi mất đầu câu.
 */
WN.define('recover', function (WN) {
  var CHECK_INTERVAL_MS = 1000;
  var PROGRESS_EPS = 0.05;
  var DEFAULT_STALL_SECONDS = 10;
  var DEFAULT_REWIND_AFTER_SECONDS = 5;
  var REWIND_THRESHOLD_SEC = 0.3;
  var REWIND_OFFSET_SEC = 0.01;
  var MAX_ATTEMPTS = 3;
  var BACKOFF_MS = [10000, 20000, 40000];
  var RESET_NORMAL_MS = 30000;
  var FETCH_TIMEOUT_MS = 15000;
  var OWN_PLAY_GUARD_MS = 500;

  var audio = WN.audio();
  var stallEnabled = WN.setting('recover.enabled') !== false;
  var rewindEnabled = WN.setting('recover.rewind') !== false;

  var attempts = 0;
  var recovering = false;
  var recoverPromise = null;
  var gaveUp = false;
  var pendingRetry = false;
  var nextRetryAt = 0;
  var savedTime = 0;
  var lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : 0;
  var lastProgressAt = Date.now();
  var normalSince = 0;
  var pausedAt = 0;
  var chapterGen = 0;
  var ownPlay = false;
  var ownPlayTimer = 0;
  var userPaused = false;

  if (stallEnabled) {
    setInterval(onTick, CHECK_INTERVAL_MS);
    audio.addEventListener('error', onAudioError);
  }

  // Luôn nghe play/pause/chapterchange để đồng bộ trạng thái cho phần A và/hoặc phần B.
  audio.addEventListener('play', onPlay);
  audio.addEventListener('pause', onPause);

  if (rewindEnabled) {
    audio.addEventListener('emptied', onEmptied);
    audio.addEventListener('ended', onEnded);
    WN.on('userseek', function () {
      pausedAt = 0;
    });
  }

  WN.on('chapterchange', onChapterChange);

  return {
    state: getState,
    recoverNow: recoverNow
  };

  function getStallSeconds() {
    var v = WN.setting('recover.stallSeconds');
    return typeof v === 'number' && isFinite(v) && v > 0 ? v : DEFAULT_STALL_SECONDS;
  }

  function getRewindAfterSeconds() {
    var v = WN.setting('recover.rewindAfterSeconds');
    return typeof v === 'number' && isFinite(v) && v > 0 ? v : DEFAULT_REWIND_AFTER_SECONDS;
  }

  function isAutonextBusy() {
    var an = WN.modules && WN.modules.autonext;
    if (!an || typeof an.state !== 'function') return false;
    try {
      var st = an.state();
      return !!(st && st.busy);
    } catch (e) {
      return false;
    }
  }

  function isPlaying() {
    return !!(
      WN.isLoaded() &&
      audio &&
      !audio.paused &&
      !audio.ended &&
      !WN.isLoading() &&
      !isAutonextBusy() &&
      !recovering
    );
  }

  function getStalledFor() {
    if (!stallEnabled || !isPlaying() || !lastProgressAt) return 0;
    if (Math.abs((audio.currentTime || 0) - lastTime) > PROGRESS_EPS) return 0;
    return Math.max(0, Math.round((Date.now() - lastProgressAt) / 100) / 10);
  }

  function getState() {
    return {
      stalledFor: getStalledFor(),
      attempts: attempts,
      recovering: recovering,
      pausedAt: pausedAt
    };
  }

  function onTick() {
    try {
      var now = Date.now();
      var playing = isPlaying();

      if (playing) {
        var t = audio.currentTime || 0;
        if (Math.abs(t - lastTime) > PROGRESS_EPS) {
          lastTime = t;
          lastProgressAt = now;
          pendingRetry = false;
          if (!normalSince) normalSince = now;
          if (attempts > 0 && now - normalSince >= RESET_NORMAL_MS) {
            attempts = 0;
            nextRetryAt = 0;
            WN.log('recover', 'phát ổn định 30s, đặt lại bộ đếm thử lại');
          }
          return;
        }
        // Chỉ xoá mốc phát ổn định khi thật sự chững quá 2 giây để tránh nhiễu nhẹ.
        if (now - lastProgressAt >= 2000) normalSince = 0;

        if (!gaveUp && now - lastProgressAt >= getStallSeconds() * 1000) {
          if (attempts >= MAX_ATTEMPTS) {
            giveUp();
          } else if (now >= nextRetryAt) {
            triggerAutoRecover(t, 'stall');
          }
        }
        return;
      }

      // Không đang phát: đặt lại mốc đo đứng (trừ khi đang chờ lượt thử lại sau lần phục hồi lỗi).
      lastProgressAt = now;
      lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : 0;
      normalSince = 0;

      // Khi lần thử trước thất bại ở bước loadAudio (đã pause/xoá audio), bộ kiểm vẫn thử lại theo lịch.
      if (pendingRetry && !gaveUp && !recovering && !WN.isLoading() && !isAutonextBusy() && now >= nextRetryAt) {
        if (attempts >= MAX_ATTEMPTS) {
          giveUp();
        } else {
          var target = WN.isLoaded() && audio.currentTime > 0 ? audio.currentTime : savedTime;
          triggerAutoRecover(target, 'retry');
        }
      }
    } catch (e) {
      WN.error('recover', e);
    }
  }

  function onAudioError() {
    try {
      if (!stallEnabled || recovering || gaveUp || WN.isLoading() || isAutonextBusy()) return;
      // Dùng window.loaded phòng trường hợp lỗi media làm readyState tụt về 0 đúng lúc sự kiện nổ.
      if (!window.loaded || audio.paused || audio.ended) return;

      var t = isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : savedTime;
      if (attempts >= MAX_ATTEMPTS) {
        giveUp();
        return;
      }
      if (Date.now() < nextRetryAt) {
        // Chưa tới mốc giãn cách giữa các lần thử: đánh dấu để bộ kiểm thử lại ngay khi đủ thời gian.
        savedTime = t;
        pendingRetry = true;
        return;
      }
      triggerAutoRecover(t, 'error');
    } catch (e) {
      WN.error('recover', e);
    }
  }

  function onPause() {
    try {
      // Dừng trong lúc phục hồi mà không phải do loadAudio (nó tự pause() khi nạp) = người dùng dừng.
      if (recovering && !WN.isLoading()) userPaused = true;
      // Người dùng chủ động dừng trong lúc đang chờ thử lại thì huỷ lịch thử lại để khỏi tự phát lại.
      if (stallEnabled && pendingRetry && !recovering && !WN.isLoading() && !isAutonextBusy()) {
        pendingRetry = false;
      }
      if (!rewindEnabled) return;
      if (audio.ended || recovering || WN.isLoading() || isAutonextBusy()) return;
      pausedAt = Date.now();
    } catch (e) {
      WN.error('recover', e);
    }
  }

  function onPlay() {
    try {
      if (recovering || ownPlay) {
        clearOwnPlay();
        return;
      }

      if (stallEnabled) {
        if (gaveUp || pendingRetry) {
          if (gaveUp) WN.log('recover', 'người dùng phát lại, bật lại tự phục hồi');
          gaveUp = false;
          attempts = 0;
          nextRetryAt = 0;
          pendingRetry = false;
        }
        lastProgressAt = Date.now();
        lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : 0;
        normalSince = 0;
      }

      if (rewindEnabled && pausedAt) {
        var pausedMs = Date.now() - pausedAt;
        pausedAt = 0;
        if (pausedMs > getRewindAfterSeconds() * 1000 && WN.isLoaded()) {
          var map = WN.map();
          var i = WN.currentLine();
          var item = i >= 0 ? map[i] : null;
          if (item && audio.currentTime - item.start > REWIND_THRESHOLD_SEC) {
            audio.currentTime = item.start + REWIND_OFFSET_SEC;
            lastTime = audio.currentTime;
            lastProgressAt = Date.now();
            WN.log('recover', 'nghe lại từ đầu dòng ' + i + ' (dừng ' + Math.round(pausedMs / 1000) + 's)');
          }
        }
      }
    } catch (e) {
      WN.error('recover', e);
    }
  }

  function onEmptied() {
    try {
      pausedAt = 0;
    } catch (e) {
      WN.error('recover', e);
    }
  }

  function onEnded() {
    try {
      pausedAt = 0;
    } catch (e) {
      WN.error('recover', e);
    }
  }

  function onChapterChange() {
    chapterGen++;
    // Lượt phục hồi của chương cũ (nếu đang chạy) tự bỏ khi thấy chapterGen đổi; trạng thái của chương
    // mới bắt đầu sạch ngay.
    recovering = false;
    recoverPromise = null;
    userPaused = false;
    attempts = 0;
    gaveUp = false;
    pendingRetry = false;
    nextRetryAt = 0;
    savedTime = 0;
    lastTime = 0;
    lastProgressAt = Date.now();
    normalSince = 0;
    pausedAt = 0;
    clearOwnPlay();
  }

  function triggerAutoRecover(t, reason) {
    if (recovering || gaveUp) return;
    if (attempts >= MAX_ATTEMPTS) {
      giveUp();
      return;
    }
    var gen = chapterGen;
    attempts++;
    savedTime = typeof t === 'number' && isFinite(t) && t >= 0 ? t : 0;
    pendingRetry = false;
    normalSince = 0;
    WN.log('recover', 'bắt đầu phục hồi (' + reason + ', lần ' + attempts + '/' + MAX_ATTEMPTS + ') tại ' + formatSec(savedTime));

    doRecover(savedTime).then(function (ok) {
      if (gen !== chapterGen) return;
      if (userPaused) {
        // Người dùng đã dừng: không lên lịch thử lại (thử lại sẽ tự phát).
        pendingRetry = false;
        return;
      }
      var delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
      if (ok) {
        normalSince = Date.now();
        nextRetryAt = Date.now() + delay;
        pendingRetry = false;
      } else if (attempts >= MAX_ATTEMPTS) {
        giveUp();
      } else {
        nextRetryAt = Date.now() + delay;
        pendingRetry = true;
        WN.warn('recover', 'phục hồi thất bại (lần ' + attempts + '/' + MAX_ATTEMPTS + '), sẽ thử lại sau ' + (delay / 1000) + 's');
      }
    });
  }

  function giveUp() {
    if (gaveUp) return;
    gaveUp = true;
    pendingRetry = false;
    WN.notify('Audio bị đứng, đã thử nạp lại 3 lần không được. Kiểm tra mạng rồi bấm ▶.', 'error');
  }

  function recoverNow() {
    var t = audio && isFinite(audio.currentTime) && audio.currentTime >= 0 ? audio.currentTime : 0;
    return doRecover(t).then(function (ok) {
      if (ok) {
        gaveUp = false;
        pendingRetry = false;
      }
      return ok;
    });
  }

  function doRecover(t) {
    if (recovering && recoverPromise) return recoverPromise;
    var target = typeof t === 'number' && isFinite(t) && t >= 0 ? t : 0;
    var gen = chapterGen;
    recovering = true;
    userPaused = false;

    var p = ensureToken(gen).then(function () {
      if (gen !== chapterGen) throw new Error('chapterchange');
      if (userPaused) throw new Error('userpause');
      window.loaded = false;
      return WN.ensureLoaded();
    }).then(function () {
      if (gen !== chapterGen) throw new Error('chapterchange');
      WN.seek(target);
      // Người dùng bấm Dừng trong lúc đang phục hồi: nạp xong thì thôi, không tự phát.
      if (userPaused) throw new Error('userpause');
      ownPlay = true;
      if (ownPlayTimer) {
        clearTimeout(ownPlayTimer);
        ownPlayTimer = 0;
      }
      return WN.play();
    }).then(function (ok) {
      if (gen !== chapterGen) {
        clearOwnPlay();
        return false;
      }
      if (!ok) {
        clearOwnPlay();
        WN.warn('recover', 'không phát lại được sau khi nạp stream');
        return false;
      }
      // Nếu sự kiện play đến trễ sau khi promise của WN.play() đã xong, giữ cờ thêm một nhịp ngắn.
      if (ownPlay) armOwnPlayTimer();
      lastTime = audio && isFinite(audio.currentTime) ? audio.currentTime : target;
      lastProgressAt = Date.now();
      WN.log('recover', 'đã phục hồi tại ' + formatSec(target));
      return true;
    }, function (err) {
      clearOwnPlay();
      if (err && (err.message === 'chapterchange' || err.message === 'userpause')) {
        if (err.message === 'userpause') WN.log('recover', 'người dùng dừng, thôi phục hồi');
        return false;
      }
      WN.warn('recover', 'phục hồi lỗi', err);
      return false;
    }).then(function (ok) {
      if (recoverPromise === p) {
        recovering = false;
        recoverPromise = null;
      }
      return ok;
    });

    recoverPromise = p;
    return p;
  }

  function ensureToken(gen) {
    return checkToken().then(function (ok) {
      if (gen !== chapterGen) throw new Error('chapterchange');
      if (ok) return;
      WN.log('recover', 'token không dùng được, đang lấy token mới');
      return withTimeout(WN.fetchChapter(location.href), FETCH_TIMEOUT_MS).then(function (ch) {
        if (gen !== chapterGen) throw new Error('chapterchange');
        if (!ch || !ch.token) throw new Error('notoken');
        audio.setAttribute('data-token', ch.token);
        WN.log('recover', 'đã cập nhật token mới');
      });
    });
  }

  function checkToken() {
    if (!WN.hasToken() || typeof window.getAudioUrl !== 'function') {
      return Promise.resolve(false);
    }
    var url;
    try {
      url = window.getAudioUrl();
    } catch (e) {
      return Promise.resolve(false);
    }
    if (!url) return Promise.resolve(false);

    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var opts = { cache: 'no-store' };
    if (ctrl) opts.signal = ctrl.signal;

    var p = fetch(url, opts).then(function (res) {
      if (res.status !== 200) return false;
      return res.text().then(function (text) {
        return typeof text === 'string' && text.indexOf('#EXTM3U') !== -1;
      });
    });
    return withTimeout(p, FETCH_TIMEOUT_MS, ctrl).catch(function () {
      return false;
    });
  }

  function withTimeout(promise, ms, ctrl) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        if (ctrl) {
          try { ctrl.abort(); } catch (e) { /* bỏ qua */ }
        }
        reject(new Error('timeout'));
      }, ms);
      promise.then(function (val) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(val);
      }, function (err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  function armOwnPlayTimer() {
    if (ownPlayTimer) clearTimeout(ownPlayTimer);
    ownPlayTimer = setTimeout(function () {
      ownPlay = false;
      ownPlayTimer = 0;
    }, OWN_PLAY_GUARD_MS);
  }

  function clearOwnPlay() {
    ownPlay = false;
    if (ownPlayTimer) {
      clearTimeout(ownPlayTimer);
      ownPlayTimer = 0;
    }
  }

  function formatSec(t) {
    return (Math.round(t * 10) / 10) + 's';
  }
}, { gate: ['recover.enabled', 'recover.rewind'] });
