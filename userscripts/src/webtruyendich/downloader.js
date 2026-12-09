(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const DEFAULT_BATCH_SIZE = 50;
  const DEFAULT_MAX_RETRIES = 5;
  const DEFAULT_HIT_DELAY_MS = 300;
  const RETRY_AFTER_BUFFER_SEC = 2;

  function sleepAbortable(ms, signal) {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  async function sleepWithCountdown(totalMs, reason, signal, onWaitCountdown, stepMs) {
    const tick = Number.isFinite(stepMs) && stepMs > 0 ? stepMs : 1000;
    if (totalMs <= 0) return;
    let remainingMs = totalMs;
    while (remainingMs > 0) {
      if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
      if (typeof onWaitCountdown === 'function') {
        onWaitCountdown(Math.ceil(remainingMs / 1000), reason);
      }
      const chunk = Math.min(tick, remainingMs);
      await sleepAbortable(chunk, signal);
      remainingMs -= chunk;
    }
    if (typeof onWaitCountdown === 'function') onWaitCountdown(0, '');
  }

  function isAbortError(err) {
    return Boolean(err && (err.name === 'AbortError' || err.code === 20));
  }

  function selectChaptersByMode(allChapters, options) {
    const opts = options || {};
    const list = Array.isArray(allChapters) ? allChapters : [];
    const mode = opts.rangeMode || 'all';
    if (mode === 'retryFailed' && Array.isArray(opts.failedChapters)) return opts.failedChapters.slice();
    if (mode === 'resume') {
      const maxCachedSeq = Number(opts.maxCachedSeq) || 0;
      return maxCachedSeq <= 0 ? list.slice() : list.filter((ch) => Number(ch.seq) > maxCachedSeq);
    }
    if (mode === 'range') {
      const lo = Math.min(Number(opts.fromSeq) || 1, Number(opts.toSeq) || Infinity);
      const hi = Math.max(Number(opts.fromSeq) || 1, Number(opts.toSeq) || Infinity);
      return list.filter((ch) => Number(ch.seq) >= lo && Number(ch.seq) <= hi);
    }
    return list.slice();
  }

  function chunkArray(items, size) {
    const n = Math.max(1, Number(size) || DEFAULT_BATCH_SIZE);
    const out = [];
    for (let i = 0; i < items.length; i += n) out.push(items.slice(i, i + n));
    return out;
  }

  function computeRetryDelayMs(err, attempt, cfg) {
    const hasRetryAfter = err && Number(err.retryAfterSec) > 0;
    if (hasRetryAfter) {
      return { ms: (Number(err.retryAfterSec) + cfg.retryBufferSec) * 1000, useCountdown: true };
    }
    const exp = Math.pow(2, attempt + 1) * cfg.baseDelayMs;
    const ms = Math.min(exp + Math.random() * exp, 15000);
    return { ms, useCountdown: Boolean(err && (err.status === 429 || err.status === 503)) };
  }

  async function fetchChapterOnce(chapter, cfg, signal) {
    const payload = {
      novel_id: cfg.novelId,
      source_id: cfg.sourceId,
      chapter_url: chapter.slug,
      translator: cfg.translator,
      is_free: cfg.isFree,
      use_memory: cfg.useMemory,
      target_lang: cfg.targetLang
    };

    const handleStatus = (evt) => {
      if (!evt) return;
      if (evt.wait_seconds && Number(evt.wait_seconds) > 0) {
        cfg.onWaitCountdown(Math.ceil(Number(evt.wait_seconds)), evt.event || 'Chờ làm mượt');
      } else if (evt.event === 'resumed' || evt.event === 'part_progress') {
        cfg.onWaitCountdown(0, '');
      }
      if (evt.event) {
        const detail = evt.key_info ? ` (${evt.key_info})` : (evt.wait_seconds ? ` (chờ ${evt.wait_seconds}s)` : '');
        cfg.onLog(`[#${chapter.seq}] ${evt.event}${detail}`);
      }
    };

    let content = '';
    let cacheStatus = '';
    if (cfg.apiMode === 'reader') {
      const res = await cfg.siteApi.fetchChapterReaderStream(payload, { signal, onStatus: handleStatus, minValidChars: cfg.minValidChars });
      content = res.content;
      cacheStatus = res.cacheStatus || '';
    } else {
      content = await cfg.siteApi.fetchChapterStream(payload, { signal, onStatus: handleStatus, minValidChars: cfg.minValidChars });
    }

    cfg.onWaitCountdown(0, '');
    await cfg.cacheStore.putChapter({
      novelId: cfg.novelId,
      sourceId: cfg.sourceId,
      targetLang: cfg.targetLang,
      chapterUrl: chapter.slug,
      seq: chapter.seq,
      title: chapter.title,
      content,
      translator: cfg.translator
    });
    return { cacheStatus };
  }

  async function fetchChapterWithRetry(chapter, cfg, signal) {
    let lastErr = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        return await fetchChapterOnce(chapter, cfg, signal);
      } catch (err) {
        if (isAbortError(err) || signal.aborted) throw err;
        lastErr = err;
        if (err && (err.fatal || err.captchaRequired)) throw err;
        if (attempt < cfg.maxRetries) {
          const { ms, useCountdown } = computeRetryDelayMs(err, attempt, cfg);
          const reason = err && err.status === 429 ? 'Rate limit 429' : (err && err.status === 503 ? 'Server bận 503' : 'Thử lại');
          const cleanMsg = String(err.message || '').replace(/\s*\|\s*raw:\s*\{[\s\S]*$/i, '').trim();
          cfg.onLog(`[#${chapter.seq}] ${cleanMsg} — ${reason} (${attempt + 1}/${cfg.maxRetries}) sau ${(ms / 1000).toFixed(1)}s...`);
          if (useCountdown) {
            await sleepWithCountdown(ms, reason, signal, cfg.onWaitCountdown, cfg.countdownStepMs);
          } else {
            await sleepAbortable(ms, signal);
          }
        }
      }
    }
    throw lastErr || new Error('Tải chương thất bại');
  }

  async function executeBatch(batch, batchNum, cfg, rt, controller) {
    const signal = controller.signal;
    let cursor = 0;
    const workerCount = Math.min(cfg.concurrency, batch.length);

    const worker = async () => {
      while (!signal.aborted && !rt.fatalError) {
        const idx = cursor++;
        if (idx >= batch.length) break;
        const ch = batch[idx];
        try {
          const { cacheStatus } = await fetchChapterWithRetry(ch, cfg, signal);
          rt.completedCount += 1;
          if (cfg.apiMode === 'reader') {
            const isHit = cacheStatus === 'HIT' || cacheStatus === 'COALESCE';
            if (isHit) {
              rt.cacheHitCount += 1;
              cfg.onLog(`[#${ch.seq}] [CACHE ${cacheStatus}] ${ch.title}`);
            } else {
              rt.cacheMissCount += 1;
              cfg.onLog(`[#${ch.seq}] [LÀM MƯỢT] ${ch.title}`);
            }
            rt.emit('running', batchNum);
            if (isHit && cfg.hitDelayMs > 0 && !signal.aborted) {
              await sleepAbortable(cfg.hitDelayMs, signal);
            }
          } else {
            cfg.onLog(`[#${ch.seq}] Đã lưu cache: ${ch.title}`);
            rt.emit('running', batchNum);
          }
        } catch (err) {
          if (isAbortError(err) || signal.aborted) break;
          if (err && err.captchaRequired) {
            rt.fatalError = err;
            rt.captchaChapter = ch;
            cfg.onLog(`[CẦN XÁC MINH] Gặp 403 CAPTCHA ở chương #${ch.seq} — Đã tạm dừng an toàn.`);
            controller.abort();
            break;
          }
          if (err && err.fatal) {
            rt.fatalError = err;
            cfg.onLog(`[LỖI NGHIÊM TRỌNG] ${err.message} — Dừng tải an toàn.`);
            controller.abort();
            break;
          }
          rt.failedCount += 1;
          rt.failedChapters.push({ ...ch, lastError: err ? err.message : 'Lỗi không xác định' });
          cfg.onLog(`[#${ch.seq}] Thất bại sau ${cfg.maxRetries} lần thử: ${err ? err.message : 'Lỗi'}`);
          rt.emit('running', batchNum);
        }
      }
    };

    const workers = [];
    for (let w = 0; w < workerCount; w++) workers.push(worker());
    await Promise.all(workers);
  }

  function normalizeRunConfig(options) {
    const opts = options || {};
    const siteApi = opts.siteApi || NS.SiteApi;
    const apiMode = opts.apiMode === 'reader' ? 'reader' : 'ebook';
    const translator = String(opts.translator || 'gemini-4');
    return {
      cacheStore: opts.cacheStore || NS.CacheStore,
      siteApi,
      apiMode,
      novelId: Number(opts.novelId),
      sourceId: Number(opts.sourceId),
      translator,
      isFree: apiMode === 'reader' ? Boolean(opts.isFree) : false,
      useMemory: translator === 'google' ? false : Boolean(opts.useMemory),
      targetLang: String(opts.targetLang || 'vi'),
      skipCached: opts.skipCached !== false,
      minValidChars: Number.isFinite(opts.minValidChars) ? Math.max(1, opts.minValidChars) : (siteApi.MIN_VALID_CHARS || 200),
      batchSize: Math.max(1, Number(opts.batchSize) || DEFAULT_BATCH_SIZE),
      concurrency: Math.min(Math.max(1, Number(opts.concurrency) || 1), apiMode === 'reader' ? 3 : 10),
      maxRetries: Number.isFinite(opts.maxRetries) ? opts.maxRetries : DEFAULT_MAX_RETRIES,
      baseDelayMs: Number.isFinite(opts.baseDelayMs) ? opts.baseDelayMs : 1000,
      hitDelayMs: Number.isFinite(opts.hitDelayMs) ? opts.hitDelayMs : (apiMode === 'reader' ? DEFAULT_HIT_DELAY_MS : 0),
      retryBufferSec: Number.isFinite(opts.retryBufferSec) ? opts.retryBufferSec : RETRY_AFTER_BUFFER_SEC,
      countdownStepMs: Number.isFinite(opts.countdownStepMs) ? opts.countdownStepMs : 1000,
      externalSignal: opts.signal || null,
      onProgress: typeof opts.onProgress === 'function' ? opts.onProgress : () => {},
      onLog: typeof opts.onLog === 'function' ? opts.onLog : () => {},
      onWaitCountdown: typeof opts.onWaitCountdown === 'function' ? opts.onWaitCountdown : () => {},
      chapters: Array.isArray(opts.chapters) ? opts.chapters.slice() : []
    };
  }

  async function runDownload(options) {
    const cfg = normalizeRunConfig(options);
    const totalSelected = cfg.chapters.length;
    const summary = await cfg.cacheStore.getCachedSummary(cfg.novelId, cfg.sourceId, cfg.targetLang, cfg.minValidChars);
    const pending = [];
    let skippedCount = 0;
    for (let i = 0; i < cfg.chapters.length; i++) {
      if (cfg.skipCached && summary.validUrls.has(cfg.chapters[i].slug)) skippedCount += 1;
      else pending.push(cfg.chapters[i]);
    }

    const batches = chunkArray(pending, cfg.batchSize);
    const totalBatches = batches.length;
    const rt = {
      completedCount: 0,
      failedCount: 0,
      cacheHitCount: 0,
      cacheMissCount: 0,
      failedChapters: [],
      fatalError: null,
      captchaChapter: null,
      emit(phase, currentBatch) {
        const processedTotal = skippedCount + rt.completedCount + rt.failedCount;
        const percent = totalSelected > 0 ? Math.min(100, Math.round((processedTotal / totalSelected) * 100)) : 100;
        cfg.onProgress({
          phase, apiMode: cfg.apiMode, totalSelected, skippedCount, pendingTotal: pending.length,
          completedCount: rt.completedCount, failedCount: rt.failedCount,
          cacheHitCount: rt.cacheHitCount, cacheMissCount: rt.cacheMissCount,
          processedTotal, percent, currentBatch, totalBatches,
          failedChapters: rt.failedChapters.slice(), fatalError: rt.fatalError, captchaChapter: rt.captchaChapter
        });
      }
    };

    if (skippedCount > 0) cfg.onLog(`Đã bỏ qua ${skippedCount} chương đã lưu hợp lệ trong cache IndexedDB.`);
    if (pending.length === 0) {
      rt.emit('completed', 0);
      return { status: 'completed', totalSelected, skippedCount, completedCount: 0, failedCount: 0, cacheHitCount: 0, cacheMissCount: 0, failedChapters: [], fatalError: null, captchaChapter: null };
    }

    rt.emit('running', 1);
    const controller = new AbortController();
    const onExternalAbort = () => controller.abort();
    if (cfg.externalSignal) {
      if (cfg.externalSignal.aborted) controller.abort();
      else cfg.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        if (controller.signal.aborted || rt.fatalError) break;
        const batchNum = bIdx + 1;
        cfg.onLog(`--- Đợt ${batchNum}/${totalBatches} (${batches[bIdx].length} chương • ${cfg.apiMode === 'reader' ? 'Reader Cache' : 'Ebook API'}) ---`);
        rt.emit('running', batchNum);
        await executeBatch(batches[bIdx], batchNum, cfg, rt, controller);
        batches[bIdx] = null;
      }
    } finally {
      cfg.onWaitCountdown(0, '');
      if (cfg.externalSignal) cfg.externalSignal.removeEventListener('abort', onExternalAbort);
    }

    let status = 'completed';
    if (rt.fatalError && rt.fatalError.captchaRequired) status = 'captcha_required';
    else if (rt.fatalError) status = 'fatal';
    else if (cfg.externalSignal && cfg.externalSignal.aborted) status = 'paused';
    else if (rt.failedCount > 0) status = 'completed_with_errors';

    rt.emit(status, totalBatches);
    return {
      status, totalSelected, skippedCount,
      completedCount: rt.completedCount, failedCount: rt.failedCount,
      cacheHitCount: rt.cacheHitCount, cacheMissCount: rt.cacheMissCount,
      failedChapters: rt.failedChapters, fatalError: rt.fatalError, captchaChapter: rt.captchaChapter
    };
  }

  NS.Downloader = { DEFAULT_BATCH_SIZE, DEFAULT_MAX_RETRIES, DEFAULT_HIT_DELAY_MS, selectChaptersByMode, chunkArray, runDownload };
})();
