(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  function fetchBlobWithGm(url) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest !== 'function') {
        reject(new Error('GM_xmlhttpRequest unavailable'));
        return;
      }
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'blob',
        onload: (resp) => {
          if (resp.status >= 200 && resp.status < 300 && resp.response) {
            resolve(resp.response);
          } else {
            reject(new Error(`GM_xmlhttpRequest HTTP ${resp.status}`));
          }
        },
        onerror: () => reject(new Error('GM_xmlhttpRequest network error'))
      });
    });
  }

  async function decodeImageSource(blob) {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => { try { bitmap.close(); } catch (_) {} }
      };
    }
    const objUrl = URL.createObjectURL(blob);
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => {
        URL.revokeObjectURL(objUrl);
        reject(new Error('Image decode failed'));
      };
      el.src = objUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => { try { URL.revokeObjectURL(objUrl); } catch (_) {} }
    };
  }

  async function convertBlobToJpegBytes(blob) {
    const decoded = await decodeImageSource(blob);
    try {
      if (!decoded.width || !decoded.height) return null;
      const canvas = document.createElement('canvas');
      canvas.width = decoded.width;
      canvas.height = decoded.height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, decoded.width, decoded.height);
      ctx.drawImage(decoded.source, 0, 0, decoded.width, decoded.height);

      const jpegBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (!jpegBlob) return null;
      return new Uint8Array(await jpegBlob.arrayBuffer());
    } finally {
      decoded.cleanup();
    }
  }

  async function fetchCoverAsJpeg(coverUrl) {
    if (!coverUrl) return null;
    try {
      let blob = null;
      try {
        const res = await fetch(coverUrl, { mode: 'cors' });
        if (res.ok) blob = await res.blob();
      } catch (_) {}
      if (!blob) blob = await fetchBlobWithGm(coverUrl);
      return blob ? await convertBlobToJpegBytes(blob) : null;
    } catch (_) {
      return null;
    }
  }

  NS.SiteCover = { fetchCoverAsJpeg };
})();
