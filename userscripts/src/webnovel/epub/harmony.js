(function () {
  'use strict';
  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  const UNLOCK_LOCK_ATTR = 'data-wn-unlock-lock';
  const UNLOCK_IFRAME_ATTR = 'data-wn-unlock-iframe';
  const UNLOCK_OWNER_ATTR = 'data-wn-unlock-owner';
  const BG_BUSY_ATTR = 'data-wn-bg-busy';
  const BG_BUSY_KEY = 'wn.harmony.bg_busy';
  const LOCK_TTL_MS = 15000;
  const BUSY_TTL_MS = 30000;
  const BUSY_HEARTBEAT_MS = 10000;

  const INSTANCE_ID = Math.random().toString(36).slice(2, 10);
  let leaseCounter = 0;
  const activeLeases = new Map();
  let heartbeatTimer = null;
  let unloadHooksInstalled = false;

  /**
   * Mark a hidden unlock iframe so peer scripts can identify and ignore it.
   * @param {Element} iframe
   * @param {string} [owner='epub']
   */
  function markUnlockIframe(iframe, owner = 'epub') {
    if (!iframe || typeof iframe.setAttribute !== 'function') return;
    const resolvedOwner = String(owner || 'epub');
    try {
      iframe.setAttribute(UNLOCK_IFRAME_ATTR, '1');
      iframe.setAttribute(UNLOCK_OWNER_ATTR, resolvedOwner);
    } catch (_) {}
  }

  /**
   * Return true if the unlock button currently holds a non-expired lock owned by another script.
   * @param {Element} btn
   * @param {string} [owner='epub']
   * @returns {boolean}
   */
  function isUnlockLockedByOther(btn, owner = 'epub') {
    if (!btn || typeof btn.getAttribute !== 'function') return false;
    const resolvedOwner = String(owner || 'epub');
    try {
      const raw = btn.getAttribute(UNLOCK_LOCK_ATTR);
      if (typeof raw !== 'string' || !raw) return false;
      const sep = raw.lastIndexOf(':');
      if (sep <= 0) return false;
      const lockOwner = raw.slice(0, sep);
      const lockTs = Number(raw.slice(sep + 1));
      if (!lockOwner || !Number.isFinite(lockTs) || lockTs <= 0) return false;
      if (lockOwner === resolvedOwner) return false;
      return (Date.now() - lockTs) < LOCK_TTL_MS;
    } catch (_) {
      return false;
    }
  }

  /**
   * Attempt to claim the cross-script unlock lock on a #click-to-show button.
   * @param {Element} btn
   * @param {string} [owner='epub']
   * @returns {boolean}
   */
  function claimUnlockLock(btn, owner = 'epub') {
    if (!btn || typeof btn.setAttribute !== 'function' || typeof btn.getAttribute !== 'function') {
      return false;
    }
    const resolvedOwner = String(owner || 'epub');
    try {
      if (isUnlockLockedByOther(btn, resolvedOwner)) {
        return false;
      }
      btn.setAttribute(UNLOCK_LOCK_ATTR, resolvedOwner + ':' + Date.now());
      const current = btn.getAttribute(UNLOCK_LOCK_ATTR);
      return typeof current === 'string' && current.startsWith(resolvedOwner + ':');
    } catch (_) {
      return false;
    }
  }

  /**
   * Release the unlock lock on a button only if owned by the specified owner.
   * @param {Element} btn
   * @param {string} [owner='epub']
   * @returns {boolean}
   */
  function releaseUnlockLock(btn, owner = 'epub') {
    if (!btn || typeof btn.getAttribute !== 'function' || typeof btn.removeAttribute !== 'function') {
      return false;
    }
    const resolvedOwner = String(owner || 'epub');
    try {
      const current = btn.getAttribute(UNLOCK_LOCK_ATTR);
      if (typeof current === 'string' && current.startsWith(resolvedOwner + ':')) {
        btn.removeAttribute(UNLOCK_LOCK_ATTR);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage) {
        return localStorage;
      }
    } catch (_) {}
    return null;
  }

  function getRootEl() {
    try {
      return (typeof document !== 'undefined' && document) ? document.documentElement : null;
    } catch (_) {
      return null;
    }
  }

  function readPrunedLeases(now) {
    const storage = getStorage();
    const pruned = Object.create(null);
    if (!storage) return pruned;
    try {
      const raw = storage.getItem(BG_BUSY_KEY);
      if (!raw) return pruned;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.leases || typeof parsed.leases !== 'object') {
        return pruned;
      }
      const entries = Object.entries(parsed.leases);
      for (let i = 0; i < entries.length; i++) {
        const id = entries[i][0];
        const entry = entries[i][1];
        if (
          entry &&
          typeof entry === 'object' &&
          Number.isFinite(Number(entry.expiresAt)) &&
          Number(entry.expiresAt) > now
        ) {
          pruned[id] = {
            owner: String(entry.owner || ''),
            task: String(entry.task || ''),
            expiresAt: Number(entry.expiresAt)
          };
        }
      }
    } catch (_) {}
    return pruned;
  }

  function dispatchBgBusyChange(busy) {
    try {
      if (typeof document === 'undefined' || !document || typeof CustomEvent !== 'function') return;
      document.dispatchEvent(new CustomEvent('wn:bg-busy-change', {
        detail: JSON.stringify({ busy: Boolean(busy) })
      }));
    } catch (_) {}
  }

  function syncLeases(mutateFn) {
    const now = Date.now();
    const root = getRootEl();
    const wasDomBusy = Boolean(root && root.getAttribute(BG_BUSY_ATTR) === '1');
    const leases = readPrunedLeases(now);

    if (typeof mutateFn === 'function') {
      mutateFn(leases, now);
    }

    const hasAnyLease = Object.keys(leases).length > 0;
    const storage = getStorage();
    if (storage) {
      try {
        if (hasAnyLease) {
          storage.setItem(BG_BUSY_KEY, JSON.stringify({
            leases,
            updatedAt: now
          }));
        } else {
          storage.removeItem(BG_BUSY_KEY);
        }
      } catch (_) {}
    }

    const nextBusy = hasAnyLease || activeLeases.size > 0;
    if (root) {
      try {
        if (nextBusy) {
          root.setAttribute(BG_BUSY_ATTR, '1');
        } else {
          root.removeAttribute(BG_BUSY_ATTR);
        }
      } catch (_) {}
    }

    if (wasDomBusy !== nextBusy) {
      dispatchBgBusyChange(nextBusy);
    }
    return nextBusy;
  }

  function stopHeartbeat() {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function startHeartbeatIfNeeded() {
    if (heartbeatTimer !== null || activeLeases.size === 0) return;
    heartbeatTimer = setInterval(() => {
      if (activeLeases.size === 0) {
        stopHeartbeat();
        return;
      }
      syncLeases((leases, now) => {
        const nextExpiry = now + BUSY_TTL_MS;
        for (const [leaseId, meta] of activeLeases.entries()) {
          leases[leaseId] = {
            owner: meta.owner,
            task: meta.task,
            expiresAt: nextExpiry
          };
        }
      });
    }, BUSY_HEARTBEAT_MS);
  }

  function cleanupAllLocalLeases() {
    if (activeLeases.size === 0) {
      stopHeartbeat();
      return;
    }
    const idsToRemove = Array.from(activeLeases.keys());
    activeLeases.clear();
    stopHeartbeat();
    syncLeases((leases) => {
      for (let i = 0; i < idsToRemove.length; i++) {
        delete leases[idsToRemove[i]];
      }
    });
  }

  function ensureUnloadHooks() {
    if (unloadHooksInstalled) return;
    unloadHooksInstalled = true;
    try {
      if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', cleanupAllLocalLeases);
        window.addEventListener('beforeunload', cleanupAllLocalLeases);
      }
    } catch (_) {}
  }

  /**
   * Acquire a ref-counted background-busy lease synced via DOM attribute and localStorage.
   * Returns an idempotent release() callback.
   * @param {string} taskName
   * @param {string} [owner='epub']
   * @returns {() => void}
   */
  function acquireBgBusy(taskName, owner = 'epub') {
    const resolvedOwner = String(owner || 'epub');
    const resolvedTask = String(taskName || 'task');
    const leaseId = resolvedOwner + ':' + INSTANCE_ID + ':' + (++leaseCounter) + ':' + Date.now();

    ensureUnloadHooks();
    activeLeases.set(leaseId, { owner: resolvedOwner, task: resolvedTask });

    syncLeases((leases, now) => {
      leases[leaseId] = {
        owner: resolvedOwner,
        task: resolvedTask,
        expiresAt: now + BUSY_TTL_MS
      };
    });
    startHeartbeatIfNeeded();

    let released = false;
    return function releaseBgBusy() {
      if (released) return;
      released = true;
      activeLeases.delete(leaseId);
      if (activeLeases.size === 0) {
        stopHeartbeat();
      }
      syncLeases((leases) => {
        delete leases[leaseId];
      });
    };
  }

  /**
   * Check whether any background task lease is currently active in DOM or localStorage.
   * @returns {boolean}
   */
  function isBgBusy() {
    const root = getRootEl();
    if (root) {
      try {
        if (root.getAttribute(BG_BUSY_ATTR) === '1') {
          return true;
        }
      } catch (_) {}
    }
    const leases = readPrunedLeases(Date.now());
    return Object.keys(leases).length > 0;
  }

  /**
   * Broadcast a cross-sandbox chapter-unlocked event on document.
   * @param {string} [url]
   * @param {string} [owner='epub']
   */
  function notifyChapterUnlocked(url, owner = 'epub') {
    const resolvedOwner = String(owner || 'epub');
    let resolvedUrl = url;
    if (!resolvedUrl) {
      try {
        resolvedUrl = (typeof location !== 'undefined' && location && location.href) ? location.href : '';
      } catch (_) {
        resolvedUrl = '';
      }
    }
    try {
      if (typeof document === 'undefined' || !document || typeof CustomEvent !== 'function') return;
      document.dispatchEvent(new CustomEvent('wn:chapter-unlocked', {
        detail: JSON.stringify({
          url: String(resolvedUrl || ''),
          owner: resolvedOwner,
          at: Date.now()
        })
      }));
    } catch (_) {}
  }

  NS.Harmony = {
    UNLOCK_LOCK_ATTR,
    UNLOCK_IFRAME_ATTR,
    UNLOCK_OWNER_ATTR,
    BG_BUSY_ATTR,
    BG_BUSY_KEY,
    LOCK_TTL_MS,
    BUSY_TTL_MS,
    BUSY_HEARTBEAT_MS,
    markUnlockIframe,
    isUnlockLockedByOther,
    claimUnlockLock,
    releaseUnlockLock,
    acquireBgBusy,
    isBgBusy,
    notifyChapterUnlocked
  };
})();
