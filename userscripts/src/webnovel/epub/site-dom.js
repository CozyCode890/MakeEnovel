(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  const RETRY_BACKOFF_MS = [600, 1500, 3500];
  const CHAPTER_PATH_RE = /^\/([^/]+)\/chuong-(\d+(?:\.\d+)?)\/?$/i;
  const INSUFFICIENT_COINS_RE = /chưa đủ|không đủ|thiếu xu|hết xu|nạp thêm|nạp xu/i;
  const LOGIN_REQUIRED_RE = /đăng nhập/i;

  function createAbortError(message) {
    const msg = message || 'Aborted';
    if (typeof DOMException === 'function') {
      return new DOMException(msg, 'AbortError');
    }
    const err = new Error(msg);
    err.name = 'AbortError';
    return err;
  }

  function isAbortError(err) {
    return Boolean(err && (err.name === 'AbortError' || err.code === 20));
  }

  function abortableSleep(ms, signal) {
    if (signal && signal.aborted) {
      return Promise.reject(createAbortError());
    }
    const delay = Math.max(0, Number(ms) || 0);
    if (delay === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
      let timerId = null;
      const onAbort = () => {
        if (timerId !== null) {
          clearTimeout(timerId);
          timerId = null;
        }
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        reject(createAbortError());
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      timerId = setTimeout(() => {
        timerId = null;
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        resolve();
      }, delay);
    });
  }

  function getBaseOrigin(fallbackUrl) {
    if (fallbackUrl) {
      try {
        const u = new URL(fallbackUrl);
        if (u.origin && u.origin !== 'null') return u.origin;
      } catch (_) {}
    }
    if (typeof location !== 'undefined' && location.origin && location.origin !== 'null') {
      return location.origin;
    }
    return 'https://webnovel.vn';
  }

  function normalizePathname(pathname) {
    const cleaned = String(pathname || '/').replace(/\/+$/, '');
    return cleaned || '/';
  }

  function parseChapterNumberFromUrl(url) {
    if (!url) return undefined;
    try {
      const u = new URL(url, getBaseOrigin());
      const m = u.pathname.match(CHAPTER_PATH_RE);
      return m ? parseFloat(m[2]) : undefined;
    } catch (_) {
      const m = String(url).match(/\/chuong-(\d+(?:\.\d+)?)\/?$/i);
      return m ? parseFloat(m[1]) : undefined;
    }
  }

  function getPageContext() {
    if (typeof location === 'undefined') return null;
    const pathname = location.pathname || '';
    const origin = getBaseOrigin();

    const chapMatch = pathname.match(CHAPTER_PATH_RE);
    if (chapMatch) {
      const slug = chapMatch[1];
      const chapterNumber = parseFloat(chapMatch[2]);
      return {
        type: 'chapter',
        slug,
        chapterKey: chapMatch[2],
        chapterNumber,
        chapterNum: chapterNumber,
        novelUrl: origin + '/' + slug + '/'
      };
    }

    if (
      typeof document !== 'undefined' &&
      (document.querySelector('.book-detail') || document.getElementById('book-detail-title'))
    ) {
      let slug = '';
      if (typeof window !== 'undefined' && typeof window.slug === 'string' && window.slug.trim()) {
        slug = window.slug.trim();
      } else {
        const pathMatch = pathname.match(/^\/([^/]+)(?:\/\d+)?\/?$/);
        slug = pathMatch ? pathMatch[1] : '';
      }
      if (slug) {
        return {
          type: 'novel',
          slug,
          novelUrl: origin + '/' + slug + '/'
        };
      }
    }

    return null;
  }

  function readInlineScriptText(doc) {
    const scripts = doc.querySelectorAll('script:not([src])');
    let combined = '';
    for (let i = 0; i < scripts.length; i++) {
      const text = scripts[i].textContent;
      if (text) {
        combined += '\n' + text;
      }
    }
    return combined;
  }

  function decodeJsStringLiteral(raw) {
    if (!raw) return '';
    return raw
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\\\/g, '\\');
  }

  function findBookJsonLd(doc) {
    const scripts = doc.querySelectorAll('script[type="application/ld+json"]');
    for (let i = 0; i < scripts.length; i++) {
      const raw = (scripts[i].textContent || '').trim();
      if (!raw) continue;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (_) {
        continue;
      }
      const found = findBookObjectInJsonLd(parsed);
      if (found) return found;
    }
    return null;
  }

  function findBookObjectInJsonLd(node) {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        const hit = findBookObjectInJsonLd(node[i]);
        if (hit) return hit;
      }
      return null;
    }
    const typeVal = node['@type'];
    if (typeVal === 'Book' || (Array.isArray(typeVal) && typeVal.includes('Book'))) {
      return node;
    }
    if (Array.isArray(node['@graph'])) {
      const hit = findBookObjectInJsonLd(node['@graph']);
      if (hit) return hit;
    }
    return null;
  }

  function extractAuthorFromJsonLd(bookLd) {
    if (!bookLd || !bookLd.author) return '';
    const author = bookLd.author;
    if (typeof author === 'string') return author.trim();
    if (Array.isArray(author)) {
      const names = author
        .map((item) => (typeof item === 'string' ? item : item && item.name ? String(item.name) : ''))
        .map((s) => s.trim())
        .filter(Boolean);
      return names.join(', ');
    }
    if (typeof author === 'object' && author.name) {
      return String(author.name).trim();
    }
    return '';
  }

  function htmlSummaryToText(summaryEl, doc) {
    if (!summaryEl) return '';
    const rawHtml = summaryEl.innerHTML || '';
    if (!rawHtml.trim()) return '';

    const withNewlines = rawHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?(?:p|div)(?:\s[^>]*)?>/gi, '\n')
      .replace(/<[^>]*>/g, '');

    const tempEl = doc.createElement('div');
    tempEl.innerHTML = withNewlines;
    const decoded = tempEl.textContent || '';

    return decoded
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function parseMaxPageFromDoc(doc) {
    let maxPage = 1;
    if (!doc) return maxPage;

    const links = doc.querySelectorAll('.pagination__link[data-page]');
    for (let i = 0; i < links.length; i++) {
      const n = parseInt(links[i].getAttribute('data-page') || '', 10);
      if (Number.isFinite(n) && n > maxPage) maxPage = n;
    }

    const goBtns = doc.querySelectorAll('.pagination__go-btn[data-max]');
    for (let i = 0; i < goBtns.length; i++) {
      const n = parseInt(goBtns[i].getAttribute('data-max') || '', 10);
      if (Number.isFinite(n) && n > maxPage) maxPage = n;
    }

    return maxPage;
  }

  function extractMetaFromDoc(doc, parsedUrl, canonicalNovelUrl, isCurrentDoc) {
    const scriptText = readInlineScriptText(doc);
    const bookLd = findBookJsonLd(doc);

    const storyIdMatch = scriptText.match(/\bstory_id\s*=\s*['"]?(\d+)['"]?/);
    let storyId = storyIdMatch ? storyIdMatch[1] : '';
    if (!storyId && isCurrentDoc && typeof window !== 'undefined' && window.story_id != null) {
      const winId = String(window.story_id).match(/^\d+$/);
      if (winId) storyId = winId[0];
    }

    const slugMatch = scriptText.match(/\bslug\s*=\s*(['"])([^'"]+)\1/);
    let slug = slugMatch ? slugMatch[2].trim() : '';
    if (!slug && isCurrentDoc && typeof window !== 'undefined' && typeof window.slug === 'string') slug = window.slug.trim();
    if (!slug) slug = parsedUrl.pathname.replace(/^\/+|\/+$/g, '').split('/')[0] || '';

    const detailTitleEl = doc.getElementById('book-detail-title');
    const detailTitle = detailTitleEl && detailTitleEl.textContent ? detailTitleEl.textContent.replace(/\s*-\s*Trang\s+\d+\s*$/i, '').trim() : '';
    const storyNameMatch = scriptText.match(/\bstoryname\s*=\s*(['"])((?:\\.|(?!\1).)*)\1/);
    const inlineTitle = storyNameMatch
      ? decodeJsStringLiteral(storyNameMatch[2]).trim()
      : (isCurrentDoc && typeof window !== 'undefined' && typeof window.storyname === 'string' ? window.storyname.trim() : '');
    const ogTitleMeta = doc.querySelector('meta[property="og:title"]');
    const ogTitle = ogTitleMeta && ogTitleMeta.getAttribute('content') ? ogTitleMeta.getAttribute('content').replace(/\s*-\s*Trang\s+\d+\s*$/i, '').trim() : '';
    const h1El = doc.querySelector('h1');
    const title = detailTitle || inlineTitle || ogTitle || (h1El && h1El.textContent ? h1El.textContent.trim() : '') || '';

    const authorEl = doc.querySelector('.book-detail__author a');
    const author = (authorEl && authorEl.textContent ? authorEl.textContent.trim() : '') || extractAuthorFromJsonLd(bookLd) || '';

    const categories = Array.from(doc.querySelectorAll('.book-detail__genres a.genre')).map((el) => (el.textContent || '').trim()).filter(Boolean);
    const summaryText = htmlSummaryToText(doc.querySelector('.book-detail__summary'), doc);
    const ldDesc = bookLd && typeof bookLd.description === 'string' ? bookLd.description.replace(/\r\n?/g, '\n').trim() : '';
    const description = summaryText || ldDesc || '';

    const ogImg = doc.querySelector('meta[property="og:image"]');
    const coverImg = doc.querySelector('.book-detail__cover img');
    const rawCover = (ogImg && ogImg.getAttribute('content') ? ogImg.getAttribute('content').trim() : '') || (coverImg && coverImg.getAttribute('src') ? coverImg.getAttribute('src').trim() : '');
    let coverUrl = '';
    if (rawCover) { try { coverUrl = new URL(rawCover, canonicalNovelUrl).href; } catch (_) { coverUrl = rawCover; } }

    return { storyId, slug, novelUrl: canonicalNovelUrl, title, author, categories, description, coverUrl, totalPages: parseMaxPageFromDoc(doc) };
  }

  async function fetchBookMeta(novelUrl, opts) {
    const signal = opts && opts.signal ? opts.signal : undefined;
    if (signal && signal.aborted) throw createAbortError();
    const parsedUrl = new URL(novelUrl, getBaseOrigin());
    const canonicalNovelUrl = parsedUrl.origin + normalizePathname(parsedUrl.pathname).replace(/\/+$/, '') + '/';

    const isCurrentDoc = typeof location !== 'undefined' && typeof document !== 'undefined'
      && location.origin === parsedUrl.origin
      && normalizePathname(location.pathname) === normalizePathname(parsedUrl.pathname)
      && !/^\/[^/]+\/\d+\/?$/.test(location.pathname || '')
      && Boolean(document.querySelector('.book-detail'));

    let doc;
    if (isCurrentDoc) {
      doc = document;
    } else {
      const res = await fetch(canonicalNovelUrl, { credentials: 'include', signal });
      if (!res.ok) throw new Error('Không thể tải trang truyện (HTTP ' + res.status + ').');
      doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    }
    return extractMetaFromDoc(doc, parsedUrl, canonicalNovelUrl, isCurrentDoc);
  }

  NS.SiteDom = {
    RETRY_BACKOFF_MS, createAbortError, isAbortError, abortableSleep,
    getBaseOrigin, normalizePathname, parseChapterNumberFromUrl, getPageContext, fetchBookMeta
  };
})();
