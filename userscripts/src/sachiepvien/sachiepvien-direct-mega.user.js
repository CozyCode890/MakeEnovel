// ==UserScript==
// @name         Sachiepvien - Lấy link Mega trực tiếp
// @namespace    https://sachiepvien.net/
// @version      1.0.0
// @description  Bỏ qua redirect.html/shortlink trên sachiepvien.net, sửa nút tải và lấy thẳng link Mega kèm key (#)
// @match        https://sachiepvien.net/*
// @match        http://sachiepvien.net/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setClipboard
// @connect      link.sachiepvien.net
// @connect      mega.nz
// @run-at       document-start
// ==/UserScript==

(function () {
  'use strict';

  function decodeBase64Url(input) {
    if (!input) return null;
    try {
      let b64 = input.trim().replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4 !== 0) b64 += '=';
      const decoded = atob(b64).trim();
      return /^https?:\/\//i.test(decoded) ? decoded : null;
    } catch {
      return null;
    }
  }

  function extractDecodedFromRedirectHref(href) {
    try {
      const u = new URL(href, location.origin);
      if (!/\/redirect\.html$/i.test(u.pathname)) return null;
      return decodeBase64Url(u.searchParams.get('url'));
    } catch {
      return null;
    }
  }

  // 1. Nếu đang ở trang redirect.html -> nhảy thẳng ngay lập tức
  if (/\/redirect\.html$/i.test(location.pathname)) {
    const target = decodeBase64Url(new URLSearchParams(location.search).get('url'));
    if (target) {
      window.location.replace(target);
      return;
    }
  }

  // 2. Lấy Pretty Link (ưu tiên từ nút tải đã decode, fallback post_id)
  function findPrettyLink() {
    const anchors = document.querySelectorAll('a[href*="redirect.html"], a[href*="link.sachiepvien.net/"]');
    for (const a of anchors) {
      const decoded = extractDecodedFromRedirectHref(a.href);
      if (decoded && /link\.sachiepvien\.net\/\d+/i.test(decoded)) return decoded;
      if (/^https?:\/\/link\.sachiepvien\.net\/\d+/i.test(a.href)) return a.href;
    }

    const bodyMatch = document.body?.className?.match(/\bpostid-(\d+)\b/);
    if (bodyMatch) return `https://link.sachiepvien.net/${bodyMatch[1]}`;

    const postId = window.postviewvar?.post_id;
    if (postId && /^\d+$/.test(String(postId))) {
      return `https://link.sachiepvien.net/${postId}`;
    }

    return null;
  }

  // 3. Sửa tất cả nút tải redirect.html trên trang thành link Pretty Link trực tiếp
  function rewriteDownloadLinks() {
    const links = document.querySelectorAll('a[href*="redirect.html"]');
    links.forEach((a) => {
      const decoded = extractDecodedFromRedirectHref(a.href);
      if (!decoded) return;
      a.href = decoded;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.title = `Link trực tiếp: ${decoded}`;
    });
  }

  // 4. Gọi HEAD (không auto-follow) để đọc header Location -> lấy đúng link Mega kèm #key
  function resolveMegaUrl(prettyUrl) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'HEAD',
        url: prettyUrl,
        redirect: 'manual',
        onload(res) {
          const locMatch = res.responseHeaders?.match(/^location:\s*(.+)$/im);
          if (locMatch) {
            const loc = locMatch[1].trim();
            return resolve({ url: loc, hasHash: loc.includes('#') });
          }

          // Fallback nếu trình quản lý userscript tự follow redirect
          if (res.finalUrl && /mega\.nz/i.test(res.finalUrl)) {
            return resolve({
              url: res.finalUrl,
              hasHash: res.finalUrl.includes('#'),
            });
          }

          reject(new Error(`Không thấy header Location (HTTP ${res.status})`));
        },
        onerror() {
          reject(new Error('Lỗi mạng khi truy vấn link.sachiepvien.net'));
        },
      });
    });
  }

  function copyText(text) {
    if (typeof GM_setClipboard === 'function') {
      GM_setClipboard(text, 'text');
      return Promise.resolve();
    }
    return navigator.clipboard.writeText(text);
  }

  // 5. Tạo khung nổi gọn ở góc dưới phải
  function mountPanel(prettyUrl) {
    if (document.getElementById('shv-mega-panel')) return;

    const panel = document.createElement('div');
    panel.id = 'shv-mega-panel';
    panel.style.cssText = [
      'position:fixed',
      'right:16px',
      'bottom:16px',
      'z-index:999999',
      'background:#1e1e2e',
      'color:#cdd6f4',
      'border:1px solid #45475a',
      'border-radius:10px',
      'padding:10px 12px',
      'font:13px/1.4 system-ui,-apple-system,sans-serif',
      'box-shadow:0 6px 20px rgba(0,0,0,.35)',
      'max-width:340px',
    ].join(';');

    panel.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
        <strong style="font-size:13px;color:#89b4fa;">Direct Mega</strong>
        <button id="shv-close" title="Đóng" style="background:none;border:none;color:#a6adc8;cursor:pointer;font-size:15px;line-height:1;">×</button>
      </div>
      <div style="display:flex;gap:6px;">
        <a id="shv-open" href="${prettyUrl}" target="_blank" rel="noopener noreferrer"
           style="flex:1;text-align:center;text-decoration:none;background:#a6e3a1;color:#11111b;font-weight:600;padding:6px 10px;border-radius:6px;">
          Mở Mega
        </a>
        <button id="shv-fetch"
           style="flex:1;background:#89b4fa;color:#11111b;font-weight:600;border:none;padding:6px 10px;border-radius:6px;cursor:pointer;">
          Lấy & Copy link
        </button>
      </div>
      <div id="shv-out" style="margin-top:8px;display:none;word-break:break-all;font-size:12px;"></div>
    `;

    document.body.appendChild(panel);

    panel.querySelector('#shv-close').addEventListener('click', () => panel.remove());

    const fetchBtn = panel.querySelector('#shv-fetch');
    const openLink = panel.querySelector('#shv-open');
    const out = panel.querySelector('#shv-out');

    fetchBtn.addEventListener('click', async () => {
      fetchBtn.disabled = true;
      fetchBtn.textContent = 'Đang lấy...';
      out.style.display = 'block';
      out.style.color = '#a6adc8';
      out.textContent = 'Đang đọc 307 Location...';

      try {
        const { url, hasHash } = await resolveMegaUrl(prettyUrl);
        openLink.href = url;
        await copyText(url);

        out.style.color = hasHash ? '#a6e3a1' : '#f9e2af';
        out.innerHTML = `
          <div>${hasHash ? 'Đã copy link Mega:' : 'Cảnh báo: thiếu #key (hãy bấm "Mở Mega" để trình duyệt giữ key):'}</div>
          <a href="${url}" target="_blank" rel="noopener noreferrer" style="color:#89dceb;">${url}</a>
        `;
        fetchBtn.textContent = 'Đã copy!';
      } catch (err) {
        out.style.color = '#f38ba8';
        out.textContent = `Lỗi: ${err.message}. Bạn vẫn có thể bấm "Mở Mega".`;
        fetchBtn.textContent = 'Thử lại';
      } finally {
        fetchBtn.disabled = false;
      }
    });
  }

  function init() {
    rewriteDownloadLinks();
    const prettyUrl = findPrettyLink();
    if (prettyUrl) mountPanel(prettyUrl);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
