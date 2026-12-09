(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const RING_RADIUS = 24;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  const CSS = `:host{all:initial;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#0f172a}
*,*::before,*::after{box-sizing:border-box}
.wtd-bubble-wrap{position:fixed;right:20px;bottom:20px;z-index:2147483000;display:flex;align-items:center}
.wtd-bubble-pill{display:inline-flex;align-items:center;gap:8px;height:48px;padding:0 18px;border:0;border-radius:9999px;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:#fff;font:600 14px inherit;cursor:pointer;box-shadow:0 10px 28px rgba(37,99,235,.38);transition:transform .16s}
.wtd-bubble-pill:hover{transform:translateY(-2px);filter:brightness(1.05)}
.wtd-bubble-badge{background:rgba(255,255,255,.22);color:#fff;padding:2px 8px;border-radius:9999px;font-size:11.5px;font-weight:700}
.wtd-bubble-ring{position:relative;width:62px;height:62px;padding:0;border:0;border-radius:50%;background:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 10px 28px rgba(15,23,42,.28);transition:transform .16s}
.wtd-bubble-ring:hover{transform:scale(1.05)}
.wtd-bubble-ring svg{width:62px;height:62px;transform:rotate(-90deg)}
.wtd-ring-track{fill:none;stroke:#e2e8f0;stroke-width:5}
.wtd-ring-progress{fill:none;stroke:#2563eb;stroke-width:5;stroke-linecap:round;transition:stroke-dashoffset .25s,stroke .2s}
.wtd-bubble-ring.is-paused .wtd-ring-progress{stroke:#d97706}
.wtd-bubble-ring.is-error .wtd-ring-progress{stroke:#dc2626}
.wtd-bubble-ring.is-done .wtd-ring-progress{stroke:#16a34a}
.wtd-ring-text{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;font:800 13px/1.05 inherit;color:#0f172a;pointer-events:none}
.wtd-ring-sub{font-size:9px;font-weight:700;color:#64748b;margin-top:2px}
.wtd-backdrop{position:fixed;inset:0;z-index:2147483001;background:rgba(15,23,42,.58);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;padding:16px}
.wtd-backdrop.is-hidden,.wtd-hidden{display:none!important}
.wtd-modal{width:100%;max-width:600px;max-height:92vh;background:#fff;color:#0f172a;border-radius:16px;border:1px solid #e2e8f0;box-shadow:0 24px 64px rgba(15,23,42,.36);display:flex;flex-direction:column;overflow:hidden}
.wtd-header{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 18px;background:#f8fafc;border-bottom:1px solid #e2e8f0}
.wtd-header-title{margin:0;font-size:16px;font-weight:700;display:flex;align-items:center;gap:8px}
.wtd-header-actions{display:flex;gap:6px}
.wtd-icon-btn{width:30px;height:30px;border:0;border-radius:8px;background:transparent;color:#475569;font-size:18px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.wtd-icon-btn:hover{background:#e2e8f0;color:#0f172a}
.wtd-body{padding:16px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:13px;font-size:13.5px;line-height:1.45}
.wtd-card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px 14px}
.wtd-book-title{margin:0 0 3px;font-size:15.5px;font-weight:700}
.wtd-book-meta{margin:0;font-size:12.5px;color:#475569;display:flex;flex-wrap:wrap;gap:6px 12px}
.wtd-cache-bar{margin-top:10px;padding-top:10px;border-top:1px dashed #cbd5e1;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px;color:#1e293b}
.wtd-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
@media(max-width:520px){.wtd-grid-2{grid-template-columns:1fr}}
.wtd-field{display:flex;flex-direction:column;gap:4px}
.wtd-field label{font-size:12px;font-weight:600;color:#475569}
.wtd-input,.wtd-select{width:100%;height:36px;padding:0 10px;border:1.5px solid #cbd5e1;border-radius:8px;background:#fff;color:#0f172a;font:13.5px inherit}
.wtd-input:focus,.wtd-select:focus{outline:none;border-color:#2563eb;box-shadow:0 0 0 3px rgba(37,99,235,.14)}
.wtd-input:disabled,.wtd-select:disabled{background:#f1f5f9;color:#94a3b8;cursor:not-allowed}
.wtd-seg-2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.wtd-seg-group{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}
.wtd-seg-btn{padding:8px 10px;border:1.5px solid #cbd5e1;border-radius:8px;background:#fff;color:#334155;font-size:12.5px;font-weight:600;cursor:pointer;text-align:center}
.wtd-seg-btn:hover:not(:disabled){border-color:#93c5fd;background:#f8fafc}
.wtd-seg-btn.is-active{border-color:#2563eb;background:#eff6ff;color:#1d4ed8}
.wtd-seg-btn:disabled{opacity:.5;cursor:not-allowed}
.wtd-checks{display:flex;flex-wrap:wrap;gap:10px 18px}
.wtd-check{display:inline-flex;align-items:center;gap:6px;font-size:13px;color:#1e293b;cursor:pointer;user-select:none}
.wtd-check input[type="checkbox"]{width:15px;height:15px;accent-color:#2563eb;cursor:pointer}
.wtd-alert{padding:10px 12px;border-radius:10px;font-size:12.5px;line-height:1.45;display:flex;flex-direction:column;gap:8px}
.wtd-alert.is-warn{background:#fffbeb;border:1px solid #fde68a;color:#92400e}
.wtd-alert.is-error{background:#fef2f2;border:1px solid #fecaca;color:#991b1b}
.wtd-alert.is-ok{background:#f0fdf4;border:1px solid #bbf7d0;color:#166534}
.wtd-alert-actions{display:flex;flex-wrap:wrap;gap:8px}
.wtd-progress-wrap{display:flex;flex-direction:column;gap:8px}
.wtd-progress-track{width:100%;height:10px;background:#e2e8f0;border-radius:9999px;overflow:hidden}
.wtd-progress-fill{height:100%;width:0%;background:linear-gradient(90deg,#2563eb,#3b82f6);border-radius:9999px;transition:width .25s}
.wtd-progress-fill.is-paused{background:#d97706}
.wtd-progress-fill.is-error{background:#dc2626}
.wtd-progress-fill.is-done{background:#16a34a}
.wtd-stats-row{display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px;font-size:12.5px;color:#334155;font-weight:500}
.wtd-log-box{max-height:120px;overflow-y:auto;background:#0f172a;color:#e2e8f0;border-radius:8px;padding:8px 10px;font:11.5px/1.45 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.wtd-footer{padding:12px 18px;background:#f8fafc;border-top:1px solid #e2e8f0;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
.wtd-btn{height:36px;padding:0 14px;border-radius:8px;font:600 13px inherit;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1.5px solid transparent}
.wtd-btn:disabled{opacity:.5;cursor:not-allowed}
.wtd-btn-primary{background:#2563eb;color:#fff}.wtd-btn-primary:hover:not(:disabled){background:#1d4ed8}
.wtd-btn-warn{background:#d97706;color:#fff}.wtd-btn-warn:hover:not(:disabled){background:#b45309}
.wtd-btn-danger-outline{background:#fff;color:#dc2626;border-color:#fecaca;height:28px;padding:0 10px;font-size:12px}
.wtd-btn-danger-outline:hover:not(:disabled){background:#fef2f2;border-color:#f87171}
.wtd-btn-secondary{background:#fff;color:#1e293b;border-color:#cbd5e1}.wtd-btn-secondary:hover:not(:disabled){background:#f1f5f9}`;

  NS.UiStyles = { CSS, RING_RADIUS, RING_CIRCUMFERENCE };
})();
