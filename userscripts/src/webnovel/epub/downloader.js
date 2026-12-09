(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  function filterAndSortTargetChapters(allChapters, range) {
    const list = Array.isArray(allChapters) ? allChapters.slice() : [];
    const hasFrom = range && range.from !== undefined && range.from !== null && range.from !== '';
    const hasTo = range && range.to !== undefined && range.to !== null && range.to !== '';
    const fromNum = hasFrom ? Number(range.from) : -Infinity;
    const toNum = hasTo ? Number(range.to) : Infinity;

    const filtered = list.filter((ch) => {
      if (!ch) return false;
      const num = Number(ch.number);
      if (!Number.isFinite(num)) return false;
      if (hasFrom && num < fromNum) return false;
      if (hasTo && num > toNum) return false;
      return true;
    });
    filtered.sort((a, b) => Number(a.number) - Number(b.number));
    return filtered;
  }

  function createSessionHelpers(ctx) {
    ctx.recomputeLockedTotals = function () {
      let reqXu = 0;
      let unknown = 0;
      for (let i = ctx.resumeIndex; i < ctx.lockedChapters.length; i++) {
        const item = ctx.lockedChapters[i];
        if (!item) continue;
        if (item.priceKnown) reqXu += Number(item.xuCost) || 0;
        else unknown += 1;
      }
      ctx.totalRequiredXu = reqXu;
      ctx.unknownPriceCount = unknown;
    };

    ctx.classifyLockedChapter = function (ch, parsed) {
      if (parsed && parsed.isFreeClick === true) {
        return { isFreeClick: true, item: { chapter: ch, xuCost: 0, priceKnown: true, isFreeClick: true } };
      }
      const priceKnown = Boolean((parsed && parsed.priceKnown) || Number(ch.priceHint) > 0);
      const xuCost = (parsed && parsed.priceKnown) ? (Number(parsed.xuCost) || 0) : (Number(ch.priceHint) || 0);
      return { isFreeClick: false, item: { chapter: ch, xuCost, priceKnown, requiresLogin: Boolean(parsed && parsed.requiresLogin) } };
    };

    ctx.removeFreeClickByNum = function (num) {
      const idx = ctx.freeClickChapters.findIndex((it) => Number(it.chapter.number) === num);
      if (idx !== -1) ctx.freeClickChapters.splice(idx, 1);
    };

    ctx.insertLockedChapter = function (lockedItem) {
      const num = Number(lockedItem.chapter.number);
      const existingIdx = ctx.lockedChapters.findIndex((it) => Number(it.chapter.number) === num);
      if (existingIdx !== -1) {
        if (existingIdx >= ctx.resumeIndex) ctx.lockedChapters[existingIdx] = lockedItem;
        return existingIdx;
      }
      const orderIdx = ctx.targetOrderIndex.has(num) ? ctx.targetOrderIndex.get(num) : num;
      let insertAt = ctx.lockedChapters.length;
      for (let i = 0; i < ctx.lockedChapters.length; i++) {
        const eNum = Number(ctx.lockedChapters[i].chapter.number);
        const eOrder = ctx.targetOrderIndex.has(eNum) ? ctx.targetOrderIndex.get(eNum) : eNum;
        if (eOrder > orderIdx) { insertAt = i; break; }
      }
      ctx.lockedChapters.splice(insertAt, 0, lockedItem);
      if (insertAt < ctx.resumeIndex) { ctx.resumeIndex = insertAt; ctx.stoppedAtIndex = insertAt; }
      return insertAt;
    };

    ctx.recordFailedChapter = function (entry) {
      const num = Number(entry.chapter.number);
      const existingIdx = ctx.failedChapters.findIndex((it) => Number(it.chapter.number) === num);
      if (existingIdx !== -1) { ctx.failedChapters[existingIdx] = entry; return; }
      ctx.failedChapters.push(entry);
      ctx.failedChapters.sort((a, b) => {
        const na = Number(a.chapter.number);
        const nb = Number(b.chapter.number);
        const oa = ctx.targetOrderIndex.has(na) ? ctx.targetOrderIndex.get(na) : na;
        const ob = ctx.targetOrderIndex.has(nb) ? ctx.targetOrderIndex.get(nb) : nb;
        return oa - ob;
      });
    };

    ctx.decrementLocalBalance = function (xuCost) {
      if (!ctx.balance || ctx.balance.hasPlan) return;
      let cost = Number(xuCost) || 0;
      if (cost <= 0) return;
      const bonus = Math.max(0, Number(ctx.balance.bonusXu) || 0);
      const main = Math.max(0, Number(ctx.balance.xu) || 0);
      const usedBonus = Math.min(bonus, cost);
      const rem = cost - usedBonus;
      ctx.balance = { ...ctx.balance, bonusXu: bonus - usedBonus, xu: Math.max(0, main - rem), totalXu: (bonus - usedBonus) + Math.max(0, main - rem) };
    };

    ctx.resolveScanArgs = function (callbacksOrOpts, maybeSignal) {
      let onProgress = null;
      let signal = maybeSignal || ctx.defaultSignal || null;
      if (callbacksOrOpts && typeof callbacksOrOpts === 'object') {
        if (typeof callbacksOrOpts.onProgress === 'function') onProgress = callbacksOrOpts.onProgress;
        if (callbacksOrOpts.signal) signal = callbacksOrOpts.signal;
      }
      return { onProgress, signal };
    };

    ctx.getState = function () {
      return {
        targetChapters: ctx.targetChapters.slice(),
        resultsMap: ctx.resultsMap,
        freeClickChapters: ctx.freeClickChapters.slice(),
        freeClickCount: ctx.freeClickChapters.length,
        lockedChapters: ctx.lockedChapters.slice(),
        failedChapters: ctx.failedChapters.slice(),
        balance: ctx.balance,
        stoppedAtIndex: ctx.stoppedAtIndex,
        totalRequiredXu: ctx.totalRequiredXu,
        unknownPriceCount: ctx.unknownPriceCount
      };
    };
  }

  async function buildAndDownloadEpub(ctx, options, callbacksOrFn) {
    const opts = options || {};
    const includeMissingPlaceholders =
      opts.includeMissingPlaceholders === undefined ? true : Boolean(opts.includeMissingPlaceholders);
    const stoppedAtChapter = opts.stoppedAtChapter !== undefined ? opts.stoppedAtChapter : null;

    let onStage = null;
    let onProgress = null;
    let progressExpectsObject = false;

    if (typeof callbacksOrFn === 'function') {
      onProgress = callbacksOrFn;
      progressExpectsObject = callbacksOrFn.length <= 1;
    } else if (callbacksOrFn && typeof callbacksOrFn === 'object') {
      onStage = typeof callbacksOrFn.onStage === 'function' ? callbacksOrFn.onStage : null;
      onProgress = typeof callbacksOrFn.onProgress === 'function' ? callbacksOrFn.onProgress : null;
    }

    if (onStage) onStage('Đang chuẩn bị nội dung các chương...');

    let candidates = ctx.targetChapters.slice();
    if (stoppedAtChapter !== null && stoppedAtChapter !== undefined) {
      const stopNum = typeof stoppedAtChapter === 'object'
        ? Number(stoppedAtChapter.number)
        : Number(stoppedAtChapter);
      if (Number.isFinite(stopNum)) {
        const beforeStop = ctx.targetChapters.filter((ch) => Number(ch.number) < stopNum);
        if (beforeStop.length > 0) {
          candidates = beforeStop;
        } else if (ctx.resultsMap.size > 0) {
          candidates = ctx.targetChapters.filter((ch) => ctx.resultsMap.has(Number(ch.number)));
        } else {
          candidates = [];
        }
      }
    }

    const epubChapters = [];
    const missingLabels = [];

    for (let i = 0; i < candidates.length; i++) {
      const ch = candidates[i];
      const num = Number(ch.number);
      const rec = ctx.resultsMap.get(num);
      if (rec && Array.isArray(rec.paragraphs) && rec.paragraphs.length > 0) {
        epubChapters.push({
          number: num,
          key: ch.key,
          title: rec.title || ch.title,
          paragraphs: rec.paragraphs,
          missing: false
        });
      } else {
        const label = String(ch.key || ch.number);
        missingLabels.push(label);
        if (includeMissingPlaceholders) {
          epubChapters.push({
            number: num,
            key: ch.key,
            title: ch.title || ('Chương ' + label),
            paragraphs: [],
            missing: true
          });
        }
      }
    }

    if (epubChapters.length === 0) {
      throw new Error('Không có chương nào đã tải để đóng gói EPUB.');
    }

    const firstKey = epubChapters[0].key != null ? epubChapters[0].key : epubChapters[0].number;
    const lastChap = epubChapters[epubChapters.length - 1];
    const lastKey = lastChap.key != null ? lastChap.key : lastChap.number;

    let rangeNote = 'Chương ' + firstKey + ' – ' + lastKey;
    if (missingLabels.length > 0) {
      rangeNote += ' (thiếu ' + missingLabels.length + ' chương)';
    }

    if (onStage) onStage('Đang tải ảnh bìa...');
    let cover = null;
    if (ctx.bookMeta && ctx.bookMeta.coverUrl) {
      try {
        const coverBlob = await NS.SiteApi.fetchCoverBlob(ctx.bookMeta.coverUrl);
        if (coverBlob) {
          cover = await NS.EpubBuilder.convertCoverToJpeg(coverBlob);
        }
      } catch (_) {
        cover = null;
      }
    }

    if (onStage) onStage('Đang đóng gói EPUB...');
    const metaForEpub = {
      ...bookMeta,
      cover,
      rangeNote,
      missingLabels
    };

    const wrappedProgress = onProgress
      ? (done, total) => {
          if (progressExpectsObject) {
            onProgress({
              current: done,
              total,
              phase: 'build',
              message: 'Đang đóng gói EPUB (' + done + '/' + total + ')...'
            });
          } else {
            onProgress(done, total);
          }
        }
      : undefined;

    const blob = await NS.EpubBuilder.buildEpub(metaForEpub, epubChapters, wrappedProgress);

    const safeTitle = NS.TextCleaner.sanitizeFileName(
      (ctx.bookMeta && (ctx.bookMeta.title || ctx.bookMeta.slug)) || 'webnovel'
    );
    const filename = safeTitle + ' (Chuong ' + firstKey + '-' + lastKey + ').epub';

    if (onStage) onStage('Đang tải xuống file EPUB...');
    if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = filename;
      a.style.display = 'none';
      (document.body || document.documentElement).appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch (_) {}
      }, 60000);
    }

    return {
      filename,
      chapterCount: epubChapters.length,
      missingCount: missingLabels.length
    };
  }

  function createSession(bookMetaOrOpts, allChaptersArg, rangeArg) {
    let bookMeta = bookMetaOrOpts;
    let allChapters = allChaptersArg;
    let range = rangeArg;
    let defaultSignal = null;
    if (bookMetaOrOpts && typeof bookMetaOrOpts === 'object' && bookMetaOrOpts.bookMeta && Array.isArray(bookMetaOrOpts.chapters)) {
      bookMeta = bookMetaOrOpts.bookMeta;
      allChapters = bookMetaOrOpts.chapters;
      range = bookMetaOrOpts.range || null;
      defaultSignal = bookMetaOrOpts.signal || null;
    }

    const targetChapters = filterAndSortTargetChapters(allChapters, range);
    const targetOrderIndex = new Map();
    for (let i = 0; i < targetChapters.length; i++) targetOrderIndex.set(Number(targetChapters[i].number), i);

    const ctx = {
      bookMeta,
      targetChapters,
      targetOrderIndex,
      defaultSignal,
      resultsMap: new Map(),
      freeClickChapters: [],
      lockedChapters: [],
      failedChapters: [],
      balance: null,
      stoppedAtIndex: 0,
      resumeIndex: 0,
      totalRequiredXu: 0,
      unknownPriceCount: 0
    };
    createSessionHelpers(ctx);

    return {
      scanRange: (a, b) => NS.DownloaderScan.scanRange(ctx, a, b),
      runFreeClickLoad: (a, b) => NS.DownloaderScan.runFreeClickLoad(ctx, a, b),
      runVipUnlock: (a, b) => NS.DownloaderUnlock.runVipUnlock(ctx, a, b),
      retryFailed: (a, b) => NS.DownloaderUnlock.retryFailed(ctx, a, b),
      buildAndDownloadEpub: (a, b) => buildAndDownloadEpub(ctx, a, b),
      getState: () => ctx.getState()
    };
  }

  NS.Downloader = { createSession };
})();
