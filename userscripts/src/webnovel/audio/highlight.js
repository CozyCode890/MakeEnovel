/*
 * highlight.js: tô sáng đúng dòng đang đọc (từ webnovel-audio-fix.user.js 0.1.0).
 *
 * Lỗi của trang: server trả timeline gồm thời lượng (ms) của từng dòng. Trang chia nội dung thành dòng
 * bằng cách cắt ở hai <br> liên tiếp, nhưng banner quảng cáo truyện (div.bastorypush) chèn vào giữa
 * nội dung thay cho một <br>. Bộ chia của trang gặp thẻ div thì đặt lại bộ đếm <br>, nên gộp hai dòng
 * làm một; từ chỗ banner trở đi tô sáng luôn đi trước một dòng.
 * Ở đây: coi mọi thẻ khối là ranh giới dòng, chọn cách chia có số dòng khớp với timeline, không dựng
 * lại lồng nhau khi đổi cỡ chữ, và tô sáng theo sự kiện 'line' của lõi (mỗi khung hình khi trang
 * hiện, theo timeupdate khi tắt màn hình) thay vì chỉ theo timeupdate.
 *
 * Dựng dòng trước khi audio nạp (WN.lines()) được: khi đó chưa có timeline nên chia kiểu "coarse";
 * lúc có timeline mà số dòng không khớp thì gỡ ra chia lại.
 */
