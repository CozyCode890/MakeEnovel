(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const HOST_ID = 'wtd-ebook-exporter-host';

  function createShadowRoot() {
    let host = document.getElementById(HOST_ID);
    if (host) host.remove();
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = NS.UiStyles.CSS;
    shadow.appendChild(style);
    return shadow;
  }

  function buildBubbleHtml() {
    const { RING_RADIUS, RING_CIRCUMFERENCE } = NS.UiStyles;
    return `
      <button type="button" class="wtd-bubble-pill" id="wtd-pill-btn" title="Mở công cụ tải Ebook (Batch + Cache)">
        <span>📘</span><span>Tải Ebook</span>
        <span class="wtd-bubble-badge wtd-hidden" id="wtd-pill-badge"></span>
      </button>
      <button type="button" class="wtd-bubble-ring wtd-hidden" id="wtd-ring-btn" title="Bấm để mở bảng chi tiết">
        <svg viewBox="0 0 60 60" aria-hidden="true">
          <circle class="wtd-ring-track" cx="30" cy="30" r="${RING_RADIUS}"></circle>
          <circle class="wtd-ring-progress" id="wtd-ring-circle" cx="30" cy="30" r="${RING_RADIUS}"
            stroke-dasharray="${RING_CIRCUMFERENCE.toFixed(2)}"
            stroke-dashoffset="${RING_CIRCUMFERENCE.toFixed(2)}"></circle>
        </svg>
        <span class="wtd-ring-text">
          <span id="wtd-ring-pct">0%</span>
          <span class="wtd-ring-sub" id="wtd-ring-sub">Tải</span>
        </span>
      </button>`;
  }

  function buildModalHtml() {
    return `
      <div class="wtd-modal" role="dialog" aria-modal="true" aria-label="Tải Ebook WebTruyenDich">
        <div class="wtd-header">
          <h2 class="wtd-header-title"><span>📘</span><span>Tải Ebook (Batch + Cache)</span></h2>
          <div class="wtd-header-actions">
            <button type="button" class="wtd-icon-btn" id="wtd-min-btn" title="Thu nhỏ về bong bóng">−</button>
            <button type="button" class="wtd-icon-btn" id="wtd-close-btn" title="Đóng">×</button>
          </div>
        </div>
        <div class="wtd-body">
          <div class="wtd-card">
            <div class="wtd-book-title" id="wtd-book-title"></div>
            <div class="wtd-book-meta">
              <span id="wtd-book-author"></span>
              <span id="wtd-auth-status">Đang kiểm tra tài khoản...</span>
              <span id="wtd-pass-status"></span>
            </div>
            <div class="wtd-cache-bar">
              <span id="wtd-cache-text">Đang tải mục lục &amp; cache...</span>
              <button type="button" class="wtd-btn wtd-btn-danger-outline" id="wtd-clear-cache-btn">Xóa cache</button>
            </div>
          </div>
          <div class="wtd-field">
            <label>Chế độ tải</label>
            <div class="wtd-seg-2" id="wtd-api-mode-group">
              <button type="button" class="wtd-seg-btn" data-api-mode="reader">Reader Cache (ưu tiên cache server)</button>
              <button type="button" class="wtd-seg-btn" data-api-mode="ebook">Ebook API (đa luồng API key)</button>
            </div>
          </div>
          <div class="wtd-alert is-warn wtd-hidden" id="wtd-auth-warn">
            Bạn chưa đăng nhập trên webtruyendich.com hoặc chưa có Gemini API key. Ở chế độ Ebook API (hoặc Reader tắt Miễn phí), hãy đăng nhập trước khi tải.
          </div>
          <div class="wtd-alert is-warn wtd-hidden" id="wtd-captcha-box">
            <div id="wtd-captcha-msg">Phiên xác minh người thật đã hết hạn (403 CAPTCHA). Các chương đã tải vẫn được giữ an toàn trong IndexedDB.</div>
            <div class="wtd-alert-actions">
              <button type="button" class="wtd-btn wtd-btn-warn" id="wtd-open-verify-btn">Mở 1 chương ở tab mới để xác minh</button>
            </div>
          </div>
          <div class="wtd-alert is-warn wtd-hidden" id="wtd-wait-box"></div>
          <div class="wtd-alert is-error wtd-hidden" id="wtd-fatal-box"></div>
          <div class="wtd-alert is-ok wtd-hidden" id="wtd-notice-box"></div>
          <div class="wtd-grid-2">
            <div class="wtd-field"><label for="wtd-source">Nguồn truyện</label><select class="wtd-select" id="wtd-source"></select></div>
            <div class="wtd-field"><label for="wtd-translator">Bộ dịch</label><select class="wtd-select" id="wtd-translator"></select></div>
          </div>
          <div class="wtd-grid-2">
            <div class="wtd-field"><label for="wtd-lang">Ngôn ngữ đích</label><select class="wtd-select" id="wtd-lang"></select></div>
            <div class="wtd-field" style="justify-content:flex-end;gap:6px;padding-bottom:4px">
              <label class="wtd-check" id="wtd-free-wrap"><input type="checkbox" id="wtd-is-free"/><span>Chế độ miễn phí (is_free)</span></label>
              <label class="wtd-check"><input type="checkbox" id="wtd-use-memory"/><span>Dùng AI Memory (giữ tên riêng)</span></label>
            </div>
          </div>
          <div class="wtd-field">
            <label>Phạm vi chương</label>
            <div class="wtd-seg-group" id="wtd-range-group">
              <button type="button" class="wtd-seg-btn is-active" data-mode="all">Tất cả chương</button>
              <button type="button" class="wtd-seg-btn" data-mode="resume" id="wtd-resume-tab">Tiếp tục từ cuối</button>
              <button type="button" class="wtd-seg-btn" data-mode="range">Chọn khoảng</button>
            </div>
          </div>
          <div class="wtd-grid-2 wtd-hidden" id="wtd-range-inputs">
            <div class="wtd-field"><label for="wtd-from-seq">Từ chương (seq)</label><input type="number" class="wtd-input" id="wtd-from-seq" min="1" value="1"/></div>
            <div class="wtd-field"><label for="wtd-to-seq">Đến chương (seq)</label><input type="number" class="wtd-input" id="wtd-to-seq" min="1" value="1"/></div>
          </div>
          <div class="wtd-grid-2">
            <div class="wtd-field"><label for="wtd-batch-size">Chương / đợt RAM</label><input type="number" class="wtd-input" id="wtd-batch-size" min="5" max="500" value="50"/></div>
            <div class="wtd-field"><label for="wtd-concurrency" id="wtd-concurrency-label">Luồng song song</label><input type="number" class="wtd-input" id="wtd-concurrency" min="1" max="10" value="1"/></div>
          </div>
          <div class="wtd-grid-2">
            <div class="wtd-field"><label for="wtd-min-chars">Ký tự tối thiểu (hạ xuống ~50 cho chương ngắn)</label><input type="number" class="wtd-input" id="wtd-min-chars" min="10" max="1000" value="200"/></div>
            <div class="wtd-field"><label for="wtd-format">Định dạng xuất</label><select class="wtd-select" id="wtd-format"><option value="epub">EPUB (.epub)</option><option value="txt">TXT (.txt)</option></select></div>
          </div>
          <div class="wtd-checks">
            <label class="wtd-check"><input type="checkbox" id="wtd-skip-cached"/><span>Bỏ qua chương đã lưu hợp lệ</span></label>
            <label class="wtd-check"><input type="checkbox" id="wtd-embed-cover"/><span>Nhúng ảnh bìa (JPEG)</span></label>
            <label class="wtd-check"><input type="checkbox" id="wtd-auto-export"/><span>Tự xuất file khi tải xong</span></label>
          </div>
          <div class="wtd-progress-wrap wtd-hidden" id="wtd-progress-section">
            <div class="wtd-progress-track"><div class="wtd-progress-fill" id="wtd-progress-fill"></div></div>
            <div class="wtd-stats-row"><span id="wtd-stats-left">Đợt 0/0</span><span id="wtd-stats-right">0%</span></div>
            <div class="wtd-log-box" id="wtd-log-box"></div>
          </div>
        </div>
        <div class="wtd-footer">
          <button type="button" class="wtd-btn wtd-btn-secondary" id="wtd-export-btn">Xuất từ Cache</button>
          <button type="button" class="wtd-btn wtd-btn-secondary wtd-hidden" id="wtd-retry-failed-btn">Tải lại chương lỗi (0)</button>
          <button type="button" class="wtd-btn wtd-btn-warn wtd-hidden" id="wtd-pause-btn">Tạm dừng</button>
          <button type="button" class="wtd-btn wtd-btn-primary" id="wtd-start-btn">Bắt đầu tải</button>
        </div>
      </div>`;
  }

  const EL_MAP = {
    pillBtn: 'pill-btn', pillBadge: 'pill-badge', ringBtn: 'ring-btn', ringCircle: 'ring-circle',
    ringPct: 'ring-pct', ringSub: 'ring-sub', minBtn: 'min-btn', closeBtn: 'close-btn',
    bookTitleEl: 'book-title', bookAuthorEl: 'book-author', authStatusEl: 'auth-status',
    passStatusEl: 'pass-status', cacheTextEl: 'cache-text', clearCacheBtn: 'clear-cache-btn',
    apiModeGroup: 'api-mode-group', authWarnEl: 'auth-warn', captchaBoxEl: 'captcha-box',
    captchaMsgEl: 'captcha-msg', openVerifyBtn: 'open-verify-btn', waitBoxEl: 'wait-box',
    fatalBoxEl: 'fatal-box', noticeBoxEl: 'notice-box', sourceSelect: 'source',
    translatorSelect: 'translator', langSelect: 'lang', freeWrap: 'free-wrap',
    isFreeChk: 'is-free', useMemoryChk: 'use-memory', rangeGroup: 'range-group',
    resumeTabBtn: 'resume-tab', rangeInputsEl: 'range-inputs', fromSeqInput: 'from-seq',
    toSeqInput: 'to-seq', batchSizeInput: 'batch-size', concurrencyLabel: 'concurrency-label',
    concurrencyInput: 'concurrency', minCharsInput: 'min-chars', formatSelect: 'format',
    skipCachedChk: 'skip-cached', embedCoverChk: 'embed-cover', autoExportChk: 'auto-export',
    progressSection: 'progress-section', progressFill: 'progress-fill', statsLeft: 'stats-left',
    statsRight: 'stats-right', logBox: 'log-box', exportBtn: 'export-btn',
    retryFailedBtn: 'retry-failed-btn', pauseBtn: 'pause-btn', startBtn: 'start-btn'
  };

  function mountDom(shadow) {
    const bubbleWrap = document.createElement('div');
    bubbleWrap.className = 'wtd-bubble-wrap';
    bubbleWrap.innerHTML = buildBubbleHtml();

    const backdrop = document.createElement('div');
    backdrop.className = 'wtd-backdrop is-hidden';
    backdrop.innerHTML = buildModalHtml();

    shadow.appendChild(bubbleWrap);
    shadow.appendChild(backdrop);

    const els = { backdrop };
    const keys = Object.keys(EL_MAP);
    for (let i = 0; i < keys.length; i++) {
      els[keys[i]] = shadow.querySelector(`#wtd-${EL_MAP[keys[i]]}`);
    }
    return els;
  }

  NS.UiTemplate = { createShadowRoot, mountDom };
})();
