(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const DB_NAME = 'wtd_epub_cache_v1';
  const DB_VERSION = 1;
  const STORE_NAME = 'chapters';
  const INDEX_BY_SCOPE = 'by_scope';
  const MIN_VALID_CHARS = 200;

  let dbPromise = null;
  let useMemoryFallback = false;
  // Map<scopeKey, Map<chapterUrl, record>>
  const memoryStore = new Map();

  function normalizeScope(novelId, sourceId, targetLang) {
    return {
      novelId: Number(novelId),
      sourceId: Number(sourceId),
      targetLang: String(targetLang || 'vi').trim().toLowerCase()
    };
  }

  function makeScopeKey(novelId, sourceId, targetLang) {
    const s = normalizeScope(novelId, sourceId, targetLang);
    return `${s.novelId}|${s.sourceId}|${s.targetLang}`;
  }

  function getMemoryScopeMap(scopeKey, createIfMissing) {
    let map = memoryStore.get(scopeKey);
    if (!map && createIfMissing) {
      map = new Map();
      memoryStore.set(scopeKey, map);
    }
    return map || null;
  }

  function openDatabase() {
    if (useMemoryFallback) return Promise.resolve(null);
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === 'undefined' || !indexedDB || typeof indexedDB.open !== 'function') {
      useMemoryFallback = true;
      return Promise.resolve(null);
    }

    dbPromise = new Promise((resolve) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (_) {
        useMemoryFallback = true;
        dbPromise = null;
        resolve(null);
        return;
      }

      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          let store;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            store = db.createObjectStore(STORE_NAME, {
              keyPath: ['novelId', 'sourceId', 'targetLang', 'chapterUrl']
            });
          } else {
            store = req.transaction.objectStore(STORE_NAME);
          }
          if (!store.indexNames.contains(INDEX_BY_SCOPE)) {
            store.createIndex(INDEX_BY_SCOPE, ['novelId', 'sourceId', 'targetLang'], { unique: false });
          }
        } catch (_) {
          // Handled on transaction error
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        useMemoryFallback = true;
        dbPromise = null;
        resolve(null);
      };

      req.onblocked = () => {
        useMemoryFallback = true;
        dbPromise = null;
        resolve(null);
      };
    });

    return dbPromise;
  }

  function requestToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB request failed'));
    });
  }

  function transactionComplete(tx) {
    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
    });
  }

  async function withStore(mode, fn, fallbackFn) {
    const db = await openDatabase();
    if (!db) return fallbackFn();
    try {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      return await fn(store, tx);
    } catch (_) {
      useMemoryFallback = true;
      dbPromise = null;
      return fallbackFn();
    }
  }

  async function putChapter(record) {
    if (!record || !record.chapterUrl) return null;
    const s = normalizeScope(record.novelId, record.sourceId, record.targetLang);
    if (!Number.isFinite(s.novelId) || !Number.isFinite(s.sourceId)) return null;

    const content = String(record.content || '');
    const item = {
      novelId: s.novelId,
      sourceId: s.sourceId,
      targetLang: s.targetLang,
      chapterUrl: String(record.chapterUrl),
      seq: Number.isFinite(Number(record.seq)) ? Number(record.seq) : 0,
      title: String(record.title || ''),
      content,
      charCount: content.trim().length,
      translator: String(record.translator || ''),
      updatedAt: Date.now()
    };

    const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);
    const toMemory = () => {
      const map = getMemoryScopeMap(scopeKey, true);
      map.set(item.chapterUrl, { ...item });
      return item;
    };

    return withStore(
      'readwrite',
      async (store, tx) => {
        store.put(item);
        await transactionComplete(tx);
        return item;
      },
      toMemory
    );
  }

  async function getChapter(novelId, sourceId, targetLang, chapterUrl) {
    const s = normalizeScope(novelId, sourceId, targetLang);
    const url = String(chapterUrl || '');
    if (!url) return null;

    const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);
    const fromMemory = () => {
      const map = getMemoryScopeMap(scopeKey, false);
      const rec = map ? map.get(url) : null;
      return rec ? { ...rec } : null;
    };

    return withStore(
      'readonly',
      async (store) => {
        const res = await requestToPromise(store.get([s.novelId, s.sourceId, s.targetLang, url]));
        return res || null;
      },
      fromMemory
    );
  }

  /**
   * Scan only metadata/keys for a scope without retaining chapter content in RAM.
   */
  async function getCachedSummary(novelId, sourceId, targetLang, minValidChars) {
    const s = normalizeScope(novelId, sourceId, targetLang);
    const threshold = Number.isFinite(minValidChars) ? minValidChars : MIN_VALID_CHARS;
    const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);

    const buildSummary = () => ({
      totalCount: 0,
      validCount: 0,
      maxSeq: 0,
      validUrls: new Set(),
      allUrls: new Set()
    });

    const ingest = (summary, rec) => {
      if (!rec || !rec.chapterUrl) return;
      summary.totalCount += 1;
      summary.allUrls.add(rec.chapterUrl);
      const len = Number.isFinite(rec.charCount)
        ? rec.charCount
        : String(rec.content || '').trim().length;
      if (len >= threshold) {
        summary.validCount += 1;
        summary.validUrls.add(rec.chapterUrl);
        if (Number.isFinite(rec.seq) && rec.seq > summary.maxSeq) {
          summary.maxSeq = rec.seq;
        }
      }
    };

    const fromMemory = () => {
      const summary = buildSummary();
      const map = getMemoryScopeMap(scopeKey, false);
      if (map) {
        for (const rec of map.values()) {
          ingest(summary, rec);
        }
      }
      return summary;
    };

    return withStore(
      'readonly',
      async (store) => {
        const summary = buildSummary();
        const index = store.index(INDEX_BY_SCOPE);
        const range = IDBKeyRange.only([s.novelId, s.sourceId, s.targetLang]);
        await new Promise((resolve, reject) => {
          const req = index.openCursor(range);
          req.onsuccess = () => {
            const cursor = req.result;
            if (cursor) {
              ingest(summary, cursor.value);
              cursor.continue();
            } else {
              resolve();
            }
          };
          req.onerror = () => reject(req.error || new Error('Cursor failed'));
        });
        return summary;
      },
      fromMemory
    );
  }

  /**
   * Load chapters in a requested order from IndexedDB (called only at export time).
   */
  async function getOrderedChapters(novelId, sourceId, targetLang, orderedChapters, minValidChars) {
    const s = normalizeScope(novelId, sourceId, targetLang);
    const threshold = Number.isFinite(minValidChars) ? minValidChars : MIN_VALID_CHARS;
    const out = [];

    for (let i = 0; i < orderedChapters.length; i++) {
      const ch = orderedChapters[i];
      const rec = await getChapter(s.novelId, s.sourceId, s.targetLang, ch.slug);
      if (!rec) continue;
      const len = Number.isFinite(rec.charCount)
        ? rec.charCount
        : String(rec.content || '').trim().length;
      if (len < threshold) continue;
      out.push({
        seq: ch.seq != null ? ch.seq : rec.seq,
        title: ch.title || rec.title,
        content: rec.content,
        chapterUrl: ch.slug
      });
    }
    return out;
  }

  async function clearScope(novelId, sourceId, targetLang) {
    const s = normalizeScope(novelId, sourceId, targetLang);
    const scopeKey = makeScopeKey(s.novelId, s.sourceId, s.targetLang);
    memoryStore.delete(scopeKey);

    await withStore(
      'readwrite',
      async (store, tx) => {
        const index = store.index(INDEX_BY_SCOPE);
        const range = IDBKeyRange.only([s.novelId, s.sourceId, s.targetLang]);
        const req = index.openCursor(range);
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor) {
            cursor.delete();
            cursor.continue();
          }
        };
        await transactionComplete(tx);
      },
      () => undefined
    );
  }

  function isUsingMemoryFallback() {
    return useMemoryFallback;
  }

  NS.CacheStore = {
    MIN_VALID_CHARS,
    putChapter,
    getChapter,
    getCachedSummary,
    getOrderedChapters,
    clearScope,
    isUsingMemoryFallback
  };
})();
