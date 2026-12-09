(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  const { RETRY_BACKOFF_MS, createAbortError, isAbortError, abortableSleep, getBaseOrigin, parseChapterNumberFromUrl } = NS.SiteDom;

  function createRateGate(opts) {
    const minSpacingMs = Math.max(20, Number(opts && opts.minSpacingMs) || 60);
    const maxSpacingMs = Math.max(minSpacingMs, Number(opts && opts.maxSpacingMs) || 400);
    let spacingMs = Math.min(maxSpacingMs, Math.max(minSpacingMs, Number(opts && opts.spacingMs) || 80));
    let cooldownUntil = 0;
    let successStreak = 0;
    let lastRequestAt = 0;

    function parseRetryAfter(retryAfterHeader) {
      if (retryAfterHeader == null) return 4000;
      const raw = String(retryAfterHeader).trim();
      if (!raw) return 4000;
      if (/^\d+$/.test(raw)) {
        const ms = parseInt(raw, 10) * 1000;
        return ms > 0 ? Math.min(60000, ms) : 4000;
      }
      const parsedDate = Date.parse(raw);
      if (Number.isFinite(parsedDate)) {
        const delta = parsedDate - Date.now();
        return delta > 0 ? Math.min(60000, delta) : 4000;
      }
      return 4000;
    }

    async function acquire(signal) {
      while (true) {
        if (signal && signal.aborted) {
          throw createAbortError();
        }
        const now = Date.now();
        const nextAllowedAt = Math.max(cooldownUntil, lastRequestAt + spacingMs);
        if (now >= nextAllowedAt) {
          lastRequestAt = now;
          return;
        }
        await abortableSleep(nextAllowedAt - now, signal);
        if (signal && signal.aborted) {
          throw createAbortError();
        }
      }
    }

    function report429(retryAfterHeader) {
      const delayMs = parseRetryAfter(retryAfterHeader);
      cooldownUntil = Math.max(cooldownUntil, Date.now() + delayMs);
      spacingMs = Math.min(maxSpacingMs, spacingMs * 2);
      successStreak = 0;
    }

    function reportSuccess() {
      successStreak += 1;
      if (successStreak >= 20) {
        spacingMs = Math.max(minSpacingMs, Math.floor(spacingMs / 2));
        successStreak = 0;
      }
    }

    return {
      acquire,
      report429,
      reportSuccess
    };
  }

  function parseChaptersFromHtml(chapListHtml, origin) {
    if (!chapListHtml || typeof chapListHtml !== 'string') return [];
    const doc = new DOMParser().parseFromString('<ul>' + chapListHtml + '</ul>', 'text/html');
    const items = doc.querySelectorAll('li.chapter-item');
    const chapters = [];

    for (let i = 0; i < items.length; i++) {
      const li = items[i];
      const a = li.querySelector('a.chapter-item__link');
      const href = a && a.getAttribute('href');
      if (!href) continue;

      let url;
      try {
        url = new URL(href, origin).href;
      } catch (_) {
        continue;
      }

      const idxEl = li.querySelector('.chapter-item__index');
      const idxText = idxEl && idxEl.textContent ? idxEl.textContent.trim() : '';
      const numMatch = url.match(/\/chuong-(\d+(?:\.\d+)?)\/?$/i);
      const key = numMatch ? numMatch[1] : idxText;
      const number = parseFloat(key);
      if (!Number.isFinite(number)) continue;

      const titleEl = li.querySelector('.chapter-item__title');
      const title = (titleEl && titleEl.textContent ? titleEl.textContent.trim() : '') ||
        (a.getAttribute('title') ? a.getAttribute('title').trim() : '') ||
        '';
      const lockedHint = li.classList.contains('chapter-item--locked');
      const priceEl = li.querySelector('.chapter-item__price-text');
      const priceText = priceEl && priceEl.textContent ? priceEl.textContent : '';
      const priceHint = parseFloat(priceText.replace(/[^\d.]/g, '')) || 0;

      chapters.push({
        number,
        key,
        title,
        url,
        lockedHint,
        priceHint
      });
    }

    return chapters;
  }

  async function fetchChaptersAjaxPage(origin, bookMeta, page, gate, signal) {
    const ajaxUrl = origin + '/ajax';
    const body =
      'story_id=' + encodeURIComponent(bookMeta.storyId || '') +
      '&page=' + encodeURIComponent(String(page)) +
      '&slug=' + encodeURIComponent(bookMeta.slug || '') +
      '&type=list_chapter';

    let consecutive429 = 0;
    for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
      await gate.acquire(signal);
      if (signal && signal.aborted) {
        throw createAbortError();
      }

      let res;
      try {
        res = await fetch(ajaxUrl, {
          method: 'POST',
          credentials: 'include',
          headers: {
            'X-Requested-With': 'XMLHttpRequest',
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
          },
          body,
          signal
        });
      } catch (err) {
        if (isAbortError(err) || (signal && signal.aborted)) {
          throw createAbortError();
        }
        if (attempt < RETRY_BACKOFF_MS.length) {
          await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
          continue;
        }
        throw err;
      }

      if (signal && signal.aborted) {
        throw createAbortError();
      }

      if (res.status === 429) {
        consecutive429 += 1;
        gate.report429(res.headers && res.headers.get ? res.headers.get('Retry-After') : null);
        if (consecutive429 > 3) {
          const err = new Error('HTTP 429 Too Many Requests');
          err.fatal = true;
          err.status = 429;
          throw err;
        }
        if (attempt < RETRY_BACKOFF_MS.length) {
          await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
        }
        continue;
      }

      consecutive429 = 0;

      if (res.status === 401 || res.status === 403 || res.status === 404) {
        const err = new Error('HTTP ' + res.status);
        err.fatal = true;
        err.status = res.status;
        throw err;
      }

      if (!res.ok) {
        if (attempt < RETRY_BACKOFF_MS.length) {
          await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
          continue;
        }
        throw new Error('HTTP ' + res.status);
      }

      gate.reportSuccess();
      const data = await res.json();
      if (signal && signal.aborted) {
        throw createAbortError();
      }
      return data;
    }

    throw new Error('Không thể tải danh sách chương trang ' + page);
  }

  async function fetchAllChaptersList(bookMeta, onProgressOrOpts, maybeSignal) {
    let onProgress = null;
    let signal = maybeSignal || null;
    if (typeof onProgressOrOpts === 'function') {
      onProgress = onProgressOrOpts;
    } else if (onProgressOrOpts && typeof onProgressOrOpts === 'object') {
      onProgress = typeof onProgressOrOpts.onProgress === 'function' ? onProgressOrOpts.onProgress : null;
      signal = onProgressOrOpts.signal || signal;
    }

    if (signal && signal.aborted) {
      throw createAbortError();
    }

    const origin = getBaseOrigin(bookMeta && bookMeta.novelUrl);
    const gate = createRateGate();

    const firstData = await fetchChaptersAjaxPage(origin, bookMeta, 1, gate, signal);
    if (signal && signal.aborted) {
      throw createAbortError();
    }

    let pageListMax = 1;
    if (firstData && typeof firstData.page_list === 'string' && firstData.page_list.trim()) {
      const pageDoc = new DOMParser().parseFromString(firstData.page_list, 'text/html');
      pageListMax = parseMaxPageFromDoc(pageDoc);
    }

    const totalPages = Math.max(1, Number(bookMeta && bookMeta.totalPages) || 1, pageListMax);
    const pageResults = new Array(totalPages + 1);
    pageResults[1] = parseChaptersFromHtml(firstData && firstData.chap_list, origin);

    let donePages = 1;
    if (typeof onProgress === 'function') {
      onProgress(donePages, totalPages);
    }

    if (totalPages > 1) {
      const remainingPages = [];
      for (let p = 2; p <= totalPages; p++) {
        remainingPages.push(p);
      }

      let cursor = 0;
      const concurrency = Math.min(3, remainingPages.length);

      const worker = async () => {
        while (cursor < remainingPages.length) {
          if (signal && signal.aborted) {
            throw createAbortError();
          }
          const page = remainingPages[cursor++];
          const data = await fetchChaptersAjaxPage(origin, bookMeta, page, gate, signal);
          if (signal && signal.aborted) {
            throw createAbortError();
          }
          pageResults[page] = parseChaptersFromHtml(data && data.chap_list, origin);
          donePages += 1;
          if (typeof onProgress === 'function') {
            onProgress(donePages, totalPages);
          }
        }
      };

      const workers = [];
      for (let w = 0; w < concurrency; w++) {
        workers.push(worker());
      }
      await Promise.all(workers);
    }

    const byNumber = new Map();
    for (let p = 1; p <= totalPages; p++) {
      const list = pageResults[p];
      if (!Array.isArray(list)) continue;
      for (let i = 0; i < list.length; i++) {
        const ch = list[i];
        if (!byNumber.has(ch.number)) {
          byNumber.set(ch.number, ch);
        }
      }
    }

    return Array.from(byNumber.values()).sort((a, b) => a.number - b.number);
  }

  async function fetchUserBalance(signalOrOpts) {
    const signal = (signalOrOpts && typeof signalOrOpts === 'object' && 'signal' in signalOrOpts)
      ? signalOrOpts.signal
      : signalOrOpts;
    if (signal && signal.aborted) {
      throw createAbortError();
    }

    const loggedOutResult = {
      loggedIn: false,
      email: '',
      xu: 0,
      bonusXu: 0,
      totalXu: 0,
      hasPlan: false,
      planEndDate: null
    };

    let res;
    try {
      res = await fetch(getBaseOrigin() + '/login/info', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'XMLHttpRequest'
        },
        signal
      });
    } catch (err) {
      if (isAbortError(err) || (signal && signal.aborted)) {
        throw createAbortError();
      }
      return loggedOutResult;
    }

    if (signal && signal.aborted) {
      throw createAbortError();
    }
    if (!res || !res.ok) {
      return loggedOutResult;
    }

    let json;
    try {
      json = await res.json();
    } catch (_) {
      return loggedOutResult;
    }

    if (!json || json.status == 0 || !json.data) {
      return loggedOutResult;
    }

    const xu = parseFloat(json.data.point) || 0;
    const bonusXu = parseFloat(json.data.point3) || 0;
    const planEndDate = (json.plan && json.plan.end_date) || null;
    const hasPlan = Boolean(json.plan && json.plan.end_date);

    return {
      loggedIn: true,
      email: json.data.email || '',
      xu,
      bonusXu,
      totalXu: xu + bonusXu,
      hasPlan,
      planEndDate
    };
  }

  function fetchCoverViaGm(coverUrl) {
    return new Promise((resolve) => {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: coverUrl,
          responseType: 'blob',
          timeout: 15000,
          onload: (res) => {
            if (res && res.status >= 200 && res.status < 300 && res.response && res.response.size > 0) {
              resolve(res.response);
            } else {
              resolve(null);
            }
          },
          onerror: () => resolve(null),
          ontimeout: () => resolve(null)
        });
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function fetchCoverBlob(coverUrl) {
    if (!coverUrl) return null;

    if (typeof GM_xmlhttpRequest === 'function') {
      const gmBlob = await fetchCoverViaGm(coverUrl);
      if (gmBlob) return gmBlob;
    }

    try {
      const res = await fetch(coverUrl);
      if (!res || !res.ok) return null;
      const blob = await res.blob();
      return blob && blob.size > 0 ? blob : null;
    } catch (_) {
      return null;
    }
  }

  async function fetchChapterHtml(url, gate, signal, opts) {
    const activeGate = gate || createRateGate();
    const chapterNumber = (opts && opts.chapterNumber !== undefined)
      ? opts.chapterNumber
      : parseChapterNumberFromUrl(url);

    let consecutive429 = 0;

    for (let attempt = 0; attempt <= RETRY_BACKOFF_MS.length; attempt++) {
      await activeGate.acquire(signal);
      if (signal && signal.aborted) {
        throw createAbortError();
      }

      let res;
      try {
        res = await fetch(url, {
          credentials: 'include',
          signal
        });
      } catch (err) {
        if (isAbortError(err) || (signal && signal.aborted)) {
          throw createAbortError();
        }
        if (attempt < RETRY_BACKOFF_MS.length) {
          await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
          continue;
        }
        throw err;
      }

      if (signal && signal.aborted) {
        throw createAbortError();
      }

      if (res.status === 429) {
        consecutive429 += 1;
        activeGate.report429(res.headers && res.headers.get ? res.headers.get('Retry-After') : null);
        if (consecutive429 > 3) {
          const err = new Error('HTTP 429 Too Many Requests');
          err.fatal = true;
          err.status = 429;
          throw err;
        }
        if (attempt < RETRY_BACKOFF_MS.length) {
          await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
        }
        continue;
      }

      consecutive429 = 0;

      if (res.status === 401 || res.status === 403 || res.status === 404) {
        const err = new Error('HTTP ' + res.status);
        err.fatal = true;
        err.status = res.status;
        throw err;
      }

      if (!res.ok) {
        if (attempt < RETRY_BACKOFF_MS.length) {
          await abortableSleep(RETRY_BACKOFF_MS[attempt], signal);
          continue;
        }
        throw new Error('HTTP ' + res.status);
      }

      activeGate.reportSuccess();
      const html = await res.text();
      if (signal && signal.aborted) {
        throw createAbortError();
      }
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return NS.TextCleaner.extractChapterFromDoc(doc, { chapterNumber });
    }

    throw new Error('Không thể tải chương: ' + url);
  }

  NS.SiteApi = {
    getPageContext: NS.SiteDom.getPageContext,
    fetchBookMeta: NS.SiteDom.fetchBookMeta,
    fetchAllChaptersList,
    fetchUserBalance,
    fetchCoverBlob,
    createRateGate,
    fetchChapterHtml,
    unlockVipChapterViaIframe: (url, xu, sig, opts) => NS.SiteUnlock.unlockVipChapterViaIframe(url, xu, sig, opts)
  };
})();
