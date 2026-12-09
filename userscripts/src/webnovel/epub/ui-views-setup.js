(function () {
  'use strict';

  const NS = typeof WNEpub !== 'undefined' ? WNEpub : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'className') {
          node.className = v;
        } else if (k === 'style' && typeof v === 'object') {
          Object.assign(node.style, v);
        } else if (k.startsWith('on') && typeof v === 'function') {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (k in node && k !== 'list' && k !== 'type' && typeof v === 'boolean') {
          node[k] = v;
        } else {
          node.setAttribute(k, String(v));
        }
      }
    }
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item !== undefined && item !== null && item !== false) {
            node.appendChild(typeof item === 'string' || typeof item === 'number' ? document.createTextNode(String(item)) : item);
          }
        }
      } else {
        node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
      }
    }
    return node;
  }

  function renderBalanceText(balance) {
    if (!balance.loggedIn) {
      return el('span', { style: { color: '#b91c1c', fontWeight: '700' } },
        'Chưa đăng nhập tài khoản webnovel.vn (hãy đăng nhập trên web trước khi mở chương VIP)'
      );
    }
    if (balance.hasPlan) {
      return el('span', null, `Hội viên đến ${balance.planEndDate}`);
    }
    const parts = [`${balance.xu} Xu`];
    if (balance.bonusXu > 0) {
      parts.push(`+ ${balance.bonusXu} Xu thưởng`);
    }
    return el('span', null, parts.join(' '));
  }

  function renderLoadingToc(state) {
    return el('div', { className: 'wn-center-state' },
      el('div', { className: 'wn-spinner', 'aria-hidden': 'true' }),
      el('p', { className: 'wn-progress-text' }, 'Đang tải mục lục truyện...'),
      el('p', { className: 'wn-subtext' }, 'Vui lòng chờ trong giây lát.'),
      el('div', { className: 'wn-actions' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          onClick: () => NS.UiActions.handleCancelActiveTask(state),
        }, 'Hủy')
      )
    );
  }

  function renderSetup(state) {
    const total = state.allChapters.length;
    const title = state.bookMeta?.title || 'Truyện chưa rõ tên';
    const author = state.bookMeta?.author || 'Chưa rõ tác giả';

    const cacheRow = state.cachedCount > 0
      ? el('div', { className: 'wn-cache-row' },
          el('span', null, `Đã lưu tạm: ${state.cachedCount} chương`),
          el('button', {
            type: 'button',
            className: 'wn-btn wn-btn--danger-outline',
            disabled: state.busyClearingCache,
            onClick: () => NS.UiActions.handleClearCache(state),
          }, state.busyClearingCache ? 'Đang xóa...' : 'Xóa bộ nhớ tạm')
        )
      : null;

    const fromInputEl = el('input', {
      type: 'number',
      min: '1',
      max: String(total),
      className: 'wn-input',
      id: 'wn-range-from',
      value: state.fromInput,
      onFocus: () => {
        if (state.rangeMode !== 'range') {
          state.rangeMode = 'range';
          render(state);
          const next = state.shadow.getElementById('wn-range-from');
          if (next) next.focus();
        }
      },
      onInput: (ev) => {
        state.fromInput = ev.target.value;
        state.validationError = '';
      },
    });

    const toInputEl = el('input', {
      type: 'number',
      min: '1',
      max: String(total),
      className: 'wn-input',
      id: 'wn-range-to',
      value: state.toInput,
      onFocus: () => {
        if (state.rangeMode !== 'range') {
          state.rangeMode = 'range';
          render(state);
          const next = state.shadow.getElementById('wn-range-to');
          if (next) next.focus();
        }
      },
      onInput: (ev) => {
        state.toInput = ev.target.value;
        state.validationError = '';
      },
    });

    return el('div', null,
      el('div', { className: 'wn-book-card' },
        el('h3', { className: 'wn-book-title' }, title),
        el('p', { className: 'wn-book-meta' }, `Tác giả: ${author} • Tổng cộng: ${total} chương`),
        cacheRow
      ),
      el('p', { className: 'wn-section-label' }, 'Chọn phạm vi chương muốn tải:'),
      el('div', { className: 'wn-radio-group' },
        el('label', {
          className: `wn-radio-option ${state.rangeMode === 'all' ? 'is-selected' : ''}`,
        },
          el('input', {
            type: 'radio',
            name: 'wn-range-mode',
            value: 'all',
            checked: state.rangeMode === 'all',
            onChange: () => {
              state.rangeMode = 'all';
              state.validationError = '';
              render(state);
            },
          }),
          el('div', { className: 'wn-radio-content' },
            el('span', { className: 'wn-radio-title' }, `Tất cả chương (1 – ${total})`),
            el('span', { className: 'wn-subtext' }, 'Xuất toàn bộ truyện thành 1 file EPUB.')
          )
        ),
        el('label', {
          className: `wn-radio-option ${state.rangeMode === 'range' ? 'is-selected' : ''}`,
        },
          el('input', {
            type: 'radio',
            name: 'wn-range-mode',
            value: 'range',
            checked: state.rangeMode === 'range',
            onChange: () => {
              state.rangeMode = 'range';
              state.validationError = '';
              render(state);
            },
          }),
          el('div', { className: 'wn-radio-content' },
            el('span', { className: 'wn-radio-title' }, 'Chọn khoảng chương'),
            el('div', { className: 'wn-range-inputs' },
              el('div', { className: 'wn-field' },
                el('label', { for: 'wn-range-from' }, 'Từ chương'),
                fromInputEl
              ),
              el('div', { className: 'wn-field' },
                el('label', { for: 'wn-range-to' }, 'Đến chương'),
                toInputEl
              )
            )
          )
        )
      ),
      state.validationError ? el('div', { className: 'wn-alert wn-alert--danger' }, state.validationError) : null,
      el('div', { className: 'wn-actions' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          onClick: closeModal,
        }, 'Đóng'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--primary',
          onClick: () => NS.UiActions.handleStartScan(state),
        }, 'Kiểm tra & Tải EPUB')
      )
    );
  }

  function renderScan(state) {
    const { current, total, pct, message } = state.scanProgress;
    const text = total > 0 ? `Đang kiểm tra chương ${current}/${total}...` : (message || 'Đang kiểm tra chương...');
    return el('div', null,
      el('div', { className: 'wn-badge' }, 'An toàn: chưa trừ xu ở bước này'),
      el('p', { className: 'wn-progress-text' }, text),
      el('div', { className: 'wn-progress-wrap' },
        el('div', { className: 'wn-progress-track' },
          el('div', { className: 'wn-progress-bar', style: { width: `${pct}%` } })
        )
      ),
      el('p', { className: 'wn-subtext' }, 'Hệ thống đang kiểm tra chương nào đã mở, miễn phí hoặc cần mở khóa VIP.'),
      el('div', { className: 'wn-actions' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          onClick: () => NS.UiActions.handleCancelActiveTask(state),
        }, 'Hủy')
      )
    );
  }

  function renderVipConfirm(state) {
    const summary = state.scanSummary || {};
    const openCount = NS.UiCore.getOpenCount(summary);
    const freeClickCount = NS.UiCore.getFreeClickCount(summary);
    const lockedCount = Array.isArray(summary.lockedChapters) ? summary.lockedChapters.length : 0;
    const totalRequiredXu = Number(summary.totalRequiredXu ?? 0) || 0;
    const unknownPriceCount = Number(summary.unknownPriceCount ?? 0) || 0;
    const balance = state.balance;

    const costLabel = unknownPriceCount > 0 ? `≈ ${totalRequiredXu} Xu` : `${totalRequiredXu} Xu`;
    const notEnoughXu = balance.loggedIn && !balance.hasPlan && balance.totalXu < totalRequiredXu;

    return el('div', null,
      el('div', { className: 'wn-summary-card' },
        el('div', { className: 'wn-summary-row' },
          el('span', { className: 'wn-summary-key' }, 'Chương đọc trực tiếp / đã lưu tạm'),
          el('span', { className: 'wn-summary-val' }, `${openCount} chương`)
        ),
        freeClickCount > 0
          ? el('div', { className: 'wn-summary-row' },
              el('span', { className: 'wn-summary-key' }, 'Chương bấm mở miễn phí (0 Xu)'),
              el('span', { className: 'wn-summary-val' }, `${freeClickCount} chương (không tốn xu)`)
            )
          : null,
        el('div', { className: 'wn-summary-row' },
          el('span', { className: 'wn-summary-key' }, 'Chương VIP cần trả xu'),
          el('span', { className: 'wn-summary-val' }, `${lockedCount} chương`)
        ),
        el('div', { className: 'wn-summary-row' },
          el('span', { className: 'wn-summary-key' }, 'Tổng xu dự kiến'),
          el('span', { className: 'wn-summary-val is-cost' }, costLabel)
        ),
        el('div', { className: 'wn-summary-row' },
          el('span', { className: 'wn-summary-key' }, 'Số dư hiện tại'),
          el('span', { className: 'wn-summary-val' }, renderBalanceText(balance))
        )
      ),
      !balance.loggedIn
        ? el('div', { className: 'wn-alert wn-alert--danger' },
            'Chưa đăng nhập tài khoản webnovel.vn (hãy đăng nhập trên web trước khi mở chương VIP)'
          )
        : null,
      notEnoughXu
        ? el('div', { className: 'wn-alert wn-alert--warning' },
            'Số xu hiện tại có thể không đủ mở hết khoảng đã chọn. Script sẽ tự dừng ở chương thiếu xu và hỏi bạn.'
          )
        : null,
      el('div', { className: 'wn-actions wn-actions--stack' },
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--primary',
          disabled: !balance.loggedIn,
          onClick: () => NS.UiActions.handleRunVipUnlock(state, 0),
        }, 'Đồng ý mở khóa VIP & Tải EPUB'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--secondary',
          disabled: openCount + freeClickCount === 0,
          onClick: () => {
            if (freeClickCount > 0) {
              NS.UiActions.handleRunFreeClick(state, true);
            } else {
              NS.UiActions.runBuildStep(state, { includeMissingPlaceholders: false });
            }
          },
        }, 'Chỉ xuất chương miễn phí / đã mở (không trừ xu)'),
        el('button', {
          type: 'button',
          className: 'wn-btn wn-btn--outline',
          onClick: () => {
            state.view = 'setup';
            render(state);
          },
        }, 'Quay lại')
      )
    );
  }


  NS.UiViewsSetup = { el, renderBalanceText, renderLoadingToc, renderSetup, renderScan, renderVipConfirm };
})();