WN.define('highlight', function (WN) {
  var INLINE = { A: 1, ABBR: 1, B: 1, CITE: 1, CODE: 1, EM: 1, FONT: 1, I: 1, MARK: 1, Q: 1, S: 1, SMALL: 1, SPAN: 1, STRONG: 1, SUB: 1, SUP: 1, TIME: 1, U: 1 };
  var origBuild = window.buildTTSMap;
  var api = { last: null };

  // tts.js gọi buildTTSMap() bằng tên trần, nên gán lại ở đây là các lời gọi của trang dùng bản này.
  window.buildTTSMap = function () {
    try {
      buildMap();
    } catch (e) {
      WN.warn('highlight', 'dựng map lỗi, dùng bản gốc của trang', e);
      origBuild();
    }
  };
  var audio = WN.audio();
  if (audio.readyState >= 1 && WN.map().length) window.buildTTSMap();

  WN.on('line', function (e) { setActive(e.index); });

  return api;

  function buildMap() {
    var content = WN.content();
    if (!content) return;
    var tl = Array.isArray(window.timelineData)
      ? window.timelineData.map(function (v) { return Math.max(0, parseInt(v, 10) || 0); })
      : [];

    clearActive();
    window.currentActiveIndex = -1;

    var lines, how;
    if (content.querySelector('p > span[data-banquyen]')) {
      // Chương VIP: nội dung là các span[data-banquyen] sắp lại bằng CSS order. Xét chính nội dung
      // chương đang hiện, không xét .unlock__switch--wrapper như trang (phần tử đó nằm ngoài
      // #chapter-c, không đổi khi chuyển chương liền mạch).
      lines = buildVipLines(content);
      how = 'vip';
    } else {
      var r = buildNormalLines(content, tl.length);
      lines = r.lines;
      how = r.how;
    }

    var a = WN.audio();
    var map = computeTimes(lines, tl, a && a.duration);
    window.ttsMap = map.items;
    api.last = { how: how, lines: lines.length, timeline: tl.length, timing: map.mode, scale: +map.scale.toFixed(4) };
    if (tl.length && lines.length !== tl.length) WN.warn('highlight', 'số dòng không khớp timeline, chia theo độ dài chữ', api.last);
    else WN.log('highlight', 'map', api.last);
  }

  function buildNormalLines(content, expected) {
    if (content.dataset.wnfixBuilt === '1') {
      var built = content.querySelectorAll('[data-wnfix-line]');
      var reuse = built.length && (!expected || built.length === expected || content.dataset.wnfixFor === String(expected));
      if (reuse) return { lines: slice(built), how: content.dataset.wnfixHow || 'cached' };
      unwrapOwnLines(content);
    }
    unwrapPageLines(content);

    var coarse = groupNodes(content, false);
    var fine = groupNodes(content, true);
    var groups, how;
    if (!expected || coarse.length === expected) {
      groups = coarse;
      how = 'coarse';
    } else if (fine.length === expected) {
      groups = fine;
      how = 'fine';
    } else {
      var useFine = Math.abs(fine.length - expected) < Math.abs(coarse.length - expected);
      groups = useFine ? fine : coarse;
      how = (useFine ? 'fine' : 'coarse') + '-mismatch';
    }

    var lines = groups.map(wrapGroup);
    content.dataset.wnfixBuilt = '1';
    content.dataset.wnfixHow = how;
    content.dataset.wnfixFor = String(expected || 0);
    return { lines: lines, how: how };
  }

  // Dòng của chương VIP, theo đúng cách của trang (tts.js buildTTSMap): mỗi span[data-banquyen] con
  // trực tiếp của một <p> là một dòng; <p> dạng flex cột (từ 2 span) thì sắp theo CSS order (trang đọc
  // order từ thẻ <style>, ở đây đọc order đã tính của từng span, cùng kết quả).
  function buildVipLines(content) {
    unwrapOwnLines(content);
    var lines = [];
    slice(content.querySelectorAll('p')).forEach(function (p) {
      var spans = slice(p.children).filter(function (c) {
        return c.tagName === 'SPAN' && c.hasAttribute('data-banquyen');
      });
      if (!spans.length) return;
      var st = window.getComputedStyle(p);
      if (st.display === 'flex' && st.flexDirection === 'column' && spans.length >= 2) {
        var keyed = spans.map(function (s, i) {
          return { el: s, order: parseInt(window.getComputedStyle(s).order, 10) || 0, i: i };
        });
        keyed.sort(function (a, b) { return a.order - b.order || a.i - b.i; });
        spans = keyed.map(function (k) { return k.el; });
      }
      spans.forEach(function (s) {
        if (!s.textContent.trim()) return;
        s.classList.add('tts-line');
        s.setAttribute('data-i', String(lines.length));
        lines.push(s);
      });
    });
    return lines;
  }

  // Gỡ các dòng script đã dựng (để chia lại khi có timeline).
  function unwrapOwnLines(content) {
    slice(content.querySelectorAll('[data-wnfix-line]')).reverse().forEach(function (el) {
      el.classList.remove('tts-line', 'tts-active');
      el.removeAttribute('data-i');
      el.removeAttribute('data-wnfix-line');
      if (el.hasAttribute('data-wnfix-wrap')) el.replaceWith.apply(el, slice(el.childNodes));
    });
    delete content.dataset.wnfixBuilt;
    delete content.dataset.wnfixHow;
    delete content.dataset.wnfixFor;
  }

  // Gỡ các span.tts-line mà bản gốc của trang đã dựng (nếu có), trả nội dung về như cũ.
  function unwrapPageLines(content) {
    slice(content.querySelectorAll('span.tts-line')).reverse().forEach(function (sp) {
      sp.replaceWith.apply(sp, slice(sp.childNodes));
    });
  }

  // Chia các node con của nội dung thành từng dòng mà không sửa DOM.
  // fine = true: mỗi <br> là một ranh giới. fine = false: cần hai <br> liền nhau (cách của trang).
  // Thẻ khối (banner, quảng cáo...) luôn là ranh giới và nằm ngoài dòng.
  function groupNodes(content, fine) {
    var groups = [];
    var cur = [];
    var pending = [];
    var br = 0;

    function add(n) {
      if (cur.length) cur = cur.concat(pending);
      pending = [];
      cur.push(n);
      br = 0;
    }
    function flush() {
      if (cur.length) groups.push(cur);
      cur = [];
      pending = [];
      br = 0;
    }

    Array.prototype.forEach.call(content.childNodes, function (n) {
      if (n.nodeType === 3) {
        if (n.textContent.trim()) add(n);
        else if (cur.length) pending.push(n);
        return;
      }
      if (n.nodeType !== 1) return;
      var tag = n.tagName;
      if (tag === 'BR') {
        if (!cur.length) return;
        br++;
        if (fine || br >= 2) flush();
        else pending.push(n);
        return;
      }
      if (INLINE[tag]) {
        if (n.textContent.trim()) add(n);
        else if (cur.length) pending.push(n);
        return;
      }
      flush();
      if (tag === 'P' && n.textContent.trim()) groups.push([n]);
    });
    flush();
    return groups;
  }

  function wrapGroup(g, i) {
    var el;
    if (g.length === 1 && g[0].nodeType === 1 && g[0].tagName === 'P') {
      el = g[0];
    } else {
      el = document.createElement('span');
      el.setAttribute('data-wnfix-wrap', '');
      g[0].parentNode.insertBefore(el, g[0]);
      g.forEach(function (n) { el.appendChild(n); });
    }
    el.classList.add('tts-line');
    el.setAttribute('data-i', String(i));
    el.setAttribute('data-wnfix-line', '');
    return el;
  }

  function computeTimes(lines, tl, duration) {
    var n = lines.length;
    var durs, mode;
    if (n && tl.length === n) {
      durs = tl.map(function (ms) { return ms / 1000; });
      mode = 'timeline';
    } else {
      // Không khớp timeline: chia thời lượng audio theo số ký tự của từng dòng.
      durs = lines.map(function (el) { return Math.max(1, el.textContent.trim().length) * 0.055; });
      mode = 'chars';
    }
    var sum = durs.reduce(function (a, b) { return a + b; }, 0);
    var scale = 1;
    if (isFinite(duration) && duration > 0 && sum > 0) {
      var r = duration / sum;
      if (mode === 'chars' || (r > 0.9 && r < 1.1)) scale = r;
    }
    var items = [];
    var t = 0;
    for (var i = 0; i < n; i++) {
      var d = durs[i] * scale;
      items.push({ el: lines[i], start: t, end: t + d });
      t += d;
    }
    return { items: items, mode: mode, scale: scale };
  }

  function setActive(idx) {
    var map = WN.map();
    var item = idx >= 0 ? map[idx] : null;
    if (item && idx === window.currentActiveIndex && item.el.classList.contains('tts-active')) return;
    clearActive();
    window.currentActiveIndex = item ? idx : -1;
    if (item) item.el.classList.add('tts-active');
  }

  function clearActive() {
    var act = document.querySelectorAll('#chapter-c .tts-active');
    for (var i = 0; i < act.length; i++) act[i].classList.remove('tts-active');
  }

  function slice(list) {
    return Array.prototype.slice.call(list);
  }
});
