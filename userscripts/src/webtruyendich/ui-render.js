(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  function getRetryTargetChapters(state) {
    if (state.failedChapters.length > 0) {
      return { list: state.failedChapters.slice(), isFromGaps: false };
    }
    if (state.cacheSummary.validCount > 0 && state.cacheSummary.maxSeq > 0 && state.toc.length > 0) {
      const gaps = state.toc.filter((ch) => (
        Number(ch.seq) <= state.cacheSummary.maxSeq
        && !state.cacheSummary.validUrls.has(ch.slug)
      ));
      if (gaps.length > 0) return { list: gaps, isFromGaps: true };
    }
    return { list: [], isFromGaps: false };
  }

  function renderBubble(state, els) {
    const { RING_CIRCUMFERENCE } = NS.UiStyles;
    const showRing = state.phase !== 'idle';
    els.pillBtn.classList.toggle('wtd-hidden', showRing);
    els.ringBtn.classList.toggle('wtd-hidden', !showRing);

    if (state.cacheSummary.validCount > 0 && state.toc.length > 0) {
      els.pillBadge.textContent = `${state.cacheSummary.validCount}/${state.toc.length}`;
      els.pillBadge.classList.remove('wtd-hidden');
    } else {
      els.pillBadge.classList.add('wtd-hidden');
    }

    if (!showRing) return;
    const pct = Math.max(0, Math.min(100, Number(state.progress.percent) || 0));
    els.ringCircle.setAttribute('stroke-dashoffset', (RING_CIRCUMFERENCE * (1 - pct / 100)).toFixed(2));
    els.ringPct.textContent = `${pct}%`;

    els.ringBtn.classList.remove('is-paused', 'is-error', 'is-done');
    if (state.phase === 'captcha_required') {
      els.ringBtn.classList.add('is-error');
      els.ringSub.textContent = 'Xác minh';
    } else if (state.phase === 'paused') {
      els.ringBtn.classList.add('is-paused');
      els.ringSub.textContent = 'Dừng';
    } else if (state.phase === 'fatal' || state.phase === 'completed_with_errors') {
      els.ringBtn.classList.add('is-error');
      els.ringSub.textContent = 'Lỗi';
    } else if (state.phase === 'completed') {
      els.ringBtn.classList.add('is-done');
      els.ringSub.textContent = 'Xong';
    } else if (state.phase === 'exporting') {
      els.ringSub.textContent = 'Đóng gói';
    } else if (state.waitSeconds > 0) {
      els.ringBtn.classList.add('is-paused');
      els.ringSub.textContent = `Chờ ${state.waitSeconds}s`;
    } else {
      els.ringSub.textContent = `${state.progress.completedCount + state.progress.skippedCount}/${state.progress.totalSelected}`;
    }
    els.ringBtn.title = `Tiến độ: ${pct}% (${state.progress.completedCount + state.progress.skippedCount}/${state.progress.totalSelected}) — Bấm để mở`;
  }

  function renderStatusAndAlerts(state, els) {
    const isReader = state.apiMode === 'reader';
    if (state.loadingInit) {
      els.authStatusEl.textContent = 'Đang kiểm tra tài khoản...';
      els.cacheTextEl.textContent = 'Đang tải mục lục & kiểm tra cache...';
    } else {
      els.authStatusEl.textContent = state.me.authenticated
        ? `Tài khoản: ${state.me.username} (${state.me.geminiKeys} Gemini key)`
        : 'Chưa đăng nhập';
      const maxSeq = state.cacheSummary.maxSeq;
      els.cacheTextEl.textContent = `Cache IndexedDB: ${state.cacheSummary.validCount}/${state.toc.length} chương${maxSeq > 0 ? ` • Chương cuối: #${maxSeq}` : ''}`;
    }

    els.passStatusEl.textContent = isReader
      ? (NS.SiteApi.hasHumanPass() ? '• Xác minh: Còn hạn' : '• Xác minh: Chưa có cf_pass_exp')
      : '';

    const needsAuth = !state.loadingInit && !state.me.authenticated && !(isReader && state.isFree);
    els.authWarnEl.classList.toggle('wtd-hidden', !needsAuth);

    const showCaptcha = state.phase === 'captcha_required';
    els.captchaBoxEl.classList.toggle('wtd-hidden', !showCaptcha);
    if (showCaptcha && state.captchaChapter) {
      els.captchaMsgEl.textContent = `Phiên xác minh người thật đã hết hạn (403 CAPTCHA) tại chương #${state.captchaChapter.seq}. Hãy mở 1 chương ở tab mới để xác minh thủ công rồi quay lại bấm "Tiếp tục tải".`;
    }

    const showWait = state.waitSeconds > 0 && state.phase === 'running';
    els.waitBoxEl.classList.toggle('wtd-hidden', !showWait);
    if (showWait) {
      els.waitBoxEl.textContent = `Đang thích nghi khoảng chờ (${state.waitReason || 'server'}) — tiếp tục sau ${state.waitSeconds}s...`;
    }

    els.fatalBoxEl.classList.toggle('wtd-hidden', !state.fatalMessage);
    if (state.fatalMessage) els.fatalBoxEl.textContent = state.fatalMessage;
    els.noticeBoxEl.classList.toggle('wtd-hidden', !state.statusNotice);
    if (state.statusNotice) els.noticeBoxEl.textContent = state.statusNotice;
  }

  function renderFormControls(state, els) {
    const isRunning = state.phase === 'running' || state.phase === 'exporting';
    const isReader = state.apiMode === 'reader';

    els.apiModeGroup.querySelectorAll('.wtd-seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.apiMode === state.apiMode);
      btn.disabled = isRunning;
    });

    els.freeWrap.classList.toggle('wtd-hidden', !isReader);
    els.isFreeChk.disabled = isRunning;

    const isGoogle = state.translator === 'google';
    els.useMemoryChk.disabled = isRunning || isGoogle;
    if (isGoogle) els.useMemoryChk.checked = false;

    els.concurrencyLabel.textContent = isReader ? 'Luồng song song (1–3)' : 'Luồng song song (1–10)';
    els.concurrencyInput.max = isReader ? '3' : '10';
    els.concurrencyInput.value = String(isReader ? state.readerConcurrency : state.ebookConcurrency);

    els.rangeGroup.querySelectorAll('.wtd-seg-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === state.rangeMode);
      btn.disabled = isRunning;
    });
    els.resumeTabBtn.textContent = state.cacheSummary.maxSeq > 0
      ? `Tiếp tục (#${state.cacheSummary.maxSeq + 1}→)`
      : 'Tiếp tục từ cuối';
    els.rangeInputsEl.classList.toggle('wtd-hidden', state.rangeMode !== 'range');

    const controls = [
      els.sourceSelect, els.translatorSelect, els.langSelect, els.fromSeqInput,
      els.toSeqInput, els.batchSizeInput, els.concurrencyInput, els.minCharsInput,
      els.formatSelect, els.skipCachedChk, els.autoExportChk
    ];
    for (let i = 0; i < controls.length; i++) controls[i].disabled = isRunning;
    els.embedCoverChk.disabled = isRunning || state.format === 'txt';
    els.clearCacheBtn.disabled = isRunning || state.cacheSummary.totalCount === 0;
  }

  function renderProgressAndFooter(state, els) {
    const isRunning = state.phase === 'running' || state.phase === 'exporting';
    const showProgress = state.phase !== 'idle' || state.logs.length > 0;
    els.progressSection.classList.toggle('wtd-hidden', !showProgress);
    els.progressFill.style.width = `${state.progress.percent}%`;
    els.progressFill.classList.remove('is-paused', 'is-error', 'is-done');
    if (state.phase === 'paused' || state.phase === 'captcha_required') els.progressFill.classList.add('is-paused');
    else if (state.phase === 'fatal' || state.phase === 'completed_with_errors') els.progressFill.classList.add('is-error');
    else if (state.phase === 'completed') els.progressFill.classList.add('is-done');

    const hitSuffix = state.apiMode === 'reader'
      ? ` (HIT: ${state.progress.cacheHitCount}, Làm mượt: ${state.progress.cacheMissCount})`
      : '';
    els.statsLeft.textContent = `Đợt ${state.progress.currentBatch}/${state.progress.totalBatches} • Xong: ${state.progress.completedCount}${hitSuffix} • Bỏ qua: ${state.progress.skippedCount} • Lỗi: ${state.progress.failedCount}`;
    els.statsRight.textContent = `${state.progress.percent}%`;

    els.startBtn.classList.toggle('wtd-hidden', isRunning);
    els.startBtn.disabled = state.loadingInit || state.toc.length === 0;
    els.startBtn.textContent = (state.phase === 'paused' || state.phase === 'captcha_required') ? 'Tiếp tục tải' : 'Bắt đầu tải';

    els.pauseBtn.classList.toggle('wtd-hidden', !isRunning);
    els.pauseBtn.disabled = state.phase === 'exporting';

    const retryInfo = getRetryTargetChapters(state);
    els.retryFailedBtn.classList.toggle('wtd-hidden', isRunning || retryInfo.list.length === 0);
    els.retryFailedBtn.disabled = state.loadingInit;
    els.retryFailedBtn.textContent = retryInfo.isFromGaps
      ? `Tải lại chương thiếu/lỗi (${retryInfo.list.length})`
      : `Tải lại chương lỗi (${retryInfo.list.length})`;

    els.exportBtn.disabled = isRunning || state.loadingInit || state.cacheSummary.validCount === 0;
  }

  function renderAll(state, els) {
    els.backdrop.classList.toggle('is-hidden', !state.modalOpen);
    renderBubble(state, els);
    renderStatusAndAlerts(state, els);
    renderFormControls(state, els);
    renderProgressAndFooter(state, els);
  }

  NS.UiRender = { getRetryTargetChapters, renderAll };
})();
