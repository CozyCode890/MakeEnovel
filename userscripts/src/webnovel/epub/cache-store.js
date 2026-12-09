(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  const DB_NAME = 'wn_epub_cache_v1';
  const DB_VERSION = 1;
  const STORE_NAME = 'chapters';
  const INDEX_BY_SLUG = 'by_slug';

  let dbPromise = null;
  let useMemoryFallback = false;
  // Map<string, Map<number, object>> used when IndexedDB is unavailable or fails
  const memoryStore = new Map();

  function getMemoryNovelMap(slug, createIfMissing) {
    let novelMap = memoryStore.get(slug);
    if (!novelMap && createIfMissing) {
      novelMap = new Map();
      memoryStore.set(slug, novelMap);
    }
    return novelMap || null;
  }

  function cloneRecord(record) {
    if (!record) return null;
    return {
      ...record,
      paragraphs: Array.isArray(record.paragraphs) ? record.paragraphs.slice() : []
    };
  }

  function normalizeSlug(slug) {
    return typeof slug === 'string' ? slug.trim() : String(slug || '').trim();
  }

  function normalizeNumber(num) {
    if (num === null || num === undefined || num === '') return NaN;
    const parsed = Number(num);
    return Number.isFinite(parsed) ? parsed : NaN;
  }

  function openDatabase() {
    if (useMemoryFallback) {
      return Promise.resolve(null);
    }
    if (dbPromise) {
      return dbPromise;
    }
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
            store = db.createObjectStore(STORE_NAME, { keyPath: ['slug', 'number'] });
          } else {
            store = req.transaction.objectStore(STORE_NAME);
          }
          if (!store.indexNames.contains(INDEX_BY_SLUG)) {
            store.createIndex(INDEX_BY_SLUG, 'slug', { unique: false });
          }
        } catch (_) {
          // Handled by onerror or subsequent transaction failure
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch (_) {}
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
    if (!db) {
      return fallbackFn();
    }
    try {
      const tx = db.transaction(STORE_NAME, mode);
      const store = tx.objectStore(STORE_NAME);
      return await fn(store, tx);
    } catch (_) {
      // Seamless fallback if IDB transaction fails in restricted/private mode
      useMemoryFallback = true;
      dbPromise = null;
      return fallbackFn();
    }
  }

  async function getChapter(slug, number) {
    const cleanSlug = normalizeSlug(slug);
    const cleanNum = normalizeNumber(number);
    if (!cleanSlug || !Number.isFinite(cleanNum)) {
      return null;
    }

    const fromMemory = () => {
      const novelMap = getMemoryNovelMap(cleanSlug, false);
      return novelMap ? cloneRecord(novelMap.get(cleanNum)) : null;
    };

    return withStore(
      'readonly',
      async (store) => {
        const result = await requestToPromise(store.get([cleanSlug, cleanNum]));
        return result || null;
      },
      fromMemory
    );
  }

  async function getChaptersMap(slug) {
    const cleanSlug = normalizeSlug(slug);
    if (!cleanSlug) {
      return new Map();
    }

    const fromMemory = () => {
      const out = new Map();
      const novelMap = getMemoryNovelMap(cleanSlug, false);
      if (novelMap) {
        for (const [num, rec] of novelMap.entries()) {
          out.set(num, cloneRecord(rec));
        }
      }
      return out;
    };

    return withStore(
      'readonly',
      async (store) => {
        const out = new Map();
        const index = store.index(INDEX_BY_SLUG);
        const keyRange = IDBKeyRange.only(cleanSlug);

        await new Promise((resolve, reject) => {
          const req = index.openCursor(keyRange);
          req.onsuccess = () => {
            const cursor = req.result;
            if (cursor) {
              const rec = cursor.value;
              if (rec && Number.isFinite(rec.number)) {
                out.set(rec.number, rec);
              }
              cursor.continue();
            } else {
              resolve();
            }
          };
          req.onerror = () => reject(req.error || new Error('Cursor failed'));
        });
        return out;
      },
      fromMemory
    );
  }

  async function putChapter(slug, record) {
    const cleanSlug = normalizeSlug(slug);
    if (!cleanSlug || !record) {
      return null;
    }
    const cleanNum = normalizeNumber(record.number);
    if (!Number.isFinite(cleanNum)) {
      return null;
    }

    const item = {
      ...record,
      slug: cleanSlug,
      number: cleanNum,
      updatedAt: Date.now()
    };

    const toMemory = () => {
      const novelMap = getMemoryNovelMap(cleanSlug, true);
      novelMap.set(cleanNum, cloneRecord(item));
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

  async function countChapters(slug) {
    const cleanSlug = normalizeSlug(slug);
    if (!cleanSlug) {
      return 0;
    }

    const fromMemory = () => {
      const novelMap = getMemoryNovelMap(cleanSlug, false);
      return novelMap ? novelMap.size : 0;
    };

    return withStore(
      'readonly',
      async (store) => {
        const index = store.index(INDEX_BY_SLUG);
        const count = await requestToPromise(index.count(IDBKeyRange.only(cleanSlug)));
        return Number(count) || 0;
      },
      fromMemory
    );
  }

  async function clearNovel(slug) {
    const cleanSlug = normalizeSlug(slug);
    if (!cleanSlug) {
      return;
    }

    memoryStore.delete(cleanSlug);

    await withStore(
      'readwrite',
      async (store, tx) => {
        const index = store.index(INDEX_BY_SLUG);
        const req = index.openCursor(IDBKeyRange.only(cleanSlug));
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

  NS.CacheStore = {
    getChapter,
    getChaptersMap,
    putChapter,
    countChapters,
    clearNovel
  };
})();
