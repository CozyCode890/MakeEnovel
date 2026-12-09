(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const encoder = new TextEncoder();
  let crcTable = null;

  function getCrcTable() {
    if (crcTable) return crcTable;
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    crcTable = table;
    return table;
  }

  function utf8Encode(str) {
    return encoder.encode(str == null ? '' : String(str));
  }

  function toBytes(data) {
    if (data == null) return new Uint8Array(0);
    if (typeof data === 'string') return utf8Encode(data);
    if (data instanceof Uint8Array) return data;
    if (ArrayBuffer.isView(data)) {
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    return utf8Encode(String(data));
  }

  function crc32(data) {
    const bytes = toBytes(data);
    const table = getCrcTable();
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function getDosDateTime(date) {
    const d = date instanceof Date ? date : new Date();
    const year = d.getFullYear();
    if (year < 1980) return { dosTime: 0x0000, dosDate: 0x5421 };
    const dosTime = ((d.getHours() & 0x1F) << 11)
      | ((d.getMinutes() & 0x3F) << 5)
      | ((d.getSeconds() >> 1) & 0x1F);
    const dosDate = (((year - 1980) & 0x7F) << 9)
      | (((d.getMonth() + 1) & 0x0F) << 5)
      | (d.getDate() & 0x1F);
    return { dosTime, dosDate };
  }

  async function deflateRaw(bytes) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
      const cs = new CompressionStream('deflate-raw');
      const writer = cs.writable.getWriter();
      const reader = cs.readable.getReader();
      const chunks = [];
      let totalLen = 0;

      const readAll = async () => {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value && value.byteLength) {
            chunks.push(value);
            totalLen += value.byteLength;
          }
        }
      };

      await Promise.all([writer.write(bytes).then(() => writer.close()), readAll()]);
      const out = new Uint8Array(totalLen);
      let offset = 0;
      for (let i = 0; i < chunks.length; i++) {
        out.set(chunks[i], offset);
        offset += chunks[i].byteLength;
      }
      return out;
    } catch (_) {
      return null;
    }
  }

  function writeLocalEntry(out, view, offset, e) {
    view.setUint32(offset, 0x04034B50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 0x0800, true);
    view.setUint16(offset + 8, e.method, true);
    view.setUint16(offset + 10, e.dosTime, true);
    view.setUint16(offset + 12, e.dosDate, true);
    view.setUint32(offset + 14, e.crc, true);
    view.setUint32(offset + 18, e.compressedSize, true);
    view.setUint32(offset + 22, e.uncompressedSize, true);
    view.setUint16(offset + 26, e.nameBytes.byteLength, true);
    view.setUint16(offset + 28, 0, true);
    let pos = offset + 30;
    out.set(e.nameBytes, pos);
    pos += e.nameBytes.byteLength;
    out.set(e.payload, pos);
    return pos + e.compressedSize;
  }

  function writeCentralEntry(out, view, offset, e, localOffset) {
    view.setUint32(offset, 0x02014B50, true);
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, e.method, true);
    view.setUint16(offset + 12, e.dosTime, true);
    view.setUint16(offset + 14, e.dosDate, true);
    view.setUint32(offset + 16, e.crc, true);
    view.setUint32(offset + 20, e.compressedSize, true);
    view.setUint32(offset + 24, e.uncompressedSize, true);
    view.setUint16(offset + 28, e.nameBytes.byteLength, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, localOffset, true);
    const pos = offset + 46;
    out.set(e.nameBytes, pos);
    return pos + e.nameBytes.byteLength;
  }

  function writeEndOfCentralDir(view, offset, count, centralDirSize, centralDirOffset) {
    view.setUint32(offset, 0x06054B50, true);
    view.setUint16(offset + 4, 0, true);
    view.setUint16(offset + 6, 0, true);
    view.setUint16(offset + 8, count, true);
    view.setUint16(offset + 10, count, true);
    view.setUint32(offset + 12, centralDirSize, true);
    view.setUint32(offset + 16, centralDirOffset, true);
    view.setUint16(offset + 20, 0, true);
  }

  function assembleZip(entries) {
    let localSize = 0;
    let centralSize = 0;
    for (let i = 0; i < entries.length; i++) {
      localSize += 30 + entries[i].nameBytes.byteLength + entries[i].compressedSize;
      centralSize += 46 + entries[i].nameBytes.byteLength;
    }

    const out = new Uint8Array(localSize + centralSize + 22);
    const view = new DataView(out.buffer);
    const localOffsets = new Uint32Array(entries.length);
    let offset = 0;

    for (let i = 0; i < entries.length; i++) {
      localOffsets[i] = offset;
      offset = writeLocalEntry(out, view, offset, entries[i]);
    }
    const centralOffset = offset;
    for (let i = 0; i < entries.length; i++) {
      offset = writeCentralEntry(out, view, offset, entries[i], localOffsets[i]);
    }
    writeEndOfCentralDir(view, offset, entries.length, centralSize, centralOffset);
    return out;
  }

  function create() {
    const entries = [];

    function pushEntry(path, raw, payload, method, date) {
      const nameBytes = utf8Encode(String(path).replace(/^\/+/, ''));
      const { dosTime, dosDate } = getDosDateTime(date);
      entries.push({
        nameBytes,
        crc: crc32(raw),
        method,
        dosTime,
        dosDate,
        uncompressedSize: raw.byteLength,
        compressedSize: payload.byteLength,
        payload
      });
    }

    function addStored(path, data, date) {
      const raw = toBytes(data);
      pushEntry(path, raw, raw, 0, date);
    }

    async function addDeflated(path, data, date) {
      const raw = toBytes(data);
      const deflated = await deflateRaw(raw);
      if (deflated && deflated.byteLength < raw.byteLength) {
        pushEntry(path, raw, deflated, 8, date);
      } else {
        pushEntry(path, raw, raw, 0, date);
      }
    }

    async function addFile(path, data, options) {
      const opts = options || {};
      const raw = toBytes(data);
      if (!opts.store && raw.byteLength >= 64) {
        await addDeflated(path, raw, opts.date);
      } else {
        addStored(path, raw, opts.date);
      }
    }

    return {
      addFile,
      addStored,
      addDeflated,
      toUint8Array: () => assembleZip(entries),
      toBlob: (mimeType) => new Blob([assembleZip(entries)], { type: mimeType || 'application/zip' })
    };
  }

  NS.ZipWriter = { create, crc32, utf8Encode };
})();
