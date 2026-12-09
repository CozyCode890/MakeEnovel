(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined' ? WNEpub : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  async function runVipUnlock(ctx, callbacksOrOpts, maybeSignal) {
    const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('runVipUnlock', 'epub') : () => {};
    try {
      let onProgress = null;
      let signal = maybeSignal || ctx.defaultSignal || null;
      let startOverride = null;

      if (callbacksOrOpts && typeof callbacksOrOpts === 'object') {
        if (typeof callbacksOrOpts.onProgress === 'function') {
          onProgress = callbacksOrOpts.onProgress;
        }
        if (callbacksOrOpts.signal) {
          signal = callbacksOrOpts.signal;
        }
        if (typeof callbacksOrOpts.startIndex === 'number' && callbacksOrOpts.startIndex >= 0) {
          startOverride = callbacksOrOpts.startIndex;
        }
      }

      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      if (ctx.freeClickChapters.length > 0) {
        const freeRes = await runFreeClickLoad({ onProgress, signal });
        if (freeRes && freeRes.demotedToPaid && freeRes.demotedToPaid.length > 0) {
          ctx.recomputeLockedTotals();
          ctx.stoppedAtIndex = ctx.resumeIndex;
          const firstDemoted = freeRes.demotedToPaid[0];
          return {
            status: 'price_mismatch',
            stoppedAtIndex: ctx.resumeIndex,
            chapter: firstDemoted.chapter,
            xuCost: firstDemoted.xuCost,
            expectedXu: 0,
            message: 'Một chương 0 Xu thực tế yêu cầu ' + (firstDemoted.xuCost || '?') + ' Xu nên đã dừng để xác nhận lại.',
            downloadedCount: ctx.resultsMap.size,
            totalCount: ctx.targetChapters.length
          };
        }
      }

      if (startOverride !== null) {
        ctx.resumeIndex = Math.min(ctx.lockedChapters.length, Math.max(ctx.resumeIndex, startOverride));
        ctx.stoppedAtIndex = ctx.resumeIndex;
      }

      if (!ctx.balance) {
        ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
      }

      for (let i = ctx.resumeIndex; i < ctx.lockedChapters.length; i++) {
        if (signal && signal.aborted) {
          ctx.stoppedAtIndex = i;
          ctx.resumeIndex = i;
          throw NS.SiteDom.createAbortError();
        }

        const item = ctx.lockedChapters[i];

        if (
          ctx.balance &&
          !ctx.balance.hasPlan &&
          ctx.balance.loggedIn &&
          item.xuCost > 0 &&
          ctx.balance.totalXu < item.xuCost
        ) {
          ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
          if (signal && signal.aborted) {
            ctx.stoppedAtIndex = i;
            ctx.resumeIndex = i;
            throw NS.SiteDom.createAbortError();
          }
          if (!ctx.balance.loggedIn) {
            ctx.stoppedAtIndex = i;
            ctx.resumeIndex = i;
            return {
              status: 'not_logged_in',
              stoppedAtIndex: i,
              chapter: item.chapter,
              message: 'Phiên đăng nhập đã hết hạn.',
              failedChapters: [{ chapter: item.chapter, error: 'Phiên đăng nhập đã hết hạn.' }]
            };
          }
          if (!ctx.balance.hasPlan && ctx.balance.totalXu < item.xuCost) {
            ctx.stoppedAtIndex = i;
            ctx.resumeIndex = i;
            return {
              status: 'insufficient_coins',
              stoppedAtIndex: i,
              chapter: item.chapter,
              xuCost: item.xuCost, balance: ctx.balance,
              downloadedCount: ctx.resultsMap.size,
              totalCount: ctx.targetChapters.length
            };
          }
        }

        let res;
        try {
          res = await NS.SiteApi.unlockVipChapterViaIframe(
            item.chapter.url,
            item.xuCost,
            signal,
            {
              chapterNumber: item.chapter.number,
              maxAllowedXu: item.priceKnown && item.xuCost > 0 ? item.xuCost : null
            }
          );
        } catch (err) {
          ctx.stoppedAtIndex = i;
          ctx.resumeIndex = i;
          if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
            throw NS.SiteDom.createAbortError();
          }
          const msg = err && err.message ? err.message : String(err);
          return {
            status: 'error',
            stoppedAtIndex: i,
            chapter: item.chapter,
            message: msg,
            failedChapters: [{ chapter: item.chapter, error: msg }]
          };
        }

        if (signal && signal.aborted) {
          ctx.stoppedAtIndex = i;
          ctx.resumeIndex = i;
          throw NS.SiteDom.createAbortError();
        }

        if (res && res.status === 'unlocked') {
          const record = {
            slug: ctx.bookMeta.slug,
            number: Number(item.chapter.number),
            key: item.chapter.key,
            title: res.title || item.chapter.title,
            paragraphs: res.paragraphs,
            url: item.chapter.url
          };
          await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
          ctx.resultsMap.set(Number(item.chapter.number), record);
          const spentXu = (res.actualXuCost != null && Number.isFinite(Number(res.actualXuCost)))
            ? Number(res.actualXuCost)
            : item.xuCost;
          ctx.decrementLocalBalance(spentXu);

          ctx.resumeIndex = i + 1;
          ctx.stoppedAtIndex = i + 1;
          ctx.recomputeLockedTotals();

          if (onProgress) {
            onProgress({
              index: i + 1,
              current: i + 1,
              total: ctx.lockedChapters.length,
              chapter: item.chapter, balance: ctx.balance,
              remainingXu: ctx.balance ? ctx.balance.totalXu : undefined
            });
          }

          if (i + 1 < ctx.lockedChapters.length) {
            await NS.SiteDom.abortableSleep(450, signal);
          }
          continue;
        }

        if (res && res.status === 'price_mismatch') {
          ctx.stoppedAtIndex = i;
          ctx.resumeIndex = i;
          return {
            status: 'price_mismatch',
            stoppedAtIndex: i,
            chapter: item.chapter,
            xuCost: res.xuCost,
            expectedXu: res.expectedXu,
            message: res.message,
            downloadedCount: ctx.resultsMap.size,
            totalCount: ctx.targetChapters.length
          };
        }

        if (res && res.status === 'insufficient_coins') {
          try {
            ctx.balance = await NS.SiteApi.fetchUserBalance(signal);
          } catch (err) {
            if (NS.SiteDom.isAbortError(err)) {
              ctx.stoppedAtIndex = i;
              ctx.resumeIndex = i;
              throw err;
            }
          }
          ctx.stoppedAtIndex = i;
          ctx.resumeIndex = i;
          return {
            status: 'insufficient_coins',
            stoppedAtIndex: i,
            chapter: item.chapter,
            xuCost: item.xuCost, balance: ctx.balance,
            downloadedCount: ctx.resultsMap.size,
            totalCount: ctx.targetChapters.length
          };
        }

        if (res && res.status === 'not_logged_in') {
          const msg = res.message || 'Vui lòng đăng nhập để mở khóa chương VIP.';
          ctx.stoppedAtIndex = i;
          ctx.resumeIndex = i;
          return {
            status: 'not_logged_in',
            stoppedAtIndex: i,
            chapter: item.chapter,
            message: msg,
            failedChapters: [{ chapter: item.chapter, error: msg }]
          };
        }

        const errMsg = (res && res.message) || 'Không thể mở khóa chương VIP.';
        ctx.stoppedAtIndex = i;
        ctx.resumeIndex = i;
        return {
          status: 'error',
          stoppedAtIndex: i,
          chapter: item.chapter,
          message: errMsg,
          failedChapters: [{ chapter: item.chapter, error: errMsg }]
        };
      }

      ctx.recomputeLockedTotals();
      return {
        status: 'completed',
        downloadedCount: ctx.resultsMap.size,
        totalCount: ctx.targetChapters.length,
        failedChapters: []
      };
    } finally {
      releaseBusy();
    }
  }

  async function retryFailed(ctx, callbacksOrOpts, maybeSignal) {
    const releaseBusy = NS.Harmony ? NS.Harmony.acquireBgBusy('retryFailed', 'epub') : () => {};
    try {
      let onProgress = null;
      let signal = maybeSignal || ctx.defaultSignal || null;
      let overrideFailed = null;

      if (callbacksOrOpts && typeof callbacksOrOpts === 'object') {
        if (typeof callbacksOrOpts.onProgress === 'function') {
          onProgress = callbacksOrOpts.onProgress;
        }
        if (callbacksOrOpts.signal) {
          signal = callbacksOrOpts.signal;
        }
        if (Array.isArray(callbacksOrOpts.failedChapters) && callbacksOrOpts.failedChapters.length > 0) {
          overrideFailed = callbacksOrOpts.failedChapters;
        }
      }

      if (signal && signal.aborted) {
        throw NS.SiteDom.createAbortError();
      }

      const toRetry = (overrideFailed || ctx.failedChapters).slice();
      if (toRetry.length === 0) {
        return {
          failedChapters: [],
          freeClickChapters: ctx.freeClickChapters.slice(),
          freeClickCount: ctx.freeClickChapters.length,
          lockedChapters: ctx.lockedChapters.slice(), totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount,
          openCount: ctx.resultsMap.size,
          totalCount: ctx.targetChapters.length,
          unlockedCount: ctx.resultsMap.size, balance: ctx.balance, resultsMap: ctx.resultsMap};
      }

      const gate = NS.SiteApi.createRateGate();
      const newFailedByNum = new Map();
      const newlyFreeClickByNum = new Map();
      const newlyLockedByNum = new Map();
      let cursor = 0;
      let done = 0;
      const concurrency = Math.min(3, toRetry.length);

      const worker = async () => {
        while (cursor < toRetry.length) {
          if (signal && signal.aborted) {
            throw NS.SiteDom.createAbortError();
          }
          const entry = toRetry[cursor++];
          const ch = entry.chapter || entry;
          const num = Number(ch.number);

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
                number: num,
                key: ch.key,
                title: parsed.title || ch.title,
                paragraphs: parsed.paragraphs,
                url: ch.url
              };
              await NS.CacheStore.putChapter(ctx.bookMeta.slug, record);
              ctx.resultsMap.set(num, record);
            } else if (parsed && parsed.isLocked) {
              const classified = ctx.classifyLockedChapter(ch, parsed);
              if (classified.isFreeClick) {
                newlyFreeClickByNum.set(num, classified.item);
              } else {
                newlyLockedByNum.set(num, classified.item);
              }
            } else {
              newFailedByNum.set(num, {
                chapter: ch,
                error: 'Không tìm thấy nội dung chương.'
              });
            }
          } catch (err) {
            if (NS.SiteDom.isAbortError(err) || (signal && signal.aborted)) {
              throw NS.SiteDom.createAbortError();
            }
            newFailedByNum.set(num, {
              chapter: ch,
              error: err && err.message ? err.message : String(err)
            });
          }

          done += 1;
          if (onProgress) {
            onProgress({
              done,
              current: done,
              total: toRetry.length,
              chapter: ch
            });
          }
        }
      };

      const workers = [];
      for (let w = 0; w < concurrency; w++) {
        workers.push(worker());
      }
      await Promise.all(workers);

      if (newlyFreeClickByNum.size > 0) {
        const existingFreeNums = new Set(ctx.freeClickChapters.map((it) => Number(it.chapter.number)));
        for (const [num, freeItem] of newlyFreeClickByNum.entries()) {
          if (!existingFreeNums.has(num)) {
            ctx.freeClickChapters.push(freeItem);
            existingFreeNums.add(num);
          }
        }
        ctx.freeClickChapters.sort((a, b) => Number(a.chapter.number) - Number(b.chapter.number));
      }

      if (newlyLockedByNum.size > 0) {
        const existingLockedNums = new Set(ctx.lockedChapters.map((it) => Number(it.chapter.number)));
        for (const [num, lockedItem] of newlyLockedByNum.entries()) {
          if (!existingLockedNums.has(num)) {
            ctx.lockedChapters.push(lockedItem);
            existingLockedNums.add(num);
          }
        }
        ctx.lockedChapters.sort((a, b) => Number(a.chapter.number) - Number(b.chapter.number));
        ctx.recomputeLockedTotals();
      }

      const nextFailed = [];
      for (let i = 0; i < ctx.targetChapters.length; i++) {
        const num = Number(ctx.targetChapters[i].number);
        if (newFailedByNum.has(num)) {
          nextFailed.push(newFailedByNum.get(num));
        }
      }
      // Include any entries not matched in ctx.targetChapters just in case
      for (const [num, entry] of newFailedByNum.entries()) {
        if (!ctx.targetOrderIndex.has(num)) {
          nextFailed.push(entry);
        }
      }
      ctx.failedChapters = nextFailed;

      return {
        failedChapters: ctx.failedChapters.slice(),
        freeClickChapters: ctx.freeClickChapters.slice(),
        freeClickCount: ctx.freeClickChapters.length,
        lockedChapters: ctx.lockedChapters.slice(), totalRequiredXu: ctx.totalRequiredXu, unknownPriceCount: ctx.unknownPriceCount,
        openCount: ctx.resultsMap.size,
        totalCount: ctx.targetChapters.length,
        unlockedCount: ctx.resultsMap.size, balance: ctx.balance, resultsMap: ctx.resultsMap};
    } finally {
      releaseBusy();
    }
  }

  NS.DownloaderUnlock = { runVipUnlock, retryFailed };
})();
