(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  function mountNovelShortcut(slug) {
    const shadow = NS.UiTemplate.createShadowRoot();
    const wrap = document.createElement('div');
    wrap.className = 'wtd-bubble-wrap';
    const btn = document.createElement('button');
    btn.className = 'wtd-bubble-pill';
    btn.type = 'button';
    btn.title = 'Mở trang tạo Ebook (Batch + Cache)';
    btn.innerHTML = '<span>📘</span><span>Mở Tải Ebook</span>';
    btn.addEventListener('click', () => {
      location.href = `/truyen/${encodeURIComponent(slug)}/ebook`;
    });
    wrap.appendChild(btn);
    shadow.appendChild(wrap);
  }

  function createInitialState(novelProps, pageInfo) {
    const { SiteApi, UiStorage } = NS;
    const info = pageInfo || { mode: 'ebook', slug: novelProps.novelSlug, chapterSlug: null };
    const sitePrefs = SiteApi.readSiteTranslatorPrefs();
    const defaultLang = sitePrefs.targetLang || novelProps.locale || 'vi';
    const saved = UiStorage.loadPrefs({
      batchSize: 50,
      ebookConcurrency: 3,
      readerConcurrency: 1,
      minValidChars: 200,
      format: 'epub',
      embedCover: true,
      skipCached: true,
      autoExport: true,
      isFree: sitePrefs.isFree,
      translator: sitePrefs.translator || 'gemini-4',
      useMemory: sitePrefs.useMemory,
      targetLang: defaultLang
    });
    const sourceId = novelProps.defaultSourceId || (novelProps.sources[0] && novelProps.sources[0].sourceId) || 4;
    const targetLang = saved.targetLang || defaultLang;

    return {
      modalOpen: false,
      loadingInit: true,
      pageInfo: info,
      apiMode: info.mode === 'chapter' ? 'reader' : 'ebook',
      isFree: Boolean(saved.isFree),
      me: { authenticated: false, username: '', geminiKeys: 0, maxConcurrency: 1 },
      sourceId,
      toc: [],
      cacheSummary: { totalCount: 0, validCount: 0, maxSeq: 0, validUrls: new Set() },
      rangeMode: 'all',
      fromSeq: 1,
      toSeq: 1,
      translator: saved.translator,
      useMemory: saved.translator === 'google' ? false : Boolean(saved.useMemory),
      targetLang,
      batchSize: Number(saved.batchSize) || 50,
      ebookConcurrency: Math.min(10, Math.max(1, Number(saved.ebookConcurrency) || 1)),
      readerConcurrency: Math.min(3, Math.max(1, Number(saved.readerConcurrency) || 1)),
      minValidChars: Math.min(1000, Math.max(10, Number(saved.minValidChars) || 200)),
      format: saved.format === 'txt' ? 'txt' : 'epub',
      embedCover: saved.embedCover !== false,
      skipCached: saved.skipCached !== false,
      autoExport: saved.autoExport !== false,
      phase: 'idle',
      progress: { percent: 0, totalSelected: 0, skippedCount: 0, completedCount: 0, failedCount: 0, cacheHitCount: 0, cacheMissCount: 0, currentBatch: 0, totalBatches: 0 },
      waitSeconds: 0,
      waitReason: '',
      failedChapters: UiStorage.loadFailedChapters(novelProps.novelId, sourceId, targetLang),
      captchaChapter: null,
      fatalMessage: '',
      statusNotice: '',
      logs: [],
      abortController: null
    };
  }

  function populateSelects(state, els, novelProps) {
    els.bookTitleEl.textContent = novelProps.novelTitle || novelProps.novelSlug;
    els.bookAuthorEl.textContent = novelProps.author ? `Tác giả: ${novelProps.author}` : '';

    const sources = novelProps.sources.length > 0
      ? novelProps.sources
      : [{ sourceId: state.sourceId, sourceName: novelProps.defaultSourceName || `Nguồn #${state.sourceId}`, chapterCount: 0 }];
    sources.forEach((s) => {
      const opt = document.createElement('option');
      opt.value = String(s.sourceId);
      opt.textContent = `${s.sourceName || `Nguồn ${s.sourceId}`}${s.chapterCount ? ` (${s.chapterCount} chương)` : ''}`;
      if (Number(s.sourceId) === Number(state.sourceId)) opt.selected = true;
      els.sourceSelect.appendChild(opt);
    });

    NS.SiteApi.TARGET_LANGS.forEach((l) => {
      const opt = document.createElement('option');
      opt.value = l.code;
      opt.textContent = l.label;
      if (l.code === state.targetLang) opt.selected = true;
      els.langSelect.appendChild(opt);
    });

    els.isFreeChk.checked = state.isFree;
    els.useMemoryChk.checked = state.useMemory;
    els.batchSizeInput.value = String(state.batchSize);
    els.minCharsInput.value = String(state.minValidChars);
    els.formatSelect.value = state.format;
    els.skipCachedChk.checked = state.skipCached;
    els.embedCoverChk.checked = state.embedCover;
    els.autoExportChk.checked = state.autoExport;
  }

  function populateTranslators(state, els) {
    const list = NS.SiteApi.getTranslatorsForMode(state.apiMode, state.isFree);
    if (!list.some((t) => t.id === state.translator)) {
      state.translator = list[0] ? list[0].id : 'gemini-4';
    }
    els.translatorSelect.innerHTML = '';
    list.forEach((t) => {
      const opt = document.createElement('option');
      opt.value = t.id;
      opt.textContent = t.label;
      if (t.id === state.translator) opt.selected = true;
      els.translatorSelect.appendChild(opt);
    });
  }

  function persistPrefs(state) {
    NS.UiStorage.savePrefs({
      batchSize: state.batchSize,
      ebookConcurrency: state.ebookConcurrency,
      readerConcurrency: state.readerConcurrency,
      minValidChars: state.minValidChars,
      format: state.format,
      embedCover: state.embedCover,
      skipCached: state.skipCached,
      autoExport: state.autoExport,
      isFree: state.isFree,
      translator: state.translator,
      useMemory: state.useMemory,
      targetLang: state.targetLang
    });
  }

  async function runExport(ctx) {
    const { state, els, novelProps, render, appendLog } = ctx;
    const { CacheStore, Downloader, EpubBuilder, SiteApi } = NS;
    const targetList = state.rangeMode === 'range'
      ? Downloader.selectChaptersByMode(state.toc, { rangeMode: 'range', fromSeq: state.fromSeq, toSeq: state.toSeq })
      : state.toc.slice();
    if (targetList.length === 0) return;

    const prevPhase = state.phase;
    state.phase = 'exporting';
    state.statusNotice = '';
    state.fatalMessage = '';
    appendLog(`Đang đọc chương từ IndexedDB để đóng gói ${state.format.toUpperCase()}...`);
    render();

    try {
      const chapters = await CacheStore.getOrderedChapters(novelProps.novelId, state.sourceId, state.targetLang, targetList, state.minValidChars);
      if (chapters.length === 0) {
        state.fatalMessage = 'Chưa có chương hợp lệ nào trong cache cho khoảng đã chọn.';
        state.phase = prevPhase === 'exporting' ? 'idle' : prevPhase;
        render();
        return;
      }
      const baseName = EpubBuilder.sanitizeFilename(novelProps.novelSlug || novelProps.novelTitle || 'ebook');
      const rangeSuffix = state.rangeMode === 'range' ? `_c${state.fromSeq}-${state.toSeq}` : '';

      if (state.format === 'txt') {
        const { blob } = EpubBuilder.buildTxt({ title: novelProps.novelTitle, author: novelProps.author, chapters });
        EpubBuilder.triggerDownload(blob, `${baseName}${rangeSuffix}.txt`);
        state.statusNotice = `Đã xuất file TXT gồm ${chapters.length} chương!`;
      } else {
        let coverBytes = null;
        if (state.embedCover && novelProps.coverUrl) {
          appendLog('Đang tải & chuyển ảnh bìa sang JPEG...');
          coverBytes = await SiteApi.fetchCoverAsJpeg(novelProps.coverUrl);
          if (!coverBytes) appendLog('Không tải được ảnh bìa, tiếp tục đóng gói EPUB không ảnh bìa.');
        }
        const { blob } = await EpubBuilder.buildEpub({
          novelId: novelProps.novelId, title: novelProps.novelTitle, author: novelProps.author,
          description: novelProps.description, lang: state.targetLang, chapters, coverBytes,
          onProgress: (done, total) => { state.progress.percent = Math.round((done / total) * 100); render(); }
        });
        EpubBuilder.triggerDownload(blob, `${baseName}${rangeSuffix}.epub`);
        state.statusNotice = `Đã xuất file EPUB gồm ${chapters.length} chương${coverBytes ? ' (kèm ảnh bìa)' : ''}!`;
      }
      appendLog(state.statusNotice);
      state.phase = 'completed';
    } catch (err) {
      state.fatalMessage = `Lỗi khi đóng gói file: ${err ? err.message : err}`;
      appendLog(state.fatalMessage);
      state.phase = 'fatal';
    } finally {
      render();
    }
  }

  async function runStartDownload(ctx, modeOverride) {
    const { state, novelProps, render, appendLog } = ctx;
    const { CacheStore, Downloader, UiRender, UiStorage } = NS;
    state.fatalMessage = '';
    state.statusNotice = '';
    state.captchaChapter = null;
    state.waitSeconds = 0;
    state.waitReason = '';

    const effectiveMode = modeOverride || state.rangeMode;
    const retryInfo = effectiveMode === 'retryFailed' ? UiRender.getRetryTargetChapters(state) : { list: [] };
    const chapters = Downloader.selectChaptersByMode(state.toc, {
      rangeMode: effectiveMode, fromSeq: state.fromSeq, toSeq: state.toSeq,
      maxCachedSeq: state.cacheSummary.maxSeq, failedChapters: retryInfo.list
    });
    if (chapters.length === 0) {
      state.statusNotice = 'Không có chương nào cần tải trong phạm vi đã chọn.';
      render();
      return;
    }

    const prevFailed = state.failedChapters.slice();
    const controller = new AbortController();
    state.abortController = controller;
    state.phase = 'running';
    state.progress = { percent: 0, totalSelected: chapters.length, skippedCount: 0, completedCount: 0, failedCount: 0, cacheHitCount: 0, cacheMissCount: 0, currentBatch: 0, totalBatches: 0 };
    render();

    const result = await Downloader.runDownload({
      apiMode: state.apiMode, isFree: state.isFree, novelId: novelProps.novelId, sourceId: state.sourceId,
      translator: state.translator, useMemory: state.useMemory, targetLang: state.targetLang, chapters,
      skipCached: effectiveMode === 'retryFailed' ? false : state.skipCached, minValidChars: state.minValidChars,
      batchSize: state.batchSize, concurrency: state.apiMode === 'reader' ? state.readerConcurrency : state.ebookConcurrency,
      signal: controller.signal,
      onWaitCountdown: (sec, reason) => { state.waitSeconds = sec; state.waitReason = reason || ''; render(); },
      onProgress: (p) => {
        state.progress = { percent: p.percent, totalSelected: p.totalSelected, skippedCount: p.skippedCount, completedCount: p.completedCount, failedCount: p.failedCount, cacheHitCount: p.cacheHitCount || 0, cacheMissCount: p.cacheMissCount || 0, currentBatch: p.currentBatch, totalBatches: p.totalBatches };
        state.failedChapters = UiStorage.mergeFailedChapters(prevFailed, p.failedChapters || [], state.cacheSummary.validUrls);
        render();
      },
      onLog: appendLog
    });

    state.abortController = null;
    state.waitSeconds = 0;
    state.waitReason = '';
    state.phase = result.status;
    state.captchaChapter = result.captchaChapter || null;
    state.cacheSummary = await CacheStore.getCachedSummary(novelProps.novelId, state.sourceId, state.targetLang, state.minValidChars);
    state.failedChapters = UiStorage.mergeFailedChapters(prevFailed, result.failedChapters || [], state.cacheSummary.validUrls);
    UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, state.failedChapters);

    if (result.status === 'fatal' && result.fatalError) {
      state.fatalMessage = `Đã dừng an toàn do lỗi nghiêm trọng: ${result.fatalError.message}. Các chương đã tải vẫn được lưu trong IndexedDB — bạn có thể bấm "Xuất từ Cache" ngay.`;
    } else if (result.status === 'paused') {
      state.statusNotice = 'Đã tạm dừng. Toàn bộ chương đã tải được lưu trong IndexedDB, bạn có thể bấm "Tiếp tục tải" bất cứ lúc nào.';
    } else if (result.status === 'completed_with_errors') {
      state.statusNotice = `Hoàn tất tải với ${result.failedCount} chương lỗi. Bạn có thể bấm "Tải lại chương lỗi" hoặc "Xuất từ Cache".`;
    } else if (result.status === 'completed') {
      const hitText = state.apiMode === 'reader' ? ` • HIT: ${result.cacheHitCount}, Làm mượt: ${result.cacheMissCount}` : '';
      state.statusNotice = `Hoàn tất! (Mới tải: ${result.completedCount}${hitText}, Bỏ qua từ cache: ${result.skippedCount}).`;
      if (state.autoExport) { await runExport(ctx); return; }
    }
    render();
  }

  function bindEvents(ctx) {
    const { state, els, novelProps, render, appendLog, refreshCacheSummary, loadTocAndCache } = ctx;
    const hideModal = () => { state.modalOpen = false; render(); };

    els.pillBtn.addEventListener('click', () => { state.modalOpen = true; render(); });
    els.ringBtn.addEventListener('click', () => { state.modalOpen = !state.modalOpen; render(); });
    els.minBtn.addEventListener('click', hideModal);
    els.closeBtn.addEventListener('click', () => { state.modalOpen = false; if (state.phase === 'completed') state.phase = 'idle'; render(); });
    els.backdrop.addEventListener('click', (e) => { if (e.target === els.backdrop) hideModal(); });

    els.apiModeGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('.wtd-seg-btn');
      if (!btn || btn.disabled) return;
      const next = btn.dataset.apiMode === 'reader' ? 'reader' : 'ebook';
      if (next === state.apiMode) return;
      state.apiMode = next;
      populateTranslators(state, els);
      render();
    });

    els.isFreeChk.addEventListener('change', () => { state.isFree = els.isFreeChk.checked; populateTranslators(state, els); persistPrefs(state); render(); });
    els.openVerifyBtn.addEventListener('click', () => {
      const url = state.pageInfo.mode === 'chapter' ? location.href : `/truyen/${encodeURIComponent(novelProps.novelSlug || state.pageInfo.slug || '')}`;
      window.open(url, '_blank', 'noopener');
    });

    els.sourceSelect.addEventListener('change', async () => { state.sourceId = Number(els.sourceSelect.value); state.failedChapters = []; await loadTocAndCache(); });
    els.translatorSelect.addEventListener('change', () => { state.translator = els.translatorSelect.value; if (state.translator === 'google') { state.useMemory = false; els.useMemoryChk.checked = false; } persistPrefs(state); render(); });
    els.langSelect.addEventListener('change', async () => { state.targetLang = els.langSelect.value; state.failedChapters = []; persistPrefs(state); await refreshCacheSummary(); });
    els.useMemoryChk.addEventListener('change', () => { state.useMemory = els.useMemoryChk.checked; persistPrefs(state); });

    els.rangeGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('.wtd-seg-btn');
      if (!btn || btn.disabled) return;
      state.rangeMode = btn.dataset.mode;
      render();
    });
    els.fromSeqInput.addEventListener('change', () => { state.fromSeq = Math.max(1, Number(els.fromSeqInput.value) || 1); });
    els.toSeqInput.addEventListener('change', () => { state.toSeq = Math.max(1, Number(els.toSeqInput.value) || 1); });
    els.batchSizeInput.addEventListener('change', () => { state.batchSize = Math.min(500, Math.max(5, Number(els.batchSizeInput.value) || 50)); els.batchSizeInput.value = String(state.batchSize); persistPrefs(state); });
    els.concurrencyInput.addEventListener('change', () => {
      const maxC = state.apiMode === 'reader' ? 3 : 10;
      const val = Math.min(maxC, Math.max(1, Number(els.concurrencyInput.value) || 1));
      if (state.apiMode === 'reader') state.readerConcurrency = val; else state.ebookConcurrency = val;
      els.concurrencyInput.value = String(val);
      persistPrefs(state);
    });
    els.minCharsInput.addEventListener('change', async () => { state.minValidChars = Math.min(1000, Math.max(10, Number(els.minCharsInput.value) || 200)); els.minCharsInput.value = String(state.minValidChars); persistPrefs(state); await refreshCacheSummary(); });
    els.formatSelect.addEventListener('change', () => { state.format = els.formatSelect.value === 'txt' ? 'txt' : 'epub'; persistPrefs(state); render(); });
    els.skipCachedChk.addEventListener('change', () => { state.skipCached = els.skipCachedChk.checked; persistPrefs(state); });
    els.embedCoverChk.addEventListener('change', () => { state.embedCover = els.embedCoverChk.checked; persistPrefs(state); });
    els.autoExportChk.addEventListener('change', () => { state.autoExport = els.autoExportChk.checked; persistPrefs(state); });

    els.clearCacheBtn.addEventListener('click', async () => {
      if (!confirm(`Xóa toàn bộ ${state.cacheSummary.totalCount} chương đã lưu trong IndexedDB của truyện này (${state.targetLang})?`)) return;
      await NS.CacheStore.clearScope(novelProps.novelId, state.sourceId, state.targetLang);
      state.failedChapters = [];
      NS.UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, []);
      state.statusNotice = 'Đã xóa cache của truyện này.';
      appendLog(state.statusNotice);
      await refreshCacheSummary();
    });

    els.startBtn.addEventListener('click', () => runStartDownload(ctx));
    els.retryFailedBtn.addEventListener('click', () => runStartDownload(ctx, 'retryFailed'));
    els.pauseBtn.addEventListener('click', () => { if (state.abortController) { appendLog('Đang tạm dừng các luồng tải...'); state.abortController.abort(); } });
    els.exportBtn.addEventListener('click', () => runExport(ctx));
  }

  function mountEbookApp(novelProps, pageInfo) {
    const { SiteApi, CacheStore, UiTemplate, UiRender, UiStorage } = NS;
    const shadow = UiTemplate.createShadowRoot();
    const els = UiTemplate.mountDom(shadow);
    const state = createInitialState(novelProps, pageInfo);

    populateSelects(state, els, novelProps);
    populateTranslators(state, els);

    const render = () => UiRender.renderAll(state, els);
    const appendLog = (msg) => {
      const d = new Date();
      const ts = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
      state.logs.push(`[${ts}] ${msg}`);
      if (state.logs.length > 60) state.logs.splice(0, state.logs.length - 60);
      els.logBox.textContent = state.logs.join('\n');
      els.logBox.scrollTop = els.logBox.scrollHeight;
    };

    const refreshCacheSummary = async () => {
      state.cacheSummary = await CacheStore.getCachedSummary(novelProps.novelId, state.sourceId, state.targetLang, state.minValidChars);
      const stored = UiStorage.loadFailedChapters(novelProps.novelId, state.sourceId, state.targetLang);
      state.failedChapters = UiStorage.mergeFailedChapters(stored, state.failedChapters, state.cacheSummary.validUrls);
      UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, state.failedChapters);
      render();
    };

    const loadTocAndCache = async () => {
      state.loadingInit = true;
      state.fatalMessage = '';
      render();
      try {
        const [me, tocData] = await Promise.all([SiteApi.fetchMe(), SiteApi.fetchToc(novelProps.novelId, state.sourceId)]);
        state.me = me;
        state.toc = tocData.chapters;
        if (state.toc.length > 0) {
          state.fromSeq = state.toc[0].seq || 1;
          state.toSeq = state.toc[state.toc.length - 1].seq || state.toc.length;
          els.fromSeqInput.value = String(state.fromSeq);
          els.toSeqInput.value = String(state.toSeq);
        }
        if (state.ebookConcurrency > (me.maxConcurrency || 1) && me.authenticated) {
          state.ebookConcurrency = me.maxConcurrency || 1;
        }
        state.cacheSummary = await CacheStore.getCachedSummary(novelProps.novelId, state.sourceId, state.targetLang, state.minValidChars);
        const stored = UiStorage.loadFailedChapters(novelProps.novelId, state.sourceId, state.targetLang);
        state.failedChapters = UiStorage.mergeFailedChapters(stored, [], state.cacheSummary.validUrls);
        UiStorage.saveFailedChapters(novelProps.novelId, state.sourceId, state.targetLang, state.failedChapters);
      } catch (err) {
        state.fatalMessage = `Lỗi khởi tạo: ${err ? err.message : err}`;
      } finally {
        state.loadingInit = false;
        render();
      }
    };

    bindEvents({ state, els, novelProps, render, appendLog, refreshCacheSummary, loadTocAndCache });
    render();
    loadTocAndCache();
  }

  async function bootstrap() {
    if (typeof document === 'undefined' || typeof location === 'undefined' || !NS.SiteApi) return;
    const info = NS.SiteApi.detectPageMode(location.pathname);
    if (info.mode === 'novel' && info.slug) {
      mountNovelShortcut(info.slug);
      return;
    }
    if (info.mode === 'ebook' || info.mode === 'chapter') {
      const props = await NS.SiteApi.loadNovelPropsForPage(info, document);
      if (props && Number.isFinite(props.novelId) && props.novelId > 0) {
        mountEbookApp(props, info);
      }
    }
  }

  NS.UI = { bootstrap, mountNovelShortcut, mountEbookApp };

  if (typeof globalThis === 'undefined' || !globalThis.__MAKEENOVEL_TEST__) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
    else bootstrap();
  }
})();
