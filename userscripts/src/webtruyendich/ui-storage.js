(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const PREFS_KEY = 'wtd_epub_prefs_v1';
  const FAILED_PREFIX = 'wtd_epub_failed_v1:';

  function loadPrefs(fallback) {
    try {
      const raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return { ...fallback };
      return { ...fallback, ...JSON.parse(raw) };
    } catch (_) {
      return { ...fallback };
    }
  }

  function savePrefs(prefs) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch (_) {}
  }

  function makeFailedKey(novelId, sourceId, targetLang) {
    return `${FAILED_PREFIX}${Number(novelId)}:${Number(sourceId)}:${String(targetLang || 'vi').toLowerCase()}`;
  }

  function loadFailedChapters(novelId, sourceId, targetLang) {
    try {
      const raw = localStorage.getItem(makeFailedKey(novelId, sourceId, targetLang));
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter((c) => c && c.slug) : [];
    } catch (_) {
      return [];
    }
  }

  function saveFailedChapters(novelId, sourceId, targetLang, chapters) {
    const key = makeFailedKey(novelId, sourceId, targetLang);
    try {
      if (!Array.isArray(chapters) || chapters.length === 0) {
        localStorage.removeItem(key);
        return;
      }
      const compact = chapters.map((c) => ({
        id: c.id,
        seq: c.seq,
        slug: c.slug,
        title: c.title,
        lastError: c.lastError || ''
      }));
      localStorage.setItem(key, JSON.stringify(compact));
    } catch (_) {}
  }

  function mergeFailedChapters(existing, incoming, validUrls) {
    const map = new Map();
    const valid = validUrls instanceof Set ? validUrls : new Set();
    const addList = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let i = 0; i < arr.length; i++) {
        const c = arr[i];
        if (!c || !c.slug || valid.has(c.slug)) continue;
        map.set(c.slug, c);
      }
    };
    addList(existing);
    addList(incoming);
    return Array.from(map.values()).sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0));
  }

  NS.UiStorage = {
    loadPrefs,
    savePrefs,
    loadFailedChapters,
    saveFailedChapters,
    mergeFailedChapters
  };
})();
