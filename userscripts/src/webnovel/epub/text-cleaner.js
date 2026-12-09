(function () {
  'use strict';
  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  const GENERIC_TITLE = /^\s*(?:ch(?:ươ|uo|ư)ng\s*\d+(?:[.,]\d+)?\s*[:：.\-–—]?)?\s*$/iu;
  const CHAPTER_LINE = /^\s*ch(?:ươ|uo|ư)ng\s*(\d+(?:[.,]\d+)?)(?:\s*[:：.\-–—]\s*(.*))?\s*$/iu;
  const HEADER = /^\s*ch(?:ươ|uo|ư)ng\s*(\d+(?:[.,]\d+)?)\s*[:：.\-–—]?\s*(.*?)\s*$/iu;

  const TRIM_CTRL = /^[\s\u0000-\u0020]+|[\s\u0000-\u0020]+$/g;
  const INLINE = new Set([
    'A', 'ABBR', 'B', 'CITE', 'CODE', 'EM', 'FONT', 'I', 'MARK',
    'Q', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U'
  ]);
  const JUNK_SELECTOR = '.bastorypush, .storypush, .unlock__full, .unlock__chapter, script, style, iframe, .ads';

  function stripInvalidXmlChars(str) {
    if (str == null) return '';
    const s = String(str);
    let out = '';
    for (const ch of s) {
      const cp = ch.codePointAt(0);
      if (
        cp === 0x9 ||
        cp === 0xA ||
        cp === 0xD ||
        (cp >= 0x20 && cp <= 0xD7FF) ||
        (cp >= 0xE000 && cp <= 0xFFFD) ||
        (cp >= 0x10000 && cp <= 0x10FFFF)
      ) {
        out += ch;
      }
    }
    return out;
  }

  function escapeXml(str) {
    return stripInvalidXmlChars(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeText(str) {
    if (str == null) return '';
    return stripInvalidXmlChars(String(str).normalize('NFC'));
  }

  function titleFrom(bodyText, chapterKey) {
    if (!bodyText) return null;
    const chapter = parseFloat(String(chapterKey).replace(',', '.'));
    if (Number.isNaN(chapter)) return null;

    const lines = String(bodyText).normalize('NFC').split(/\r?\n/);
    let seen = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      if (++seen > 8) break;
      const m = HEADER.exec(line);
      if (!m) continue;
      const num = parseFloat(m[1].replace(',', '.'));
      if (num !== chapter) continue;
      const title = m[2].trim().slice(0, 200);
      return title || null;
    }
    return null;
  }

  function resolveChapterTitle(rawTitle, bodyText, chapterKey) {
    let resolved = rawTitle == null ? '' : String(rawTitle).trim();
    if (!resolved || GENERIC_TITLE.test(resolved)) {
      const extracted = titleFrom(bodyText, chapterKey);
      if (extracted) resolved = extracted;
    }

    const prefix = 'Chương ' + String(chapterKey);
    let displayTitle;
    if (!resolved || GENERIC_TITLE.test(resolved)) {
      displayTitle = prefix;
    } else if (CHAPTER_LINE.test(resolved)) {
      displayTitle = resolved;
    } else {
      displayTitle = prefix + ': ' + resolved;
    }
    return stripInvalidXmlChars(displayTitle);
  }

  /**
   * Clean raw lines into normalized paragraphs, dropping a leading duplicate "Chương N" header.
   * @param {Array<string>} lines
   * @param {number|string|null|undefined} chapterNumber
   * @returns {Array<string>}
   */
  function cleanParagraphsFromLines(lines, chapterNumber) {
    if (!Array.isArray(lines)) return [];
    const targetNum = chapterNumber != null && chapterNumber !== ''
      ? Number(typeof chapterNumber === 'string' ? chapterNumber.replace(',', '.') : chapterNumber)
      : NaN;

    let checkedFirst = false;
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (raw == null) continue;
      let line = String(raw).normalize('NFC').replace(TRIM_CTRL, '');
      line = stripInvalidXmlChars(line).replace(TRIM_CTRL, '');
      if (!line) continue;

      if (!checkedFirst) {
        checkedFirst = true;
        if (!Number.isNaN(targetNum)) {
          const m = CHAPTER_LINE.exec(line);
          if (m && parseFloat(m[1].replace(',', '.')) === targetNum) {
            continue;
          }
        }
      }
      out.push(line);
    }
    return out;
  }

  function extractVipLines(rootEl, win) {
    const lines = [];
    const ps = rootEl.querySelectorAll('p');
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      let spans = [];
      const children = p.children;
      for (let j = 0; j < children.length; j++) {
        const c = children[j];
        if (c.tagName === 'SPAN' && c.hasAttribute('data-banquyen')) {
          spans.push(c);
        }
      }
      if (!spans.length) continue;

      const cs = win.getComputedStyle(p);
      if (cs.display === 'flex' && cs.flexDirection === 'column' && spans.length >= 2) {
        const keyed = spans.map((s, idx) => ({
          el: s,
          order: parseInt(win.getComputedStyle(s).order, 10) || 0,
          idx
        }));
        keyed.sort((a, b) => a.order - b.order || a.idx - b.idx);
        spans = keyed.map(k => k.el);
      }

      for (let j = 0; j < spans.length; j++) {
        const txt = spans[j].textContent;
        if (txt && txt.trim()) {
          lines.push(txt);
        }
      }
    }
    return lines;
  }

  function extractVipFromDetachedDoc(doc, content) {
    const hostDoc = typeof document !== 'undefined' ? document : doc;
    const host = hostDoc.createElement('div');
    host.style.cssText = 'position:fixed; left:-99999px; top:-99999px; width:800px; visibility:hidden; pointer-events:none;';
    const shadow = host.attachShadow({ mode: 'open' });

    const styles = doc.querySelectorAll('style');
    for (let i = 0; i < styles.length; i++) {
      const st = styles[i];
      if (st.textContent && st.textContent.indexOf('data-banquyen') !== -1) {
        shadow.appendChild(hostDoc.importNode(st, true));
      }
    }

    const clonedContent = hostDoc.importNode(content, true);
    shadow.appendChild(clonedContent);
    (hostDoc.body || hostDoc.documentElement).appendChild(host);

    const win = hostDoc.defaultView || window;
    try {
      return extractVipLines(clonedContent, win);
    } finally {
      host.remove();
    }
  }

  function extractInlineText(el) {
    let out = '';
    const children = el.childNodes;
    for (let i = 0; i < children.length; i++) {
      const ch = children[i];
      if (ch.nodeType === 3) {
        out += ch.nodeValue || '';
      } else if (ch.nodeType === 1) {
        if (ch.tagName === 'BR') {
          out += '\n';
        } else if (ch.tagName !== 'SCRIPT' && ch.tagName !== 'STYLE') {
          out += extractInlineText(ch);
        }
      }
    }
    return out;
  }

  function extractNormalLines(content) {
    const cloned = content.cloneNode(true);
    const junk = cloned.querySelectorAll(JUNK_SELECTOR);
    for (let i = 0; i < junk.length; i++) {
      junk[i].remove();
    }

    const rawLines = [];
    let cur = '';
    let brCount = 0;

    function pushSplitLines(text) {
      const parts = text.split(/\r?\n/);
      for (let i = 0; i < parts.length; i++) {
        const trimmed = parts[i].trim();
        if (trimmed) rawLines.push(trimmed);
      }
    }

    function flushCur() {
      if (cur) {
        pushSplitLines(cur);
        cur = '';
      }
      brCount = 0;
    }

    const nodes = cloned.childNodes;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.nodeType === 3) {
        const txt = node.nodeValue || '';
        if (txt.trim()) {
          if (brCount === 1 && cur) cur += '\n';
          cur += txt;
          brCount = 0;
        } else if (cur && brCount === 0) {
          cur += txt;
        }
        continue;
      }
      if (node.nodeType !== 1) continue;

      const tag = node.tagName;
      if (tag === 'BR') {
        if (!cur.trim()) {
          cur = '';
          brCount = 0;
          continue;
        }
        brCount++;
        if (brCount >= 2) flushCur();
        continue;
      }

      if (INLINE.has(tag)) {
        const txt = extractInlineText(node);
        if (txt.trim()) {
          if (brCount === 1 && cur) cur += '\n';
          cur += txt;
          brCount = 0;
        } else if (cur && brCount === 0) {
          cur += txt;
        }
        continue;
      }

      flushCur();
      if (tag === 'P' && !node.classList.contains('storypush') && !node.classList.contains('bastorypush')) {
        pushSplitLines(extractInlineText(node));
      }
    }
    flushCur();
    return rawLines;
  }

  function hasLockedScriptFlag(doc) {
    const scripts = doc.querySelectorAll ? doc.querySelectorAll('script') : [];
    for (let i = 0; i < scripts.length; i++) {
      const txt = scripts[i].textContent;
      if (txt && /\bIS_LOCKED_CHAPTER\s*=\s*true\b/.test(txt)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Parse an unlock button (#click-to-show) to determine cost, price certainty,
   * whether it is a 0-Xu click-to-open chapter, or requires login.
   * @param {Element|null} btn
   * @returns {{ xuCost: number, priceKnown: boolean, isFreeClick: boolean, requiresLogin: boolean, buttonText: string }}
   */
  function parseUnlockButton(btn) {
    if (!btn) {
      return {
        xuCost: 0,
        priceKnown: false,
        isFreeClick: false,
        requiresLogin: false,
        buttonText: ''
      };
    }

    const rawAttr = btn.getAttribute ? btn.getAttribute('data-xu') : null;
    const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
    const requiresLogin = /đăng\s*nhập/i.test(text);

    let xuCost = 0;
    let priceKnown = false;

    if (rawAttr !== null && String(rawAttr).trim() !== '') {
      const attrNum = parseFloat(String(rawAttr).trim().replace(',', '.'));
      if (Number.isFinite(attrNum) && attrNum >= 0) {
        xuCost = attrNum;
        priceKnown = true;
      }
    }

    const textMatch = text.match(/(\d+(?:[.,]\d+)?)\s*xu\b/i);
    if (textMatch) {
      const parsedTextXu = parseFloat(textMatch[1].replace(',', '.'));
      if (Number.isFinite(parsedTextXu) && parsedTextXu >= 0) {
        xuCost = parsedTextXu;
        priceKnown = true;
      }
    }

    if (!priceKnown && /\(\s*0\s*đ\s*\)/i.test(text)) {
      xuCost = 0;
      priceKnown = true;
    }

    const isFreeClick = !requiresLogin && priceKnown && xuCost === 0;

    return {
      xuCost: priceKnown ? xuCost : 0,
      priceKnown,
      isFreeClick,
      requiresLogin,
      buttonText: text
    };
  }

  /**
   * Extract chapter title, lock state, and clean paragraphs from a chapter DOM Document.
   * @param {Document} doc
   * @param {{ chapterNumber?: number|string, liveWindow?: Window }} [opts]
   * @returns {{ isLocked: boolean, isFreeClick: boolean, priceKnown: boolean, requiresLogin: boolean, xuCost: number, unlockButtonText: string, title: string, paragraphs: string[], hasContent: boolean }}
   */
  function extractChapterFromDoc(doc, opts) {
    opts = opts || {};
    if (!doc) {
      return {
        isLocked: false,
        isFreeClick: false,
        priceKnown: true,
        requiresLogin: false,
        xuCost: 0,
        unlockButtonText: '',
        title: '',
        paragraphs: [],
        hasContent: false
      };
    }

    let title = '';
    const chapEl = doc.querySelector ? doc.querySelector('.reader__chapter') : null;
    if (chapEl && chapEl.textContent) {
      title = chapEl.textContent.replace(/\s+/g, ' ').trim();
    }
    if (!title && doc.title) {
      title = String(doc.title).split(' - ')[0].trim();
    }
    title = stripInvalidXmlChars(title);

    const unlockBtn = doc.getElementById ? doc.getElementById('click-to-show') : null;
    if (unlockBtn) {
      const btnInfo = parseUnlockButton(unlockBtn);
      return {
        isLocked: true,
        isFreeClick: btnInfo.isFreeClick,
        priceKnown: btnInfo.priceKnown,
        requiresLogin: btnInfo.requiresLogin,
        xuCost: btnInfo.xuCost,
        unlockButtonText: btnInfo.buttonText,
        title,
        paragraphs: [],
        hasContent: false
      };
    }

    const content = doc.getElementById ? doc.getElementById('chapter-c') : null;
    const lockedByScript = hasLockedScriptFlag(doc);

    if (!content) {
      return {
        isLocked: lockedByScript,
        isFreeClick: false,
        priceKnown: !lockedByScript,
        requiresLogin: false,
        xuCost: 0,
        unlockButtonText: '',
        title,
        paragraphs: [],
        hasContent: false
      };
    }

    let rawLines;
    if (content.querySelector('p > span[data-banquyen]')) {
      rawLines = opts.liveWindow
        ? extractVipLines(content, opts.liveWindow)
        : extractVipFromDetachedDoc(doc, content);
    } else {
      rawLines = extractNormalLines(content);
    }

    if (lockedByScript && rawLines.length === 0) {
      return {
        isLocked: true,
        isFreeClick: false,
        priceKnown: false,
        requiresLogin: false,
        xuCost: 0,
        unlockButtonText: '',
        title,
        paragraphs: [],
        hasContent: false
      };
    }

    const paragraphs = cleanParagraphsFromLines(
      rawLines,
      opts.chapterNumber != null ? opts.chapterNumber : null
    );

    return {
      isLocked: false,
      isFreeClick: false,
      priceKnown: true,
      requiresLogin: false,
      xuCost: 0,
      unlockButtonText: '',
      title,
      paragraphs,
      hasContent: paragraphs.length > 0
    };
  }

  function sanitizeFileName(name, maxLen = 100) {
    if (name == null) return 'webnovel-book';
    let s = stripInvalidXmlChars(String(name).normalize('NFC'))
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+|[.\s]+$/g, '');
    if (maxLen > 0 && s.length > maxLen) {
      s = s.slice(0, maxLen).replace(/^[.\s]+|[.\s]+$/g, '');
    }
    return s || 'webnovel-book';
  }

  NS.TextCleaner = {
    stripInvalidXmlChars,
    escapeXml,
    normalizeText,
    titleFrom,
    resolveChapterTitle,
    cleanParagraphsFromLines,
    parseUnlockButton,
    extractChapterFromDoc,
    sanitizeFileName,
    GENERIC_TITLE,
    CHAPTER_LINE,
    HEADER
  };
})();
