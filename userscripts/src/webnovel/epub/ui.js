(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined' ? WNEpub : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));
  const { MODAL_HOST_ID, TRIGGER_STYLE_ID, TRIGGER_BTN_CLASS, FAB_ID, TRIGGER_CSS, MODAL_CSS } = NS.UiStyles;

  function injectTriggerStyles() {
    if (typeof document === 'undefined') return;
    if (document.getElementById(TRIGGER_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = TRIGGER_STYLE_ID;
    style.textContent = TRIGGER_CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function getPageContextSafe() {
    const SiteApi = NS.SiteApi;
    if (!SiteApi || typeof SiteApi.getPageContext !== 'function') return null;
    try {
      return SiteApi.getPageContext();
    } catch (_err) {
      return null;
    }
  }

  function formatErrorMessage(err) {
    if (!err) return 'Đã xảy ra lỗi không xác định.';
    if (typeof err === 'string') return err;
    if (err.name === 'AbortError') return 'Thao tác đã được hủy.';
    return err.message || 'Đã xảy ra lỗi không xác định.';
  }

  function isAbortError(err) {
    return Boolean(err && (err.name === 'AbortError' || err.code === 'ABORT_ERR'));
  }

  async function clearBookCache(slug) {
    const CacheStore = NS.CacheStore;
    if (!CacheStore || !slug) return;
    if (typeof CacheStore.clearBook === 'function') return CacheStore.clearBook(slug);
    if (typeof CacheStore.clearNovel === 'function') return CacheStore.clearNovel(slug);
    if (typeof CacheStore.deleteBook === 'function') return CacheStore.deleteBook(slug);
    if (typeof CacheStore.clearChapters === 'function') return CacheStore.clearChapters(slug);
  }

  async function fetchCurrentBalance(signal) {
    const SiteApi = NS.SiteApi;
    if (SiteApi) {
      if (typeof SiteApi.fetchBalance === 'function') return SiteApi.fetchBalance({ signal });
      if (typeof SiteApi.fetchUserBalance === 'function') return SiteApi.fetchUserBalance({ signal });
      if (typeof SiteApi.getUserBalance === 'function') return SiteApi.getUserBalance({ signal });
      if (typeof SiteApi.getBalance === 'function') return SiteApi.getBalance({ signal });
    }
    return null;
  }

  function normalizeBalance(raw) {
    const b = raw || {};
    const xu = Number(b.xu ?? 0) || 0;
    const bonusXu = Number(b.bonusXu ?? 0) || 0;
    const totalXu = Number(b.totalXu ?? (xu + bonusXu)) || 0;
    return {
      loggedIn: Boolean(b.loggedIn),
      xu,
      bonusXu,
      totalXu,
      hasPlan: Boolean(b.hasPlan),
      planEndDate: b.planEndDate ? String(b.planEndDate) : '',
    };
  }

  function getFreeClickCount(summary) {
    if (!summary) return 0;
    if (typeof summary.freeClickCount === 'number') return summary.freeClickCount;
    return summary.freeClickChapters?.length || 0;
  }

  function getOpenCount(summary) {
    if (!summary) return 0;
    if (typeof summary.openCount === 'number') return summary.openCount;
    if (typeof summary.unlockedCount === 'number') return summary.unlockedCount;
    if (Array.isArray(summary.readyChapters)) return summary.readyChapters.length;
    if (Array.isArray(summary.openChapters)) return summary.openChapters.length;
    if (typeof summary.downloadedCount === 'number') return summary.downloadedCount;
    if (Array.isArray(summary.unlockedChapters)) return summary.unlockedChapters.length;
    if (summary.resultsMap instanceof Map) return summary.resultsMap.size;
    const total = typeof summary.totalCount === 'number' ? summary.totalCount : 0;
    const locked = Array.isArray(summary.lockedChapters) ? summary.lockedChapters.length : 0;
    const freeClick = getFreeClickCount(summary);
    const failed = Array.isArray(summary.failedChapters) ? summary.failedChapters.length : 0;
    return Math.max(0, total - locked - freeClick - failed);
  }

  function createDownloadSession(bookMeta, chapters, signal) {
    const Downloader = NS.Downloader;
    if (!Downloader || typeof Downloader.createSession !== 'function') {
      throw new Error('Không tìm thấy mô-đun tải truyện (Downloader).');
    }
    return Downloader.createSession({ bookMeta, chapters, signal });
  }

  function getCurrentChapterOrdinal(allChapters, ctx) {
    if (!Array.isArray(allChapters) || allChapters.length === 0 || !ctx) return 1;
    const targetKey = ctx.chapterKey ?? ctx.currentChapterKey ?? ctx.chapterNumber ?? ctx.chapterNum;
    if (targetKey !== undefined && targetKey !== null && targetKey !== '') {
      const idx = allChapters.findIndex((ch) => ch && ch.key != null && String(ch.key) === String(targetKey));
      if (idx >= 0) return idx + 1;
      const numTarget = Number(targetKey);
      if (Number.isFinite(numTarget)) {
        const numIdx = allChapters.findIndex((ch) => ch && Number(ch.number) === numTarget);
        if (numIdx >= 0) return numIdx + 1;
      }
    }
    if (ctx.chapterUrl) {
      const idx = allChapters.findIndex((ch) => ch && ch.url === ctx.chapterUrl);
      if (idx >= 0) return idx + 1;
    }
    return 1;
  }

  function createProgressReporter(state, renderFn, defaultText) {
    return function onProgress(info) {
      if (!modalState || modalState !== state) return;
      const p = info || {};
      const current = Number(p.current ?? p.completed ?? p.index ?? 0);
      const total = Number(p.total ?? p.totalCount ?? 0);
      const pct = total > 0 ? Math.min(100, Math.max(0, Math.round((current / total) * 100))) : (Number(p.percent) || 0);

      if (state.view === 'scan') {
        state.scanProgress = {
          current,
          total,
          pct,
          message: p.message || `Đang kiểm tra chương ${current}/${total || '?'}...`,
        };
      } else if (state.view === 'unlock' || state.view === 'unlocking' || state.view === 'building') {
        const prev = state.workProgress || {};
        const phase = p.phase || prev.phase || (state.view === 'building' ? 'build' : 'unlock');
        const chapterKey = p.chapter?.key ?? p.chapterKey;
        let msg = p.message || defaultText;
        if (phase === 'free-click' && chapterKey !== undefined && total > 0 && !p.message) {
          msg = `Đang tải chương miễn phí (0 Xu): Chương ${chapterKey} (${current}/${total})...`;
        }
        state.workProgress = {
          current,
          total,
          pct,
          phase,
          message: msg,
          subtext: p.subtext || '',
          chapterKey,
          remainingXu: p.remainingXu,
          safetyBadge: p.safetyBadge ?? prev.safetyBadge,
        };
      }
      renderFn();
    };
  }

  function init() {
    if (typeof document === 'undefined') return;
    if (document.contentType && !/html/i.test(document.contentType)) return;

    const ctx = getPageContextSafe();
    if (!ctx) return;

    injectTriggerStyles();

    const pageType = ctx.type || ctx.pageType;
    let placedInContainer = false;

    if (pageType === 'novel') {
      const cta = document.querySelector('.book-detail__cta');
      if (cta) {
        if (!cta.querySelector(`.${TRIGGER_BTN_CLASS}`)) {
          const btn = NS.UiViews.el('button', {
            type: 'button',
            className: `btn btn--outline ${TRIGGER_BTN_CLASS}`,
            onClick: () => openModal(getPageContextSafe() || ctx),
          }, 'Tải EPUB');
          cta.appendChild(btn);
        }
        placedInContainer = true;
      }
    } else if (pageType === 'chapter') {
      const actions = document.querySelector('.reader__actions');
      if (actions) {
        if (!actions.querySelector(`.${TRIGGER_BTN_CLASS}`)) {
          const btn = NS.UiViews.el('button', {
            type: 'button',
            className: `btn btn--outline ${TRIGGER_BTN_CLASS}`,
            onClick: () => openModal(getPageContextSafe() || ctx),
          }, 'Tải EPUB');
          actions.appendChild(btn);
        }
        placedInContainer = true;
      }
    }

    if (!placedInContainer && !document.getElementById(FAB_ID) && document.body) {
      const fab = NS.UiViews.el('button', {
        type: 'button',
        id: FAB_ID,
        onClick: () => openModal(getPageContextSafe() || ctx),
      }, 'Tải EPUB');
      document.body.appendChild(fab);
    }
  }

  function closeModal() {
    if (!modalState) return;
    if (modalState.abortController) {
      try {
        modalState.abortController.abort();
      } catch (_err) {
        // Ignore abort errors on cleanup.
      }
      modalState.abortController = null;
    }
    if (modalState.onKeyDown && typeof document !== 'undefined') {
      document.removeEventListener('keydown', modalState.onKeyDown);
    }
    if (typeof document !== 'undefined' && document.body && modalState.prevOverflow !== undefined) {
      document.body.style.overflow = modalState.prevOverflow;
    }
    if (modalState.host && modalState.host.parentNode) {
      modalState.host.parentNode.removeChild(modalState.host);
    }
    modalState = null;
  }

  async function openModal(ctxOverride) {
    const ctx = ctxOverride || getPageContextSafe();
    if (!ctx) return;

    if (modalState) {
      closeModal();
    }

    const host = document.createElement('div');
    host.id = MODAL_HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    const styleNode = document.createElement('style');
    styleNode.textContent = MODAL_CSS;
    const mount = document.createElement('div');
    shadow.appendChild(styleNode);
    shadow.appendChild(mount);

    const prevOverflow = document.body ? document.body.style.overflow : '';
    if (document.body) {
      document.body.style.overflow = 'hidden';
    }
    (document.body || document.documentElement).appendChild(host);

    const state = {
      host,
      shadow,
      mount,
      prevOverflow,
      ctx,
      view: 'loading-toc',
      abortController: null,
      bookMeta: null,
      allChapters: [],
      cachedCount: 0,
      rangeMode: (ctx.type || ctx.pageType) === 'chapter' ? 'range' : 'all',
      fromInput: '1',
      toInput: '1',
      validationError: '',
      selectedChapters: [],
      session: null,
      scanProgress: { current: 0, total: 0, pct: 0, message: 'Đang kiểm tra chương...' },
      scanSummary: null,
      balance: normalizeBalance(null),
      workProgress: { current: 0, total: 0, pct: 0, phase: 'unlock', message: '', subtext: '' },
      insufficientResult: null,
      priceMismatchResult: null,
      skipPaidBuild: false,
      failedChapters: [],
      failSource: 'scan',
      completionResult: null,
      errorMessage: '',
      canRetryToc: false,
      busyClearingCache: false,
    };

    const onKeyDown = (ev) => {
      if (ev.key === 'Escape' && modalState === state && !isBusyView(state.view)) {
        closeModal();
      }
    };
    state.onKeyDown = onKeyDown;
    document.addEventListener('keydown', onKeyDown);

    modalState = state;
    NS.UiViews.render(state);
    await NS.UiActions.loadBookAndToc(state);
  }

  function isBusyView(view) {
    return view === 'loading-toc' || view === 'scan' || view === 'unlock' || view === 'unlocking' || view === 'building';
  }

  function isCurrentModal(state) {
    return modalState === state;
  }

  NS.UiCore = {
    isCurrentModal,
    isBusyView,
    closeModal,
    clearBookCache,
    fetchCurrentBalance,
    normalizeBalance,
    getFreeClickCount,
    getOpenCount,
    createDownloadSession,
    getCurrentChapterOrdinal,
    createProgressReporter,
    formatErrorMessage,
    isAbortError
  };

  NS.UI = { init, openModal, closeModal };
  if (typeof globalThis === 'undefined' || !globalThis.__WNEPUB_TEST__) {
    init();
  }
})();
