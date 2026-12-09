(function () {
  'use strict';
  const NS = typeof WNEpub !== 'undefined' ? WNEpub : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  function beginAbortableTask(state) {
    if (state.abortController) {
      try {
        state.abortController.abort();
      } catch (_err) {
        // Ignore previous controller abort.
      }
    }
    state.abortController = new AbortController();
    return state.abortController;
  }

  async function loadBookAndToc(state) {
    state.view = 'loading-toc';
    state.errorMessage = '';
    NS.UiViews.render(state);
    const controller = beginAbortableTask(state);
    try {
      const SiteApi = NS.SiteApi;
      const CacheStore = NS.CacheStore;
      if (!SiteApi || typeof SiteApi.fetchBookMeta !== 'function' || typeof SiteApi.fetchAllChaptersList !== 'function') {
        throw new Error('Không tìm thấy mô-đun kết nối webnovel.vn (SiteApi).');
      }
      const bookMeta = await SiteApi.fetchBookMeta(state.ctx.novelUrl, { signal: controller.signal });
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      const allChapters = await SiteApi.fetchAllChaptersList(bookMeta, { signal: controller.signal });
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      let cachedCount = 0;
      if (CacheStore && typeof CacheStore.countChapters === 'function' && bookMeta && bookMeta.slug) {
        cachedCount = Number(await CacheStore.countChapters(bookMeta.slug)) || 0;
      }
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      state.bookMeta = bookMeta;
      state.allChapters = Array.isArray(allChapters) ? allChapters : [];
      state.cachedCount = cachedCount;
      const total = state.allChapters.length;
      if (total === 0) {
        throw new Error('Không tìm thấy chương nào trong mục lục truyện.');
      }
      const isChapterPage = (state.ctx.type || state.ctx.pageType) === 'chapter';
      state.rangeMode = isChapterPage ? 'range' : 'all';
      state.fromInput = String(isChapterPage ? NS.UiCore.getCurrentChapterOrdinal(state.allChapters, state.ctx) : 1);
      state.toInput = String(total);
      state.validationError = '';
      state.view = 'setup';
      NS.UiViews.render(state);
    } catch (err) {
      if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
      state.view = 'error';
      state.canRetryToc = true;
      state.errorMessage = `Không thể tải mục lục truyện: ${NS.UiCore.formatErrorMessage(err)}`;
      NS.UiViews.render(state);
    }
  }

  function validateAndSliceChapters(state) {
    const total = state.allChapters.length;
    if (state.rangeMode === 'all') {
      return { ok: true, chapters: state.allChapters.slice() };
    }
    const fromRaw = String(state.fromInput ?? '').trim();
    const toRaw = String(state.toInput ?? '').trim();
    if (!fromRaw || !toRaw) {
      return { ok: false, error: 'Vui lòng nhập đầy đủ số chương bắt đầu và kết thúc.' };
    }
    if (!/^\d+$/.test(fromRaw) || !/^\d+$/.test(toRaw)) {
      return { ok: false, error: 'Số chương phải là số nguyên dương.' };
    }
    const fromNum = Number(fromRaw);
    const toNum = Number(toRaw);
    if (fromNum < 1 || toNum < 1) {
      return { ok: false, error: 'Số chương phải lớn hơn hoặc bằng 1.' };
    }
    if (fromNum > toNum) {
      return { ok: false, error: 'Giá trị "Từ chương" phải nhỏ hơn hoặc bằng "Đến chương".' };
    }
    if (fromNum > total) {
      return { ok: false, error: `Truyện chỉ có ${total} chương.` };
    }
    const clampedTo = Math.min(toNum, total);
    const slice = state.allChapters.slice(fromNum - 1, clampedTo);
    if (slice.length === 0) {
      return { ok: false, error: 'Khoảng chương đã chọn không có chương nào.' };
    }
    return { ok: true, chapters: slice };
  }

  async function handleStartScan(state) {
    const check = validateAndSliceChapters(state);
    if (!check.ok) {
      state.validationError = check.error;
      NS.UiViews.render(state);
      return;
    }
    state.validationError = '';
    state.skipPaidBuild = false;
    state.selectedChapters = check.chapters;
    state.view = 'scan';
    state.scanProgress = {
      current: 0,
      total: check.chapters.length,
      pct: 0,
      message: `Đang kiểm tra chương 0/${check.chapters.length}...`,
    };
    NS.UiViews.render(state);
    const controller = beginAbortableTask(state);
    try {
      const session = NS.UiCore.createDownloadSession(state.bookMeta, state.selectedChapters, controller.signal);
      state.session = session;
      const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang kiểm tra chương...');
      const scanFn = typeof session.scanChapters === 'function' ? session.scanChapters : session.scan;
      if (typeof scanFn !== 'function') {
        throw new Error('Phiên tải không hỗ trợ bước kiểm tra chương.');
      }
      const summary = await scanFn.call(session, { signal: controller.signal, onProgress });
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      let rawBalance = summary && summary.balance ? summary.balance : null;
      if (!rawBalance) {
        rawBalance = await NS.UiCore.fetchCurrentBalance(controller.signal);
      }
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      state.scanSummary = summary || {};
      state.balance = NS.UiCore.normalizeBalance(rawBalance);
      if (state.CacheStoreDirty) {
        state.CacheStoreDirty = false;
      }
      const locked = Array.isArray(state.scanSummary.lockedChapters) ? state.scanSummary.lockedChapters : [];
      const freeClickCount = NS.UiCore.getFreeClickCount(state.scanSummary);
      const failed = Array.isArray(state.scanSummary.failedChapters) ? state.scanSummary.failedChapters : [];
      if (locked.length > 0) {
        state.view = 'vip-confirm';
        NS.UiViews.render(state);
        return;
      }
      if (freeClickCount > 0) {
        await handleRunFreeClick(state, false);
        return;
      }
      if (failed.length > 0) {
        state.failedChapters = failed;
        state.failSource = 'scan';
        state.view = 'partial-failure';
        NS.UiViews.render(state);
        return;
      }
      await runBuildStep(state, { includeMissingPlaceholders: false });
    } catch (err) {
      if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
      state.view = 'error';
      state.canRetryToc = false;
      state.errorMessage = `Lỗi khi kiểm tra chương: ${NS.UiCore.formatErrorMessage(err)}`;
      NS.UiViews.render(state);
    }
  }

  function applyPaidRequiredResult(state, res) {
    const prevSummary = state.scanSummary || {};
    const nextLocked = Array.isArray(res?.lockedChapters)
      ? res.lockedChapters
      : (Array.isArray(prevSummary.lockedChapters) ? prevSummary.lockedChapters : []);
    const nextFreeClick = Array.isArray(res?.freeClickChapters)
      ? res.freeClickChapters
      : (Array.isArray(prevSummary.freeClickChapters) ? prevSummary.freeClickChapters : []);
    const nextBalance = res?.balance || prevSummary.balance || state.balance;
    state.scanSummary = Object.assign({}, prevSummary, {
      lockedChapters: nextLocked,
      freeClickChapters: nextFreeClick,
      freeClickCount: typeof res?.freeClickCount === 'number' ? res.freeClickCount : nextFreeClick.length,
      totalRequiredXu: res?.totalRequiredXu ?? prevSummary.totalRequiredXu ?? 0,
      unknownPriceCount: res?.unknownPriceCount ?? prevSummary.unknownPriceCount ?? 0,
      openCount: res?.openCount ?? prevSummary.openCount,
      balance: nextBalance,
    });
    if (res?.balance) {
      state.balance = NS.UiCore.normalizeBalance(res.balance);
    }
    state.view = 'vip-confirm';
    NS.UiViews.render(state);
  }

  async function handleRunFreeClick(state, skipPaidBuild = false) {
    if (!state.session) return;
    const freeClickCount = NS.UiCore.getFreeClickCount(state.scanSummary);
    state.skipPaidBuild = Boolean(skipPaidBuild);
    state.view = 'unlocking';
    state.workProgress = {
      phase: 'free-click',
      current: 0,
      total: freeClickCount,
      pct: 0,
      message: 'Đang tải chương miễn phí (0 Xu)...',
      subtext: '',
      safetyBadge: 'An toàn: chỉ mở chương miễn phí (0 Xu) — tuyệt đối không trừ xu',
    };
    NS.UiViews.render(state);
    const controller = beginAbortableTask(state);
    try {
      if (typeof state.session.runFreeClickLoad !== 'function') {
        throw new Error('Phiên tải không hỗ trợ mở chương miễn phí (0 Xu).');
      }
      const onProgress = NS.UiCore.createProgressReporter(
        state,
        () => NS.UiViews.render(state),
        'Đang tải chương miễn phí (0 Xu)...'
      );
      const res = await state.session.runFreeClickLoad({
        freeOnly: true,
        skipPaidBuild: Boolean(skipPaidBuild),
        signal: controller.signal,
        onProgress,
      });
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      if (res && res.status === 'paid_required') {
        applyPaidRequiredResult(state, res);
        return;
      }
      const resFailed = Array.isArray(res?.failedChapters) ? res.failedChapters : [];
      const sessionFailed = typeof state.session.getState === 'function'
        ? (state.session.getState()?.failedChapters || [])
        : [];
      const failed = resFailed.length > 0 ? resFailed : sessionFailed;
      if (failed.length > 0) {
        state.failedChapters = failed;
        state.failSource = resFailed.length > 0 ? 'free-click' : 'scan';
        state.view = 'partial-failure';
        NS.UiViews.render(state);
        return;
      }
      await runBuildStep(state, { includeMissingPlaceholders: false });
    } catch (err) {
      if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
      state.view = 'error';
      state.canRetryToc = false;
      state.errorMessage = `Lỗi khi tải chương miễn phí: ${NS.UiCore.formatErrorMessage(err)}`;
      NS.UiViews.render(state);
    }
  }

  async function handleRunVipUnlock(state, startIndex = 0) {
    if (!state.session) return;
    state.skipPaidBuild = false;
    const totalLocked = Array.isArray(state.scanSummary?.lockedChapters)
      ? state.scanSummary.lockedChapters.length
      : state.selectedChapters.length;
    state.view = 'unlock';
    state.workProgress = {
      current: startIndex,
      total: totalLocked,
      pct: totalLocked > 0 ? Math.round((startIndex / totalLocked) * 100) : 0,
      phase: 'unlock',
      message: startIndex > 0 ? 'Đang kiểm tra lại số dư & tải tiếp...' : 'Đang chuẩn bị mở khóa chương VIP...',
      subtext: '',
    };
    NS.UiViews.render(state);
    const controller = beginAbortableTask(state);
    try {
      if (startIndex > 0) {
        const refreshed = await NS.UiCore.fetchCurrentBalance(controller.signal);
        if (refreshed) {
          state.balance = NS.UiCore.normalizeBalance(refreshed);
        }
        if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      }
      const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang mở khóa chương VIP...');
      const res = await state.session.runVipUnlock({
        startIndex,
        signal: controller.signal,
        onProgress,
      });
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      const isInsufficient = Boolean(
        res && (res.status === 'insufficient_coins' || res.stoppedReason === 'insufficient_coins' || res.insufficientCoins)
      );
      if (isInsufficient) {
        state.insufficientResult = res;
        state.view = 'insufficient-coins';
        NS.UiViews.render(state);
        return;
      }
      if (res && res.status === 'price_mismatch') {
        state.priceMismatchResult = res;
        state.view = 'price-mismatch';
        NS.UiViews.render(state);
        return;
      }
      const resFailed = Array.isArray(res?.failedChapters) ? res.failedChapters : [];
      const sessionFailed = typeof state.session.getState === 'function'
        ? (state.session.getState()?.failedChapters || [])
        : [];
      const failed = resFailed.length > 0 ? resFailed : sessionFailed;
      if (failed.length > 0) {
        state.failedChapters = failed;
        state.failSource = resFailed.length > 0 ? 'unlock' : 'scan';
        state.view = 'partial-failure';
        NS.UiViews.render(state);
        return;
      }
      await runBuildStep(state, { includeMissingPlaceholders: false });
    } catch (err) {
      if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
      state.view = 'error';
      state.canRetryToc = false;
      state.errorMessage = `Lỗi khi mở khóa chương VIP: ${NS.UiCore.formatErrorMessage(err)}`;
      NS.UiViews.render(state);
    }
  }

  async function runBuildStep(state, buildOpts) {
    if (!state.session) return;
    state.view = 'building';
    state.workProgress = {
      current: 0,
      total: 1,
      pct: 20,
      phase: 'build',
      message: 'Đang tải ảnh bìa & đóng gói EPUB...',
      subtext: '',
    };
    NS.UiViews.render(state);
    const controller = beginAbortableTask(state);
    try {
      const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang tải ảnh bìa & đóng gói EPUB...');
      const result = await state.session.buildAndDownloadEpub(
        Object.assign({ includeMissingPlaceholders: false }, buildOpts || {}),
        onProgress
      );
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      state.completionResult = result || {};
      state.view = 'complete';
      NS.UiViews.render(state);
    } catch (err) {
      if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
      state.view = 'error';
      state.canRetryToc = false;
      state.errorMessage = `Lỗi khi đóng gói file EPUB: ${NS.UiCore.formatErrorMessage(err)}`;
      NS.UiViews.render(state);
    }
  }

  async function handleRetryFailed(state) {
    if (!state.session) return;
    const controller = beginAbortableTask(state);
    state.view = 'unlock';
    state.workProgress = {
      current: 0,
      total: state.failedChapters.length,
      pct: 0,
      phase: 'retry',
      message: `Đang thử lại ${state.failedChapters.length} chương bị lỗi...`,
      subtext: '',
    };
    NS.UiViews.render(state);
    try {
      const onProgress = NS.UiCore.createProgressReporter(state, () => NS.UiViews.render(state), 'Đang thử lại chương lỗi...');
      let res;
      if (typeof state.session.retryFailed === 'function') {
        res = await state.session.retryFailed({
          failedChapters: state.failedChapters,
          signal: controller.signal,
          onProgress,
        });
      } else if (typeof state.session.retryFailedChapters === 'function') {
        res = await state.session.retryFailedChapters({
          failedChapters: state.failedChapters,
          signal: controller.signal,
          onProgress,
        });
      } else if (state.failSource === 'unlock' && typeof state.session.runVipUnlock === 'function') {
        res = await state.session.runVipUnlock({
          chapters: state.failedChapters,
          signal: controller.signal,
          onProgress,
        });
      } else {
        const scanFn = typeof state.session.scanChapters === 'function' ? state.session.scanChapters : state.session.scan;
        res = await scanFn.call(state.session, { signal: controller.signal, onProgress });
      }
      if (!NS.UiCore.isCurrentModal(state) || controller.signal.aborted) return;
      const isInsufficient = Boolean(
        res && (res.status === 'insufficient_coins' || res.stoppedReason === 'insufficient_coins' || res.insufficientCoins)
      );
      if (isInsufficient) {
        state.insufficientResult = res;
        state.view = 'insufficient-coins';
        NS.UiViews.render(state);
        return;
      }
      if (res && res.status === 'price_mismatch') {
        state.priceMismatchResult = res;
        state.view = 'price-mismatch';
        NS.UiViews.render(state);
        return;
      }
      if (res && res.status === 'paid_required') {
        applyPaidRequiredResult(state, res);
        return;
      }
      const remainingFailed = Array.isArray(res?.failedChapters) ? res.failedChapters : [];
      if (remainingFailed.length > 0) {
        state.failedChapters = remainingFailed;
        state.view = 'partial-failure';
        NS.UiViews.render(state);
        return;
      }
      const sessionState = typeof state.session.getState === 'function' ? state.session.getState() : null;
      if (sessionState && typeof sessionState === 'object') {
        state.scanSummary = Object.assign({}, state.scanSummary || {}, sessionState);
      }
      if (res && typeof res === 'object') {
        state.scanSummary = Object.assign({}, state.scanSummary || {}, res);
      }
      if (res && res.balance) {
        state.balance = NS.UiCore.normalizeBalance(res.balance);
      } else if (sessionState && sessionState.balance) {
        state.balance = NS.UiCore.normalizeBalance(sessionState.balance);
      }
      const locked = Array.isArray(res?.lockedChapters)
        ? res.lockedChapters
        : (Array.isArray(sessionState?.lockedChapters)
            ? sessionState.lockedChapters
            : (Array.isArray(state.scanSummary?.lockedChapters) ? state.scanSummary.lockedChapters : []));
      const freeClickCount = res && (typeof res.freeClickCount === 'number' || Array.isArray(res.freeClickChapters))
        ? NS.UiCore.getFreeClickCount(res)
        : (sessionState && (typeof sessionState.freeClickCount === 'number' || Array.isArray(sessionState.freeClickChapters))
            ? NS.UiCore.getFreeClickCount(sessionState)
            : NS.UiCore.getFreeClickCount(state.scanSummary));
      if (!state.skipPaidBuild && locked.length > 0) {
        state.view = 'vip-confirm';
        NS.UiViews.render(state);
        return;
      }
      if (freeClickCount > 0) {
        await handleRunFreeClick(state, Boolean(state.skipPaidBuild));
        return;
      }
      await runBuildStep(state, { includeMissingPlaceholders: false });
    } catch (err) {
      if (!NS.UiCore.isCurrentModal(state) || NS.UiCore.isAbortError(err)) return;
      state.view = 'error';
      state.canRetryToc = false;
      state.errorMessage = `Lỗi khi thử lại: ${NS.UiCore.formatErrorMessage(err)}`;
      NS.UiViews.render(state);
    }
  }

  function handleCancelActiveTask(state) {
    if (state.abortController) {
      try {
        state.abortController.abort();
      } catch (_err) {
        // Ignore abort error.
      }
    }
    if (state.view === 'scan' && state.bookMeta) {
      state.view = 'setup';
      NS.UiViews.render(state);
      return;
    }
    NS.UiCore.closeModal();
  }

  async function handleClearCache(state) {
    if (!state.bookMeta || !state.bookMeta.slug || state.busyClearingCache) return;
    state.busyClearingCache = true;
    NS.UiViews.render(state);
    try {
      await NS.UiCore.clearBookCache(state.bookMeta.slug);
      if (!NS.UiCore.isCurrentModal(state)) return;
      state.cachedCount = 0;
    } catch (err) {
      if (!NS.UiCore.isCurrentModal(state)) return;
      state.validationError = `Không xóa được bộ nhớ tạm: ${NS.UiCore.formatErrorMessage(err)}`;
    } finally {
      if (NS.UiCore.isCurrentModal(state)) {
        state.busyClearingCache = false;
        NS.UiViews.render(state);
      }
    }
  }
  NS.UiActions = {
    beginAbortableTask,
    loadBookAndToc,
    validateAndSliceChapters,
    handleStartScan,
    applyPaidRequiredResult,
    handleRunFreeClick,
    handleRunVipUnlock,
    runBuildStep,
    handleRetryFailed,
    handleCancelActiveTask,
    handleClearCache
  };
})();
