/*
 * autonext.js: chuyển chương liền mạch (từ webnovel-audio-fix.user.js 0.1.0).
 *
 * Lỗi của trang: khi hết chương trang bấm link chương sau, cả trang tải lại, rồi trang mới tự gọi
 * play() mà không có thao tác người dùng nên trình duyệt chặn, nhất là khi tắt màn hình.
 * Ở đây: tải ngầm trang chương sau (khoảng 60 giây trước khi hết), thay tiêu đề, nội dung, link
 * trước/sau và token audio ngay trên trang đang mở, đổi URL bằng history.pushState rồi phát tiếp
 * trên chính thẻ <audio> cũ. Nút Trước/Tiếp của bảng audio và WN.go() (màn hình khoá) cũng đi đường này.
 * Chương sau chưa có token (thường là chương VIP chưa mở khoá) thì dừng và báo, không tự mua.
 */
WN.define('autonext', function (WN) {
  var PREFETCH_BEFORE_END = 60; // giây trước khi hết chương thì tải ngầm chương sau
  var PREFETCH_MAX_AGE = 5 * 60 * 1000; // bản tải sẵn quá 5 phút thì tải lại (token có thể hết hạn)
  var busy = false;
  var prefetch = null;
  var swaps = 0;
  var audio = WN.audio();

  audio.onended = onEnded; // thay handler của trang (bấm link chương sau, tải lại trang)
  audio.addEventListener('timeupdate', maybePrefetch);
  window.addEventListener('click', onPanelNavClick, true);
  window.addEventListener('popstate', function () {
    if (swaps) location.reload();
  });
  WN.setNavigator(navigate);

  return {
    goTo: goTo,
    state: function () { return { busy: busy, swaps: swaps, prefetch: prefetch ? prefetch.url : null }; }
  };

  function onEnded() {
    WN.updatePlayButton();
    if (!WN.autonextOn()) return;
    var url = WN.navUrl('next');
    if (!url) {
      WN.notify('Đã hết chương.');
      return;
    }
    goTo(url, { autoplay: true, auto: true });
  }

  function maybePrefetch() {
    if (busy || !WN.autonextOn()) return;
    if (!isFinite(audio.duration) || audio.duration - audio.currentTime > PREFETCH_BEFORE_END) return;
    var url = WN.navUrl('next');
    if (!url) return;
    if (prefetch && prefetch.url === url && Date.now() - prefetch.at < PREFETCH_MAX_AGE) return;
    prefetch = { url: url, at: Date.now(), promise: WN.fetchChapter(url) };
    prefetch.promise.catch(function (e) { WN.warn('autonext', 'tải ngầm chương sau lỗi', e); });
  }

  // dir: 'next' | 'prev'. Audio chưa nạp thì tải trang chương đó như bình thường.
  function navigate(dir, opts) {
    var url = WN.navUrl(dir);
    if (!url) {
      WN.notify(dir === 'next' ? 'Đã hết chương.' : 'Không có chương trước.');
      return false;
    }
    if (busy) return true;
    var autoplay = typeof opts.autoplay === 'boolean' ? opts.autoplay : !audio.paused || audio.ended;
    goTo(url, { autoplay: autoplay, auto: false });
    return true;
  }

  // Nút Trước/Tiếp trên bảng audio: luôn chuyển liền mạch (kiểm token trước khi đổi chương).
  function onPanelNavClick(e) {
    var t = e.target;
    var btn = t && t.closest && t.closest('.reader-float-panel__btn[aria-label="Tiếp"], .reader-float-panel__btn[aria-label="Trước"]');
    if (!btn) return;
    var dir = btn.getAttribute('aria-label') === 'Tiếp' ? 'next' : 'prev';
    if (!WN.navUrl(dir)) return; // để trang tự báo hết chương
    // Nuốt cả cú bấm lúc đang chuyển: để lọt xuống handler của trang là trang tải lại toàn bộ.
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!busy) navigate(dir, {});
  }

  // Có được tải lại cả trang sang url không. Khi "Auto play & next" bật, trang vừa tải xong sẽ tự bật
  // "tự mở khoá chương" (#chapterAutoLoad) nếu chương đó là VIP chưa mở khoá, tức là tự mua chương.
  // Nên chỉ tải lại trang khi công tắc đó tắt.
  function reloadAllowed() {
    return !WN.autonextOn();
  }

  // Chờ lượt loadAudio đang chạy (nếu có) xong, tối đa 5 giây, để stream chương cũ không nạp đè lên
  // chương mới.
  function waitLoadIdle() {
    return new Promise(function (resolve) {
      WN.waitFor(function () { return !WN.isLoading(); }, 5000, function () { resolve(); });
    });
  }

  function handleLockedChapter(url, opts) {
    if (opts.auto) {
      WN.notify('Chương sau chưa nghe được (có thể là chương VIP chưa mở khoá). Đã dừng, không tự mua.', 'error');
      return;
    }
    if (!reloadAllowed()) {
      WN.notify('Chương đó chưa nghe được (có thể là chương VIP chưa mở khoá). Không mở trang chương vì "Auto play & next" đang bật sẽ làm trang tự mua. Muốn mở khoá thì tắt công tắc đó rồi bấm lại.', 'error');
      return;
    }
    location.href = url; // "Auto play & next" tắt: trang chương hiện cách mở khoá, không tự mua
  }

  function canTryUnlockBridge(ch) {
    var bridge = window.__wnUnlock;
    return !!(
      ch &&
      ch.doc &&
      ch.doc.getElementById('click-to-show') &&
      bridge &&
      typeof bridge.unlockFreeUrl === 'function' &&
      (!bridge.isAudioBridgeEnabled || bridge.isAudioBridgeEnabled())
    );
  }

  // Lớp 4 (Harmony Protocol): nếu chương sau là chương khoá 0 Xu và có cầu nối __wnUnlock,
  // thử mở khoá miễn phí rồi tải lại; bất kỳ trạng thái nào khác đều quay về nhánh an toàn.
  function resolvePlayableChapter(ch, url, opts) {
    if (ch && ch.token && ch.hasContent) return Promise.resolve(ch);
    if (!canTryUnlockBridge(ch)) return Promise.resolve(null);
    var unlockPromise;
    try {
      unlockPromise = Promise.resolve(window.__wnUnlock.unlockFreeUrl(url, { source: 'autonext', auto: !!opts.auto }));
    } catch (e) {
      WN.warn('autonext', 'cầu nối mở khoá lỗi', e);
      return Promise.resolve(null);
    }
    return unlockPromise.then(function (res) {
      if (!res || res.status !== 'unlocked') return null;
      return WN.fetchChapter(url).then(function (ch2) {
        return ch2 && ch2.token && ch2.hasContent ? ch2 : null;
      }, function () {
        return null;
      });
    }).then(null, function (err) {
      WN.warn('autonext', 'cầu nối mở khoá lỗi', err);
      return null;
    });
  }

  function goTo(url, opts) {
    if (busy) return;
    busy = true;
    var wasLoaded = !!window.loaded;
    var p = prefetch && prefetch.url === url && Date.now() - prefetch.at < PREFETCH_MAX_AGE
      ? prefetch.promise.catch(function () { return null; })
      : Promise.resolve(null);
    p.then(function (ch) {
      return ch && ch.token ? ch : WN.fetchChapter(url);
    }).then(function (ch) {
      return resolvePlayableChapter(ch, url, opts);
    }).then(function (ch) {
      if (!ch) {
        handleLockedChapter(url, opts);
        return;
      }
      return waitLoadIdle().then(function () {
        applyChapter(ch);
        WN.emit('chapterchange', WN.chapter());
        if (opts.autoplay) return WN.play();
        if (!wasLoaded) {
          WN.updatePlayButton(); // chưa từng bấm Phát: không nạp audio, chờ người dùng
          return;
        }
        return WN.ensureLoaded().then(function () { WN.updatePlayButton(); });
      });
    }).catch(function (e) {
      if (reloadAllowed() && !opts.auto) {
        WN.warn('autonext', 'chuyển chương liền mạch lỗi, tải lại trang', e);
        location.href = url;
        return;
      }
      WN.warn('autonext', 'chuyển chương liền mạch lỗi', e);
      WN.notify('Không tải được chương ' + (opts.auto ? 'sau' : 'mới') + ' (mạng?). Đã dừng, bấm lại để thử.', 'error');
    }).then(function () {
      busy = false;
    });
  }

  function applyChapter(ch) {
    var doc = ch.doc;

    ['nav.breadcrumb', '.reader__chapter', '.word-count-container', 'p.storypush'].forEach(function (sel) {
      var cur = document.querySelector(sel);
      var nxt = doc.querySelector(sel);
      if (cur && nxt) cur.replaceWith(document.adoptNode(nxt));
    });

    ['prev', 'next'].forEach(function (rel) {
      var curs = document.querySelectorAll('.reader__actions a[rel="' + rel + '"]');
      var nxts = doc.querySelectorAll('.reader__actions a[rel="' + rel + '"]');
      Array.prototype.forEach.call(curs, function (a, i) {
        var b = nxts[i] || nxts[0];
        if (!b) {
          // Chương mới không có link này (ví dụ chương cuối): tắt link, đừng giữ link của chương trước.
          a.setAttribute('href', 'javascript:void(0)');
          a.setAttribute('disabled', '');
          return;
        }
        ['href', 'disabled', 'title'].forEach(function (attr) {
          if (b.hasAttribute(attr)) a.setAttribute(attr, b.getAttribute(attr));
          else a.removeAttribute(attr);
        });
      });
    });

    var content = WN.content();
    var nc = doc.getElementById('chapter-c');
    content.replaceChildren.apply(content, Array.prototype.slice.call(nc.childNodes).map(function (n) {
      return document.adoptNode(n);
    }));
    ['class', 'style'].forEach(function (attr) {
      if (nc.hasAttribute(attr)) content.setAttribute(attr, nc.getAttribute(attr));
      else content.removeAttribute(attr);
    });
    delete content.dataset.wnfixBuilt;
    delete content.dataset.wnfixHow;
    delete content.dataset.wnfixFor;

    // CSS sắp thứ tự dòng của chương VIP
    Array.prototype.forEach.call(document.querySelectorAll('style'), function (s) {
      if (s.textContent.indexOf('data-banquyen') !== -1) s.remove();
    });
    Array.prototype.forEach.call(doc.querySelectorAll('style'), function (s) {
      if (s.textContent.indexOf('data-banquyen') !== -1) document.head.appendChild(document.adoptNode(s));
    });

    Object.keys(ch.vars).forEach(function (k) { window[k] = ch.vars[k]; });

    document.title = ch.title;
    history.pushState({ wnfix: true }, '', ch.url);
    swaps++;
    prefetch = null;

    window.loaded = false;
    window.timelineData = [];
    window.ttsMap = [];
    window.currentActiveIndex = -1;
    audio.setAttribute('data-token', ch.token);

    var header = document.querySelector('.reader__header');
    if (header) WN.scrollTo(header.getBoundingClientRect().top + window.pageYOffset, false);
  }
});
