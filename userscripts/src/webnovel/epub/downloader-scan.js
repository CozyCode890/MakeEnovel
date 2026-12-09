(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined' ? WNEpub : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  async function scanRange(ctx, callbacksOrOpts, maybeSignal) {
    const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('scanRange', 'epub') : () => {};
    try {
      const { onProgress, signal } = ctx.resolveScanArgs(callbacksOrOpts, maybeSignal);
      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      ctx.resultsMap.clear();
      ctx.freeClickChapters = [];
      ctx.lockedChapters = [];
      ctx.failedChapters = [];
      ctx.stoppedAtIndex = 0;
      ctx.resumeIndex = 0;
      ctx.totalRequiredXu = 0;
      ctx.unknownPriceCount = 0;

      const total = ctx.targetChapters.length;
      let cachedCount = 0;
      let unlockedCount = 0;
      let freeClickCount = 0;
      let lockedCount = 0;
      let failedCount = 0;
      let done = 0;

      const cachedMap = await NS.CacheStore.getChaptersMap(ctx.bookMeta.slug);
      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      const uncached = [];
      let lastCachedChapter = null;

      for (let i = 0; i < ctx.targetChapters.length; i++) {
        const ch = ctx.targetChapters[i];
        const cached = cachedMap.get(Number(ch.number));
        if (cached && Array.isArray(cached.paragraphs) && cached.paragraphs.length > 0) {
          ctx.resultsMap.set(Number(ch.number), cached);
          cachedCount += 1;
          done += 1;
          lastCachedChapter = ch;
        } else {
          uncached.push(ch);
        }
      }

      if (onProgress && cachedCount > 0) {
        onProgress({
          done,
          current: done,
          total,
          chapter: lastCachedChapter,
          cachedCount,
          freeClickCount,
          lockedCount,
          failedCount
        });
      }

      const freeClickByNum = new Map();
      const lockedByNum = new Map();
      const failedByNum = new Map();

      if (uncached.length > 0) {
        const gate = NS.SiteApi.createRateGate();
        let cursor = 0;
        const concurrency = Math.min(3, uncached.length);

        const worker = async () => {
          while (cursor < uncached.length) {
            if (signal && signal.aborted) {
              throw NS.SiteDom.createAbortError();
            }
            const ch = uncached[cursor++];
            try {
              const parsed = await NS.SiteApi.fetchChapterHtml(ch.url, gate, signal, {
                chapterNumber: ch.number
              });
              if (signal && signal.aborted) {
                throw NS.SiteDom.createAbortError();
              }

              if (parsed && !parsed.isLocked && parsed.hasContent) {
                const record = {
                  slug: ctx.bookMeta.slug,
                  number: Number(ch.number),
                  key: ch.key,
                  title: parsed.title || ch.title,
                  paragraphs: parsed.paragraphs,
                  url: ch.url
                };
                await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
                ctx.resultsMap.set(Number(ch.number), record);
                unlockedCount += 1;
              } else if (parsed && parsed.isLocked) {
                const classified = ctx.classifyLockedChapter(ch, parsed);
                if (classified.isFreeClick) {
                  freeClickByNum.set(Number(ch.number), classified.item);
                  freeClickCount += 1;
                } else {
                  lockedByNum.set(Number(ch.number), classified.item);
                  lockedCount += 1;
                }
              } else {
                failedByNum.set(Number(ch.number), {
                  chapter: ch,
                  error: 'Không tìm thấy nội dung chương.'
                });
                failedCount += 1;
              }
            } catch (err) {
              if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
                throw NS.SiteDom.createAbortError();
              }
              failedByNum.set(Number(ch.number), {
                chapter: ch,
                error: err && err.message ? err.message : String(err)
              });
              failedCount += 1;
            }

            done += 1;
            if (onProgress) {
              onProgress({
                done,
                current: done,
                total,
                chapter: ch,
                cachedCount,
                freeClickCount,
                lockedCount,
                failedCount
              });
            }
          }
        };

        const workers = [];
        for (let w = 0; w < concurrency; w++) {
          workers.push(worker());
        }
        await Promise.all(workers);
      }

      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      // Preserve exact chapter order regardless of concurrent completion order
      for (let i = 0; i < ctx.targetChapters.length; i++) {
        const num = Number(ctx.targetChapters[i].number);
        if (freeClickByNum.has(num)) {
          ctx.freeClickChapters.push(freeClickByNum.get(num));
        }
        if (lockedByNum.has(num)) {
          ctx.lockedChapters.push(lockedByNum.get(num));
        }
        if (failedByNum.has(num)) {
          ctx.failedChapters.push(failedByNum.get(num));
        }
      }

      ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      ctx.recomputeLockedTotals();

      return {
        targetChapters: ctx.targetChapters.slice(),
        totalCount: total,
        cachedCount,
        unlockedCount,
        openCount: ctx.resultsMap.size,
        freeClickChapters: ctx.freeClickChapters.slice(),
        freeClickCount: ctx.freeClickChapters.length,
        lockedChapters: ctx.lockedChapters.slice(), totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount, balance: ctx.balance,
        failedChapters: ctx.failedChapters.slice()
      };
    } finally {
      releaseBusy();
    }
  }

  async function runFreeClickLoad(ctx, callbacksOrOpts, maybeSignal) {
    const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('runFreeClickLoad', 'epub') : () => {};
    try {
      const { onProgress, signal } = ctx.resolveScanArgs(callbacksOrOpts, maybeSignal);
      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      const queue = ctx.freeClickChapters.slice();
      const total = queue.length;
      let loadedCount = 0;
      const demotedToPaid = [];

      for (let i = 0; i < queue.length; i++) {
        if (signal && signal.aborted) {
          throw NS.SiteDom.createAbortError();
        }

        const item = queue[i];
        const num = Number(item.chapter.number);

        let res;
        try {
          res = await NS.SiteApi.unlockVipChapterViaIframe(
            item.chapter.url,
            0,
            signal,
            { chapterNumber: item.chapter.number, freeOnly: true }
          );
        } catch (err) {
          if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
            throw NS.SiteDom.createAbortError();
          }
          ctx.removeFreeClickByNum(num);
          ctx.recordFailedChapter({
            chapter: item.chapter,
            error: err && err.message ? err.message : String(err)
          });
          if (i + 1 < queue.length) {
            await NS.SiteDom.abortableSleep(300, signal);
          }
          continue;
        }

        if (signal && signal.aborted) {
          throw NS.SiteDom.createAbortError();
        }

        if (res && res.status === 'unlocked') {
          const record = {
            slug: ctx.bookMeta.slug,
            number: num,
            key: item.chapter.key,
            title: res.title || item.chapter.title,
            paragraphs: res.paragraphs,
            url: item.chapter.url
          };
          await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
          ctx.resultsMap.set(num, record);
          ctx.removeFreeClickByNum(num);
          loadedCount += 1;

          if (onProgress) {
            onProgress({
              index: i,
              current: i + 1,
              total,
              chapter: item.chapter
            });
          }
        } else if (res && res.status === 'paid_required') {
          ctx.removeFreeClickByNum(num);
          const lockedItem = {
            chapter: item.chapter,
            xuCost: Number(res.xuCost) || 0,
            priceKnown: Boolean(res.priceKnown),
            requiresLogin: Boolean(res.requiresLogin)
          };
          ctx.insertLockedChapter(lockedItem);
          ctx.recomputeLockedTotals();
          demotedToPaid.push(lockedItem);
        } else {
          ctx.removeFreeClickByNum(num);
          const errMsg = (res && res.message) ||
            (res && res.status === 'not_logged_in'
              ? 'Cần đăng nhập webnovel.vn để mở chương này.'
              : 'Không thể tải chương 0 Xu.');
          ctx.recordFailedChapter({
            chapter: item.chapter,
            error: errMsg
          });
        }

        if (i + 1 < queue.length) {
          await NS.SiteDom.abortableSleep(300, signal);
        }
      }

      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      return {
        status: demotedToPaid.length > 0 ? 'paid_required' : 'completed',
        loadedCount,
        demotedToPaid,
        lockedChapters: ctx.lockedChapters.slice(),
        freeClickChapters: ctx.freeClickChapters.slice(),
        freeClickCount: ctx.freeClickChapters.length, totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount,
        failedChapters: ctx.failedChapters.slice(),
        openCount: ctx.resultsMap.size,
        totalCount: ctx.targetChapters.length, balance: ctx.balance};
    } finally {
      releaseBusy();
    }
  }

  NS.DownloaderScan = { scanRange, runFreeClickLoad };
})();
