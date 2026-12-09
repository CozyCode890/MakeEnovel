/*
 * resume.js: nhớ vị trí đang nghe (chương, giây, dòng) theo từng truyện trong localStorage.
 *
 * Khi mở lại đúng chương đang nghe dở, cuộn tới dòng đã nhớ, đánh dấu dòng đó và chờ người dùng
 * bấm Phát (không tự gọi play()). Khi audio nạp xong lần đầu thì tua tới vị trí đã nhớ (hoặc đầu
 * dòng đó nếu bật recover.rewind). Dữ liệu dùng chung với app Android (danh sách "Đang nghe") nên
 * giữ cố định khoá và cấu trúc trong localStorage['wnfix.resume'].
 */
WN.define('resume', function (WN) {
  var STORAGE_KEY = 'wnfix.resume';
  var SCHEMA_VERSION = 1;
  var MAX_STORIES = 200;
  var SAVE_INTERVAL_MS = 5000;
  var MIN_RESTORE_SEC = 2;
  var SCROLL_DELAY_MS = 300;

  var audio = WN.audio();
  var pending = null;
  var markedEl = null;
  var scrollTimer = 0;
  var applyTimer = 0;
  var lastSaveAt = 0;

  WN.css(
    'resume',
    '#chapter-c .wnfix-resume-mark{border-left:3px solid #ffc107;padding-left:6px}'
  );

  if (audio) {
    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('loadedmetadata', onMediaReady);
    audio.addEventListener('durationchange', onMediaReady);
  }
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibilityChange);

  WN.on('streamready', onMediaReady);
  WN.on('userseek', onUserSeek);
  WN.on('chapterchange', onChapterChange);

  initRestore();

  return {
    data: readData,
    pending: function () { return pending; },
    saveNow: saveNow
  };

  /* ================= ĐỌC / GHI DỮ LIỆU ================= */

  function readData() {
    var raw = WN.store.get(STORAGE_KEY, null);
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      raw.v !== SCHEMA_VERSION ||
      !raw.stories ||
      typeof raw.stories !== 'object' ||
      Array.isArray(raw.stories)
    ) {
      return { v: SCHEMA_VERSION, stories: {} };
    }
    return raw;
  }

  function storyKey(ch) {
    if (!ch) return null;
    if (typeof ch.storyId === 'number' && isFinite(ch.storyId)) return String(ch.storyId);
    if (typeof ch.slug === 'string' && ch.slug) return ch.slug;
    return null;
  }

  function pruneStories(stories) {
    var keys = Object.keys(stories);
    if (keys.length <= MAX_STORIES) return;
    keys.sort(function (a, b) {
      var ta = stories[a] && typeof stories[a].at === 'number' ? stories[a].at : 0;
      var tb = stories[b] && typeof stories[b].at === 'number' ? stories[b].at : 0;
      return ta - tb;
    });
    var excess = keys.length - MAX_STORIES;
    for (var i = 0; i < excess; i++) {
      delete stories[keys[i]];
    }
  }

  function saveRecord(ch, time, line, lines) {
    var key = storyKey(ch);
    if (!key) return false;
    var data = readData();
    var t = typeof time === 'number' && isFinite(time) && time > 0 ? Math.round(time * 10) / 10 : 0;
    var l = typeof line === 'number' && isFinite(line) && line >= 0 ? Math.floor(line) : 0;
    var n = typeof lines === 'number' && isFinite(lines) && lines >= 0 ? Math.floor(lines) : 0;
    data.stories[key] = {
      storyId: ch.storyId,
      slug: ch.slug || '',
      story: ch.story || '',
      chapter: ch.number,
      chapId: ch.chapId,
      title: ch.title || '',
      url: ch.url || location.href,
      time: t,
      line: l,
      lines: n,
      cover: ch.cover || '',
      at: Date.now()
    };
    pruneStories(data.stories);
    var ok = WN.store.set(STORAGE_KEY, data);
    if (ok) lastSaveAt = Date.now();
    return ok;
  }

  // Ghi vị trí hiện tại ngay lập tức. Bỏ qua khi đang chờ khôi phục để không ghi đè bằng giây 0.
  function saveNow() {
    if (pending || !audio || !WN.isLoaded()) return false;
    var t = audio.ended && isFinite(audio.duration) && audio.duration > 0 ? audio.duration : audio.currentTime;
    if (!(t > 0)) return false;
    var line = WN.lineAt(t);
    return saveRecord(WN.chapter(), t, line >= 0 ? line : 0, WN.lineCount());
  }

  /* ================= SỰ KIỆN GHI ================= */

  function onTimeUpdate() {
    try {
      if (pending || !audio || !WN.isLoaded()) return;
      if (audio.paused || audio.ended) return;
      if (!(audio.currentTime > 0)) return;
      if (Date.now() - lastSaveAt < SAVE_INTERVAL_MS) return;
      saveNow();
    } catch (e) {
      WN.error('resume', e);
    }
  }

  function onPause() {
    try {
      // Trước khi phát 'ended', trình duyệt phát 'pause' với audio.ended === true; để onEnded xử lý.
      if (!audio || audio.ended) return;
      saveNow();
    } catch (e) {
      WN.error('resume', e);
    }
  }

  function onEnded() {
    try {
      if (pending || !audio) return;
      var dur = audio.duration;
      if (!isFinite(dur) || !(dur > 0)) return;
      var line = WN.lineAt(dur);
      saveRecord(WN.chapter(), dur, line >= 0 ? line : 0, WN.lineCount());
    } catch (e) {
      WN.error('resume', e);
    }
  }

  function onPageHide() {
    try {
      saveNow();
    } catch (e) {
      WN.error('resume', e);
    }
  }

  function onVisibilityChange() {
    try {
      if (document.visibilityState === 'hidden') saveNow();
    } catch (e) {
      WN.error('resume', e);
    }
  }

  function onChapterChange(ch) {
    if (scrollTimer) {
      clearTimeout(scrollTimer);
      scrollTimer = 0;
    }
    if (pending) {
      WN.log('resume', 'huỷ khôi phục vì chuyển chương');
      clearPending(true);
    }
    var info = ch && typeof ch === 'object' && (ch.storyId != null || ch.slug) ? ch : WN.chapter();
    saveRecord(info, 0, 0, 0);
    WN.log('resume', 'đổi chương', info.chapId || info.url);
  }

  /* ================= KHÔI PHỤC ================= */

  function pathnameOf(url) {
    if (!url || typeof url !== 'string') return '';
    try {
      var p = new URL(url, location.href).pathname;
      return p.replace(/\/+$/, '') || '/';
    } catch (e) {
      return '';
    }
  }

  function isSameChapter(rec, ch) {
    if (!rec || !ch) return false;
    if (rec.chapId != null && ch.chapId != null) return rec.chapId === ch.chapId;
    var p1 = pathnameOf(rec.url);
    var p2 = pathnameOf(ch.url);
    return !!(p1 && p2 && p1 === p2);
  }

  function initRestore() {
    var ch = WN.chapter();
    var key = storyKey(ch);
    if (!key) return;
    var data = readData();
    var rec = data.stories[key];
    if (!rec || typeof rec !== 'object') return;
    if (!isSameChapter(rec, ch)) return;
    if (typeof rec.time !== 'number' || !isFinite(rec.time) || !(rec.time > MIN_RESTORE_SEC)) return;

    pending = rec;

    var lines = WN.lines();
    var n = lines.length;
    if (n > 0) {
      var recLine = typeof rec.line === 'number' && isFinite(rec.line) && rec.line >= 0 ? Math.floor(rec.line) : 0;
      var i = Math.min(recLine, n - 1);
      markedEl = lines[i];
      if (markedEl) markedEl.classList.add('wnfix-resume-mark');

      // Trễ 300 ms để bố cục trang ổn định trước khi cuộn.
      scrollTimer = setTimeout(function () {
        scrollTimer = 0;
        try {
          WN.scrollToLine(i, false);
        } catch (e) {
          WN.error('resume', e);
        }
      }, SCROLL_DELAY_MS);

      WN.notify('Đang nghe dở ở dòng ' + (i + 1) + '/' + n + '. Bấm ▶ để nghe tiếp.', 'success');
      WN.log('resume', 'chờ khôi phục dòng', i, 'giây', rec.time);
    } else {
      WN.log('resume', 'chờ khôi phục giây', rec.time);
    }

    // Trường hợp trang tự phát (bật "Auto play & next") và audio đã nạp sẵn lúc init.
    if (WN.isLoaded()) applyPending();
  }

  function onMediaReady() {
    try {
      if (!pending) return;
      if (applyTimer) return;
      // Để handler loadedmetadata của trang (dựng lại map thật) chạy xong trước khi tua.
      applyTimer = setTimeout(function () {
        applyTimer = 0;
        try {
          applyPending();
        } catch (e) {
          WN.error('resume', e);
        }
      }, 0);
    } catch (e) {
      WN.error('resume', e);
    }
  }

  function applyPending() {
    if (!pending || !audio || !WN.isLoaded()) return;
    var rec = pending;
    var dur = audio.duration;
    var target = rec.time;

    if (WN.setting('recover.rewind') === true) {
      var map = WN.map();
      if (map.length) {
        var idx = WN.lineAt(rec.time, map);
        if (idx >= 0 && map[idx] && isFinite(map[idx].start)) {
          target = map[idx].start + 0.01;
        }
      }
    }

    var skipped = !(isFinite(dur) && rec.time <= dur - 1 && target <= dur - 1);
    // Huỷ lần cuộn trễ (tính theo map tạm, số dòng có thể khác map thật).
    clearPending(true);
    if (!skipped) {
      var ok = WN.seek(target);
      WN.log('resume', 'tua khôi phục tới', Math.round(target * 10) / 10, 's', ok ? '' : '(không tua được)');
      // Chưa phát (ví dụ trang tự phát bị chặn) thì follow không cuộn: cuộn tới dòng thật.
      if (ok && audio.paused) WN.scrollToLine(WN.lineAt(target), false);
    } else {
      WN.log('resume', 'bỏ qua khôi phục vì quá gần cuối chương', target, dur);
    }
  }

  function onUserSeek() {
    if (scrollTimer) {
      clearTimeout(scrollTimer);
      scrollTimer = 0;
    }
    if (!pending) return;
    WN.log('resume', 'huỷ khôi phục vì người dùng chọn dòng khác');
    clearPending(true);
  }

  function clearPending(cancelScroll) {
    pending = null;
    if (applyTimer) {
      clearTimeout(applyTimer);
      applyTimer = 0;
    }
    if (cancelScroll && scrollTimer) {
      clearTimeout(scrollTimer);
      scrollTimer = 0;
    }
    clearMark();
  }

  function clearMark() {
    if (markedEl) {
      markedEl.classList.remove('wnfix-resume-mark');
      markedEl = null;
    }
    var content = WN.content();
    if (!content) return;
    var marks = content.querySelectorAll('.wnfix-resume-mark');
    for (var i = 0; i < marks.length; i++) {
      marks[i].classList.remove('wnfix-resume-mark');
    }
  }
});
