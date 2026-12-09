(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined' ? WNEpub : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));
  const el = NS.UiViewsSetup.el;

  function renderUnlockOrBuild(state) {
    const wp = state.workProgress || {};
    let headline = wp.message;
    let badge = null;
    if (state.view === 'building' || wp.phase === 'build') {
      headline = wp.message || 'Đang tải ảnh bìa & đóng gói EPUB...';
    } else if (wp.phase === 'free-click') {
      badge = el('div', { className: 'wn-badge' },
        wp.safetyBadge || 'An toàn: chỉ mở chương miễn phí (0 Xu) — tuyệt đối không trừ xu'
      );
      if (wp.chapterKey !== undefined && wp.total > 0) {
        headline = `Đang tải chương miễn phí (0 Xu): Chương ${wp.chapterKey} (${wp.current}/${wp.total})...`;
      } else {
        headline = wp.message || 'Đang tải chương miễn phí (0 Xu)...';
      }
    } else if (wp.chapterKey !== undefined && wp.total > 0) {
      headline = `Đang mở khóa chương VIP: Chương ${wp.chapterKey} (${wp.current}/${wp.total})...`;
    }

    const sub = wp.remainingXu !== undefined && wp.remainingXu !== null
      ? `Số xu ước tính còn lại: ${wp.remainingXu} Xu`
      : (wp.subtext || 'Vui lòng giữ nguyên tab trình duyệt cho đến khi hoàn tất.');

    return el('div', null,
      badge,
      el('p', { className: 'wn-progress-text' }, headline),
      el('div', { className: 'wn-progress-wrap' },
        el('div', { className: 'wn-progress-track' },
          el('div', { className: 'wn-progress-bar', style: { width: `${wp.pct}%` } })
        )
      ),
      el('p', { className: 'wn-subtext' }, sub),
      el('div', { className: 'wn-actions' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          onClick: () => NS.UiActions.handleCancelActiveTask(state),
        }, 'Hủy')
      )
    );
  }

  function renderInsufficientCoins(state) {
    const res = state.insufficientResult || {};
    const ch = res.chapter || {};
    const titlePart = ch.title ? `: ${ch.title}` : '';
    const msg = `Không đủ xu để mở Chương ${ch.key ?? '?'}${titlePart} (cần ${res.xuCost || '?'} Xu, hiện còn ${res.balance?.totalXu ?? 0} Xu). Đã tải được ${res.downloadedCount ?? 0}/${res.totalCount ?? 0} chương.`;

    return el('div', null,
      el('div', { className: 'wn-alert wn-alert--warning' }, msg),
      el('div', { className: 'wn-actions wn-actions--stack' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--primary',
          onClick: () => NS.UiActions.handleRunVipUnlock(state, Number(res.stoppedAtIndex ?? 0)),
        }, 'Tôi đã nạp xu, tải tiếp'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          onClick: () => NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false, stoppedAtChapter: res.chapter }),
        }, 'Xuất EPUB các chương đã tải'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--outline',
          onClick: closeModal,
        }, 'Đóng (giữ tạm chương đã tải)')
      )
    );
  }

  function renderPriceMismatch(state) {
    const res = state.priceMismatchResult || {};
    const ch = res.chapter || {};
    const titlePart = ch.title ? `: ${ch.title}` : '';
    const chapterPrefix = ch.key !== undefined && ch.key !== null ? `Tại Chương ${ch.key}${titlePart}: ` : '';
    const msg = res.message
      || `${chapterPrefix}Giá thực tế cao hơn mức đã xác nhận — script đã dừng trước khi bấm mở khóa nên không trừ thêm xu.`;

    return el('div', null,
      el('div', { className: 'wn-alert wn-alert--warning' }, msg),
      el('div', { className: 'wn-actions wn-actions--stack' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--primary',
          onClick: () => NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false, stoppedAtChapter: res.chapter }),
        }, 'Xuất EPUB các chương đã tải'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--outline',
          onClick: closeModal,
        }, 'Đóng (giữ tạm chương đã tải)')
      )
    );
  }

  function renderPartialFailure(state) {
    const list = state.failedChapters || [];
    const preview = list.slice(0, 8);
    return el('div', null,
      el('div', { className: 'wn-alert wn-alert--danger' },
        el('strong', null, `Có ${list.length} chương gặp lỗi mạng hoặc chưa tải được.`),
        preview.length > 0
          ? el('ul', { className: 'wn-failed-list' },
              ...preview.map((item) => {
                const ch = item.chapter || item;
                const label = `Chương ${ch.key ?? '?'}${ch.title ? ': ' + ch.title : ''}`;
                const reason = item.error ? ` — ${item.error}` : '';
                return el('li', null, `${label}${reason}`);
              }),
              list.length > preview.length ? el('li', null, `... và ${list.length - preview.length} chương khác`) : null
            )
          : null
      ),
      el('div', { className: 'wn-actions wn-actions--stack' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--primary',
          onClick: () => NS.UiActions.handleRetryFailed(state),
        }, 'Thử lại chương lỗi'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          onClick: () => NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false }),
        }, 'Bỏ qua chương lỗi & Xuất EPUB'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--outline',
          onClick: closeModal,
        }, 'Đóng (giữ tạm)')
      )
    );
  }

  function renderComplete(state) {
    const res = state.completionResult || {};
    const filename = res.filename || res.fileName || `${state.bookMeta?.slug || 'truyen'}.epub`;
    const chapterCount = res.chapterCount ?? res.totalChapters ?? state.selectedChapters.length;

    return el('div', { className: 'wn-center-state' },
      el('div', { className: 'wn-success-icon', 'aria-hidden': 'true' }, '✓'),
      el('p', { className: 'wn-progress-text', style: { fontSize: '16px', margin: '0' } }, 'Đã xuất file EPUB thành công!'),
      el('div', { className: 'wn-alert wn-alert--success', style: { width: '100%', textAlign: 'left', margin: '4px 0' } },
        el('div', null, el('strong', null, 'Tên file: '), filename),
        el('div', null, el('strong', null, 'Số chương đã đóng gói: '), `${chapterCount} chương`),
        el('div', { style: { marginTop: '6px' } }, 'Bạn có thể mở file .epub này trong app Lazibook để nghe audio.')
      ),
      el('div', { className: 'wn-actions', style: { width: '100%' } },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--primary',
          onClick: closeModal,
        }, 'Đóng')
      )
    );
  }

  function renderError(state) {
    return el('div', null,
      el('div', { className: 'wn-alert wn-alert--danger' }, state.errorMessage || 'Đã xảy ra lỗi không xác định.'),
      el('div', { className: 'wn-actions' },
        state.canRetryToc
          ? el('button', {
              type: 'button',
              className: 'wn-btn wn-btn--primary',
              onClick: () => NS.UiActions.loadBookAndToc(state),
            }, 'Thử lại')
          : (state.bookMeta
              ? el('button', {
                  type: 'button',
                  className: 'wn-btn wn-btn--primary',
                  onClick: () => {
                    state.view = 'setup';
                    render(state);
                  },
                }, 'Quay lại')
              : null),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          onClick: closeModal,
        }, 'Đóng')
      )
    );
  }

  function renderView(state) {
    switch (state.view) {
      case 'loading-toc':
        return NS.UiViewsSetup.renderLoadingToc(state);
      case 'setup':
        return NS.UiViewsSetup.renderSetup(state);
      case 'scan':
        return NS.UiViewsSetup.renderScan(state);
      case 'vip-confirm':
        return NS.UiViewsSetup.renderVipConfirm(state);
      case 'unlock':
      case 'unlocking':
      case 'building':
        return renderUnlockOrBuild(state);
      case 'insufficient-coins':
        return renderInsufficientCoins(state);
      case 'price-mismatch':
        return renderPriceMismatch(state);
      case 'partial-failure':
        return renderPartialFailure(state);
      case 'complete':
        return renderComplete(state);
      case 'error':
      default:
        return renderError(state);
    }
  }

  function render(state) {
    if (!state || !state.mount) return;
    const busy = NS.UiCore.isBusyView(state.view);

    const dialog = el('div', {
      className: 'wn-dialog',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-labelledby': 'wn-epub-dialog-title',
    },
      el('div', { className: 'wn-header' },
        el('h2', { id: 'wn-epub-dialog-title', className: 'wn-header__title' }, 'Xuất truyện sang EPUB'),
        el('button', {
          type: 'button',
          className: 'wn-close-x',
          'aria-label': 'Đóng',
          disabled: busy,
          onClick: closeModal,
        }, '×')
      ),
      el('div', { className: 'wn-body' }, renderView(state))
    );

    const backdrop = el('div', {
      className: 'wn-backdrop',
      onClick: (ev) => {
        if (ev.target === ev.currentTarget && !busy) {
          NS.UiCore.closeModal();
        }
      },
    }, dialog);

    state.mount.replaceChildren(backdrop);
  }

  NS.UiViews = { el, render };
})();
