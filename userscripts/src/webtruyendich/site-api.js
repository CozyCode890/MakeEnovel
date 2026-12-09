(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const C = NS.SiteConstants;

  function getTranslatorsForMode(apiMode, isFree) {
    if (apiMode === 'reader' && isFree) {
      return C.TRANSLATORS.filter((t) => t.supportsFree);
    }
    return C.TRANSLATORS.filter((t) => t.supportsKey);
  }

  function detectPageMode(pathname) {
    const p = String(pathname || (typeof location !== 'undefined' ? location.pathname : ''));
    const ebookMatch = p.match(/^\/truyen\/([^/]+)\/ebook\/?$/i);
    if (ebookMatch) {
      return { mode: 'ebook', slug: decodeURIComponent(ebookMatch[1]), chapterSlug: null };
    }
    const novelMatch = p.match(/^\/truyen\/([^/]+)\/?$/i);
    if (novelMatch) {
      return { mode: 'novel', slug: decodeURIComponent(novelMatch[1]), chapterSlug: null };
    }
    const chapterMatch = p.match(/^\/truyen\/([^/]+)\/(.+?)\/?$/i);
    if (chapterMatch) {
      const restParts = chapterMatch[2].split('/').filter(Boolean);
      const lastSeg = restParts[restParts.length - 1] || '';
      return { mode: 'chapter', slug: decodeURIComponent(chapterMatch[1]), chapterSlug: decodeURIComponent(lastSeg) };
    }
    return { mode: 'other', slug: null, chapterSlug: null };
  }

  function hasHumanPass(cookieStr) {
    const raw = typeof cookieStr === 'string'
      ? cookieStr
      : (typeof document !== 'undefined' ? document.cookie : '');
    const m = raw.match(/(?:^|;\s*)cf_pass_exp=(\d+)/);
    if (!m) return false;
    const exp = Number(m[1]);
    return Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000) + 10;
  }

  function unwrapAstroValue(v) {
    if (!Array.isArray(v) || v.length !== 2) return v;
    const [tag, val] = v;
    if (tag === 1 && Array.isArray(val)) return val.map(unwrapAstroValue);
    if (tag === 0 && val && typeof val === 'object' && !Array.isArray(val)) {
      const out = {};
      for (const k of Object.keys(val)) out[k] = unwrapAstroValue(val[k]);
      return out;
    }
    return val;
  }

  function parseAstroIslandProps(island) {
    if (!island) return null;
    const rawProps = island.getAttribute('props');
    if (!rawProps) return null;
    try {
      const parsed = JSON.parse(rawProps);
      const out = {};
      for (const k of Object.keys(parsed)) out[k] = unwrapAstroValue(parsed[k]);
      return out;
    } catch (_) {
      return null;
    }
  }

  function extractNovelProps(doc) {
    const rootDoc = doc || document;
    const ebookIsland = rootDoc.querySelector('astro-island[component-url*="EbookBuilder"]');
    let merged = {};
    if (ebookIsland) {
      merged = parseAstroIslandProps(ebookIsland) || {};
    } else {
      const islands = rootDoc.querySelectorAll('astro-island[props]');
      for (let i = 0; i < islands.length; i++) {
        const p = parseAstroIslandProps(islands[i]);
        if (p) Object.assign(merged, p);
      }
    }

    const novelId = Number(merged.novelId ?? merged.novel_id);
    if (!Number.isFinite(novelId) || novelId <= 0) return null;

    const imgEl = rootDoc.querySelector('img[src*="/thumb/"], img[src*="cdn.jsdelivr.net"]');
    const ogImg = rootDoc.querySelector('meta[property="og:image"]');
    const coverUrl = (imgEl && imgEl.getAttribute('src')) || (ogImg && ogImg.getAttribute('content')) || '';
    const defaultSourceId = Number(merged.defaultSourceId ?? merged.sourceId ?? merged.source_id);

    return {
      novelId,
      novelTitle: String(merged.novelTitle || merged.novel_title || ''),
      novelSlug: String(merged.novelSlug || merged.novel_slug || ''),
      author: String(merged.author || ''),
      description: String(merged.description || ''),
      locale: String(merged.locale || 'vi'),
      defaultSourceId: Number.isFinite(defaultSourceId) && defaultSourceId > 0 ? defaultSourceId : 4,
      defaultSourceName: String(merged.defaultSourceName || merged.sourceName || ''),
      sources: Array.isArray(merged.sources) ? merged.sources : [],
      coverUrl
    };
  }

  async function loadNovelPropsForPage(pageInfo, doc) {
    const fromDom = extractNovelProps(doc || document);
    if (fromDom && fromDom.novelTitle && fromDom.sources.length > 0) return fromDom;

    const slug = pageInfo && pageInfo.slug;
    if (!slug) return fromDom;
    const sourceOverride = fromDom && fromDom.defaultSourceId ? { defaultSourceId: fromDom.defaultSourceId } : {};

    try {
      const cachedRaw = sessionStorage.getItem(C.META_CACHE_PREFIX + slug);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw);
        if (cached && Number.isFinite(cached.novelId) && cached.novelId > 0) {
          return { ...cached, ...sourceOverride };
        }
      }
    } catch (_) {}

    try {
      const res = await fetch(`/truyen/${encodeURIComponent(slug)}/ebook`, { method: 'GET', credentials: 'include' });
      if (res.ok) {
        const parsedDoc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const fromEbook = extractNovelProps(parsedDoc);
        if (fromEbook && Number.isFinite(fromEbook.novelId)) {
          try { sessionStorage.setItem(C.META_CACHE_PREFIX + slug, JSON.stringify(fromEbook)); } catch (_) {}
          return { ...fromEbook, ...sourceOverride };
        }
      }
    } catch (_) {}

    return fromDom;
  }

  function readSiteTranslatorPrefs() {
    const defaults = { translator: 'gemini-4', isFree: true, useMemory: true, targetLang: '' };
    try {
      const raw = localStorage.getItem('novels_translator_prefs_v2');
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const validIds = new Set(C.TRANSLATORS.map((t) => t.id));
      const translator = validIds.has(parsed.translator) ? parsed.translator : defaults.translator;
      const isFree = typeof parsed.isFree === 'boolean' ? parsed.isFree : defaults.isFree;
      const useMemory = translator === 'google' ? false : (typeof parsed.useMemory === 'boolean' ? parsed.useMemory : true);
      return { translator, isFree, useMemory, targetLang: typeof parsed.targetLang === 'string' ? parsed.targetLang : '' };
    } catch (_) {
      return defaults;
    }
  }

  async function fetchMe() {
    const res = await fetch('/api/me', { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include' });
    if (!res.ok) return { authenticated: false, username: '', geminiKeys: 0, maxConcurrency: 1 };
    const data = await res.json().catch(() => ({}));
    const username = typeof data.username === 'string' ? data.username.trim() : '';
    const geminiKeys = Number(data?.api_key_counts?.gemini) || 0;
    return {
      authenticated: Boolean(username),
      username,
      geminiKeys,
      maxConcurrency: Math.min(Math.max(1, geminiKeys || 1), 10),
      raw: data
    };
  }

  function decodeTocRows(rows) {
    if (!Array.isArray(rows)) return [];
    const list = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!Array.isArray(r) || r.length < 5) continue;
      const flags = Number(r[4]) || 0;
      const slug = String(r[2] || '');
      if (!slug || (flags & 1) !== 0 || (flags & 4) === 0) continue;
      const seq = r[1] != null ? Number(r[1]) : (i + 1);
      list.push({
        id: Number(r[0]),
        seq,
        slug,
        title: String(r[3] || `Chương ${seq}`),
        flags,
        isVip: (flags & 2) !== 0,
        isTranslated: (flags & 8) !== 0
      });
    }
    return list;
  }

  async function fetchToc(novelId, sourceId, signal) {
    const url = `/data/toc.json?novelId=${encodeURIComponent(novelId)}&sourceId=${encodeURIComponent(sourceId)}`;
    const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' }, credentials: 'include', signal });
    if (!res.ok) throw new Error(`Không thể tải mục lục (HTTP ${res.status})`);
    const data = await res.json();
    const chapters = decodeTocRows(data.rows);
    return {
      sourceId: Number(data.sourceId || sourceId),
      sourceName: String(data.sourceName || ''),
      totalRaw: Number(data.total || chapters.length),
      etag: data.etag || '',
      chapters
    };
  }

  function makeApiError(message, options) {
    const opts = options || {};
    const err = new Error(message);
    err.code = opts.code || '';
    err.status = opts.status || 0;
    err.fatal = Boolean(opts.fatal);
    err.captchaRequired = Boolean(opts.captchaRequired);
    err.retryAfterSec = Number(opts.retryAfterSec) || 0;
    return err;
  }

  function validateChapterContent(text, minValidChars) {
    const threshold = Number.isFinite(minValidChars) ? Math.max(1, minValidChars) : C.MIN_VALID_CHARS;
    const trimmed = String(text || '').trim();
    if (trimmed.length < threshold) {
      return { ok: false, reason: `Nội dung quá ngắn (${trimmed.length} < ${threshold} ký tự)`, fatal: false };
    }
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed);
        if (obj && (obj.code === 'ALL_KEYS_EXHAUSTED' || obj.error || obj.detail)) {
          const isCaptcha = obj.code === 'CAPTCHA_REQUIRED' || obj.code === 'CAPTCHA_FAILED';
          return {
            ok: false,
            reason: obj.detail || obj.error || obj.code || 'Lỗi JSON từ server',
            code: obj.code || '',
            fatal: obj.code === 'ALL_KEYS_EXHAUSTED' || isCaptcha,
            captchaRequired: isCaptcha
          };
        }
      } catch (_) {}
    }
    const lower = trimmed.toLowerCase();
    for (let i = 0; i < C.ERROR_PATTERNS.length; i++) {
      const pat = C.ERROR_PATTERNS[i];
      if (lower.includes(pat.toLowerCase())) {
        const isCaptcha = pat === 'CAPTCHA';
        const fatal = isCaptcha || pat === 'All API keys have exhausted' || pat === 'Vui lòng đăng nhập';
        return { ok: false, reason: `Phát hiện lỗi trong nội dung: ${pat}`, fatal, captchaRequired: isCaptcha };
      }
    }
    if (C.ERROR_JSON_RE.test(trimmed)) {
      return { ok: false, reason: 'Phát hiện chuỗi JSON error trong nội dung', fatal: false };
    }
    return { ok: true, content: trimmed };
  }

  function classifyStreamLine(rawLine, onStatus) {
    const line = rawLine.replace(/\r$/, '');
    if (line.startsWith('@@STATUS:')) {
      try {
        const evt = JSON.parse(line.slice(9));
        if (typeof onStatus === 'function') onStatus(evt);
      } catch (_) {}
      return { skip: true };
    }
    if (line.trim() === '[END]') return { skip: true };
    const hasPrefix = C.ERROR_PREFIXES.some((p) => line.startsWith(p));
    if (hasPrefix || line.includes('You exceeded your current quota')) {
      const isAllKeys = line.includes('ALL_KEYS_EXHAUSTED') || line.includes('All API keys have exhausted');
      const isCaptcha = /captcha/i.test(line);
      throw makeApiError(line.trim() || 'Stream error', {
        code: isAllKeys ? 'ALL_KEYS_EXHAUSTED' : (isCaptcha ? 'CAPTCHA_REQUIRED' : 'STREAM_ERROR'),
        fatal: isAllKeys || isCaptcha,
        captchaRequired: isCaptcha
      });
    }
    return { skip: false, line };
  }

  function finalizeProse(proseLines, minValidChars) {
    const joined = proseLines.join('\n').replace(/\r?\n*\[END\]\s*$/u, '').trim();
    const check = validateChapterContent(joined, minValidChars);
    if (!check.ok) {
      throw makeApiError(check.reason, { code: check.code || 'CORRUPTED', fatal: check.fatal, captchaRequired: check.captchaRequired });
    }
    return check.content;
  }

  function parseStreamLines(rawText, onStatus, minValidChars) {
    const lines = String(rawText || '').split('\n');
    const proseLines = [];
    for (let i = 0; i < lines.length; i++) {
      const item = classifyStreamLine(lines[i], onStatus);
      if (!item.skip) proseLines.push(item.line);
    }
    return finalizeProse(proseLines, minValidChars);
  }

  function extractHttpErrorInfo(res, errJson) {
    const detailObj = (errJson && typeof errJson.detail === 'object' && errJson.detail !== null) ? errJson.detail : null;
    const detail = (detailObj && (detailObj.message || detailObj.detail || detailObj.error))
      || (typeof errJson?.detail === 'string' ? errJson.detail : '')
      || errJson?.message || errJson?.error || `HTTP ${res.status}`;
    const code = (detailObj && detailObj.code) || errJson?.code || '';
    const retryAfterSec = Number(
      (detailObj && (detailObj.retry_after ?? detailObj.min_wait_seconds))
      ?? errJson?.retry_after ?? errJson?.min_wait_seconds ?? res.headers.get('Retry-After') ?? 0
    ) || 0;
    return { detail, code, retryAfterSec };
  }

  async function readWithTimeout(reader, timeoutMs) {
    if (!timeoutMs || timeoutMs <= 0) return reader.read();
    let timer = null;
    try {
      return await Promise.race([
        reader.read(),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            reject(makeApiError(`Quá thời gian chờ phản hồi (${Math.round(timeoutMs / 1000)}s)`, { code: 'IDLE_TIMEOUT', fatal: false }));
          }, timeoutMs);
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function readStreamResponse(res, options) {
    const { onStatus, idleTimeoutMs = 0, ttfbTimeoutMs = 0, minValidChars } = options || {};
    if (!res.body || typeof res.body.getReader !== 'function') {
      return parseStreamLines(await res.text(), onStatus, minValidChars);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const proseLines = [];
    let receivedFirst = false;

    const handleLine = async (rawLine) => {
      try {
        const item = classifyStreamLine(rawLine, onStatus);
        if (!item.skip) proseLines.push(item.line);
      } catch (err) {
        try { await reader.cancel(); } catch (_) {}
        throw err;
      }
    };

    try {
      while (true) {
        const timeout = !receivedFirst && ttfbTimeoutMs > 0 ? ttfbTimeoutMs : idleTimeoutMs;
        const { value, done } = await readWithTimeout(reader, timeout);
        if (done) break;
        receivedFirst = true;
        buffer += decoder.decode(value, { stream: true });
        let nlIdx = buffer.indexOf('\n');
        while (nlIdx !== -1) {
          await handleLine(buffer.slice(0, nlIdx));
          buffer = buffer.slice(nlIdx + 1);
          nlIdx = buffer.indexOf('\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.length > 0) await handleLine(buffer);
    } finally {
      try { reader.releaseLock(); } catch (_) {}
    }

    return finalizeProse(proseLines, minValidChars);
  }

  async function syncChapterMemory(payload, signal) {
    try {
      await fetch('/api/syncChapterMemory', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload),
        signal
      });
    } catch (_) {}
  }

  async function fetchChapterStream(payload, options) {
    const { signal, onStatus, minValidChars } = options || {};
    if (payload.use_memory) await syncChapterMemory(payload, signal);

    const res = await fetch('/api/getChapterStreamEbook', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify(payload),
      signal
    });
    if (!res.ok) {
      let errJson = null;
      try { errJson = await res.json(); } catch (_) {}
      const { detail, code, retryAfterSec } = extractHttpErrorInfo(res, errJson);
      const fatal = code === 'ALL_KEYS_EXHAUSTED' || [400, 401, 403, 404].includes(res.status);
      throw makeApiError(detail, { code, status: res.status, fatal, retryAfterSec });
    }
    return readStreamResponse(res, { onStatus, minValidChars });
  }

  async function fetchChapterReaderStream(payload, options) {
    const {
      signal,
      onStatus,
      minValidChars,
      idleTimeoutMs = C.READER_IDLE_TIMEOUT_MS,
      ttfbTimeoutMs = C.READER_TTFB_TIMEOUT_MS
    } = options || {};

    const res = await fetch('/api/getChapterStream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        novel_id: payload.novel_id,
        source_id: payload.source_id,
        chapter_url: payload.chapter_url,
        translator: payload.translator,
        is_free: Boolean(payload.is_free),
        use_memory: Boolean(payload.use_memory),
        target_lang: payload.target_lang,
        is_retranslate: false
      }),
      signal
    });
    if (!res.ok) {
      let errJson = null;
      try { errJson = await res.json(); } catch (_) {}
      const { detail, code, retryAfterSec } = extractHttpErrorInfo(res, errJson);
      const isCaptcha = res.status === 403 && (code === 'CAPTCHA_REQUIRED' || code === 'CAPTCHA_FAILED' || /captcha/i.test(detail));
      const isFatal = isCaptcha || code === 'ALL_KEYS_EXHAUSTED' || [400, 401, 403, 404].includes(res.status);
      throw makeApiError(detail, { code: isCaptcha ? 'CAPTCHA_REQUIRED' : code, status: res.status, fatal: isFatal, captchaRequired: isCaptcha, retryAfterSec });
    }

    const cacheStatus = String(res.headers.get('X-Translation-Cache') || '').toUpperCase();
    const content = await readStreamResponse(res, { onStatus, minValidChars, idleTimeoutMs, ttfbTimeoutMs });
    return { content, cacheStatus };
  }

  NS.SiteApi = {
    MIN_VALID_CHARS: C.MIN_VALID_CHARS,
    READER_IDLE_TIMEOUT_MS: C.READER_IDLE_TIMEOUT_MS,
    READER_TTFB_TIMEOUT_MS: C.READER_TTFB_TIMEOUT_MS,
    TRANSLATORS: C.TRANSLATORS,
    TARGET_LANGS: C.TARGET_LANGS,
    getTranslatorsForMode,
    detectPageMode,
    hasHumanPass,
    unwrapAstroValue,
    extractNovelProps,
    loadNovelPropsForPage,
    readSiteTranslatorPrefs,
    fetchMe,
    decodeTocRows,
    fetchToc,
    validateChapterContent,
    parseStreamLines,
    syncChapterMemory,
    fetchChapterStream,
    fetchChapterReaderStream,
    fetchCoverAsJpeg: (url) => NS.SiteCover.fetchCoverAsJpeg(url)
  };
})();
