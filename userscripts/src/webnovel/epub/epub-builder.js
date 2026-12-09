(function () {
  'use strict';
  const NS = typeof WNEpub !== 'undefined'
    ? WNEpub
    : (globalThis.WNEpub = globalThis.WNEpub || Object.create(null));

  const COPYRIGHT_TEXT = 'Bản quyền thuộc về webnovel.vn - Công ty Cổ phần Top Talent (TOP TALENT JOINT STOCK COMPANY)';
  const WATERMARK_COMMENT = '<!-- Bản quyền thuộc về webnovel.vn - Công ty Cổ phần Top Talent (TOP TALENT JOINT STOCK COMPANY) -->';

  const STYLES_CSS = [
    'body { font-family: serif; line-height: 1.6; margin: 5%; }',
    'h1, h2 { line-height: 1.3; margin-top: 0.5em; margin-bottom: 1em; text-align: center; }',
    'p { text-indent: 1.2em; margin: 0.55em 0; text-align: justify; }',
    '.meta-box { margin: 1em 0; padding: 0.8em; border-top: 1px solid #999; border-bottom: 1px solid #999; }',
    '.meta-line { text-indent: 0; text-align: left; margin: 0.3em 0; }',
    '.notice { font-style: italic; text-indent: 0; margin: 1.5em 0; text-align: center; }',
    '.cover-wrap { text-align: center; margin: 0; padding: 0; }',
    '.cover-img { max-width: 100%; max-height: 95vh; }',
    'nav ol { list-style-type: none; padding-left: 0; }',
    'nav li { margin: 0.45em 0; }',
    ''
  ].join('\n');

  function detectImageMime(bytes, blobType) {
    if (bytes && bytes.byteLength >= 12) {
      if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) {
        return 'image/png';
      }
      if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
        && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
        return 'image/webp';
      }
      if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
        return 'image/jpeg';
      }
    }
    if (blobType === 'image/png' || blobType === 'image/webp' || blobType === 'image/jpeg') {
      return blobType;
    }
    return 'image/jpeg';
  }

  function extForMime(mime) {
    if (mime === 'image/png') return '.png';
    if (mime === 'image/webp') return '.webp';
    return '.jpg';
  }

  async function loadImageSource(blob) {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => { if (typeof bitmap.close === 'function') bitmap.close(); }
      };
    }
    if (typeof Image !== 'undefined' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      try {
        const img = await new Promise((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error('Image decode failed'));
          el.src = url;
        });
        return {
          source: img,
          width: img.naturalWidth || img.width,
          height: img.naturalHeight || img.height,
          cleanup: () => {}
        };
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    throw new Error('No image decoder available');
  }

  /**
   * Convert an image Blob to JPEG bytes (quality 0.88) on a white canvas, with raw fallback.
   * @param {Blob|null|undefined} blob
   * @returns {Promise<{ bytes: Uint8Array, mime: string }|null>}
   */
  async function convertCoverToJpeg(blob) {
    if (!blob) return null;

    let decoded = null;
    try {
      decoded = await loadImageSource(blob);
      if (decoded.width > 0 && decoded.height > 0) {
        let canvas = null;
        if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
          canvas = document.createElement('canvas');
        } else if (typeof OffscreenCanvas !== 'undefined') {
          canvas = new OffscreenCanvas(decoded.width, decoded.height);
        }
        if (canvas) {
          canvas.width = decoded.width;
          canvas.height = decoded.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, decoded.width, decoded.height);
            ctx.drawImage(decoded.source, 0, 0);
            const jpegBlob = typeof canvas.toBlob === 'function'
              ? await new Promise((resolve, reject) => {
                  canvas.toBlob(
                    b => (b ? resolve(b) : reject(new Error('canvas.toBlob returned null'))),
                    'image/jpeg',
                    0.88
                  );
                })
              : await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.88 });
            const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
            if (jpegBytes.byteLength > 0) {
              return { bytes: jpegBytes, mime: 'image/jpeg' };
            }
          }
        }
      }
    } catch (_) {
      // Fallback to raw image bytes below
    } finally {
      if (decoded) decoded.cleanup();
    }

    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!bytes.byteLength) return null;
      return { bytes, mime: detectImageMime(bytes, blob.type) };
    } catch (_) {
      return null;
    }
  }

  function buildContainerXml() {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
      '  <rootfiles>',
      '    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>',
      '  </rootfiles>',
      '</container>',
      ''
    ].join('\n');
  }

  function buildCoverXhtml(esc, title, coverFile) {
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      WATERMARK_COMMENT,
      '<!DOCTYPE html>',
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="vi">',
      '<head><meta charset="utf-8"/><title>Bìa: ' + esc(title) + '</title><link rel="stylesheet" type="text/css" href="styles.css"/></head>',
      '<body><div class="cover-wrap"><img class="cover-img" src="' + esc(coverFile) + '" alt="' + esc(title) + '"/></div></body>',
      '</html>',
      ''
    ].join('\n');
  }

  function buildTitleXhtml(TC, meta) {
    const esc = TC.escapeXml;
    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>\n',
      WATERMARK_COMMENT, '\n',
      '<!DOCTYPE html>\n',
      '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">\n',
      '<head><meta charset="utf-8"/><title>Thông tin &amp; Bản quyền - ', esc(meta.title), '</title>',
      '<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n',
      '<body>\n',
      '<h1>', esc(meta.title), '</h1>\n',
      '<div class="meta-box">\n'
    ];

    if (meta.author) {
      parts.push('<p class="meta-line"><strong>Tác giả:</strong> ', esc(meta.author), '</p>\n');
    }
    if (meta.categories.length) {
      parts.push('<p class="meta-line"><strong>Thể loại:</strong> ', esc(meta.categories.join(', ')), '</p>\n');
    }
    if (meta.rangeNote) {
      parts.push('<p class="meta-line"><strong>Phạm vi:</strong> ', esc(meta.rangeNote), '</p>\n');
    }
    if (meta.missingLabels.length) {
      parts.push(
        '<p class="meta-line"><strong>Chương bị bỏ qua (', String(meta.missingLabels.length), '):</strong> ',
        esc(meta.missingLabels.join(', ')), '</p>\n'
      );
    }
    parts.push(
      '<p class="meta-line"><strong>Bản quyền:</strong> Nội dung thuộc bản quyền của webnovel.vn và Công ty Cổ phần Top Talent (TOP TALENT JOINT STOCK COMPANY).</p>\n',
      '</div>\n'
    );

    if (meta.description) {
      parts.push('<h2>Giới thiệu</h2>\n');
      const descLines = meta.description.split(/\r?\n/);
      for (let i = 0; i < descLines.length; i++) {
        const line = TC.stripInvalidXmlChars(descLines[i]).trim();
        if (line) {
          parts.push('<p>', esc(line), '</p>\n');
        }
      }
    }

    parts.push('</body>\n</html>\n');
    return parts.join('');
  }

  function buildChapterXhtml(esc, ch) {
    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>\n',
      WATERMARK_COMMENT, '\n',
      '<!DOCTYPE html>\n',
      '<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">\n',
      '<head><meta charset="utf-8"/><title>', esc(ch.displayTitle), '</title>',
      '<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n',
      '<body>\n',
      '<h2>', esc(ch.displayTitle), '</h2>\n'
    ];

    if (ch.missing) {
      parts.push('<p class="notice">[Chương này không tải được hoặc chưa được mở khóa.]</p>\n');
    } else if (!ch.paragraphs.length) {
      parts.push('<p class="notice">[Chương trống]</p>\n');
    } else {
      for (let i = 0; i < ch.paragraphs.length; i++) {
        parts.push('<p>', esc(ch.paragraphs[i]), '</p>\n');
      }
    }

    parts.push('</body>\n</html>\n');
    return parts.join('');
  }

  function buildNavXhtml(esc, title, hasCover, toc) {
    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>\n',
      WATERMARK_COMMENT, '\n',
      '<!DOCTYPE html>\n',
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="vi">\n',
      '<head><meta charset="utf-8"/><title>Mục lục - ', esc(title), '</title>',
      '<link rel="stylesheet" type="text/css" href="styles.css"/></head>\n',
      '<body>\n<nav epub:type="toc" id="toc">\n<h1>Mục lục</h1>\n<ol>\n'
    ];

    if (hasCover) {
      parts.push('<li><a href="cover.xhtml">Bìa sách</a></li>\n');
    }
    parts.push('<li><a href="title.xhtml">Thông tin &amp; Bản quyền</a></li>\n');

    for (let i = 0; i < toc.length; i++) {
      const item = toc[i];
      parts.push('<li><a href="', item.fileName, '">', esc(item.displayTitle), '</a></li>\n');
    }

    parts.push('</ol>\n</nav>\n</body>\n</html>\n');
    return parts.join('');
  }

  function buildTocNcx(esc, bookId, title, hasCover, toc) {
    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>\n',
      WATERMARK_COMMENT, '\n',
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n',
      '<head>\n',
      '  <meta name="dtb:uid" content="', esc(bookId), '"/>\n',
      '  <meta name="dtb:depth" content="1"/>\n',
      '  <meta name="dtb:totalPageCount" content="0"/>\n',
      '  <meta name="dtb:maxPageNumber" content="0"/>\n',
      '</head>\n',
      '<docTitle><text>', esc(title), '</text></docTitle>\n',
      '<navMap>\n'
    ];

    let order = 1;
    if (hasCover) {
      parts.push(
        '  <navPoint id="nav-cover" playOrder="', String(order++),
        '"><navLabel><text>Bìa sách</text></navLabel><content src="cover.xhtml"/></navPoint>\n'
      );
    }
    parts.push(
      '  <navPoint id="nav-title" playOrder="', String(order++),
      '"><navLabel><text>Thông tin &amp; Bản quyền</text></navLabel><content src="title.xhtml"/></navPoint>\n'
    );

    for (let i = 0; i < toc.length; i++) {
      const item = toc[i];
      parts.push(
        '  <navPoint id="nav-', item.id, '" playOrder="', String(order++),
        '"><navLabel><text>', esc(item.displayTitle),
        '</text></navLabel><content src="', item.fileName, '"/></navPoint>\n'
      );
    }

    parts.push('</navMap>\n</ncx>\n');
    return parts.join('');
  }

  function buildContentOpf(esc, bookId, meta, modified, hasCover, coverFile, coverMime, toc) {
    const parts = [
      '<?xml version="1.0" encoding="UTF-8"?>\n',
      WATERMARK_COMMENT, '\n',
      '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId">\n',
      '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">\n',
      '    <dc:identifier id="BookId">', esc(bookId), '</dc:identifier>\n',
      '    <dc:title>', esc(meta.title), '</dc:title>\n',
      '    <dc:language>vi</dc:language>\n'
    ];

    if (meta.author) {
      parts.push('    <dc:creator>', esc(meta.author), '</dc:creator>\n');
    }
    if (meta.description) {
      parts.push('    <dc:description>', esc(meta.description), '</dc:description>\n');
    }
    for (let i = 0; i < meta.categories.length; i++) {
      parts.push('    <dc:subject>', esc(meta.categories[i]), '</dc:subject>\n');
    }

    parts.push(
      '    <dc:rights>', esc(COPYRIGHT_TEXT), '</dc:rights>\n',
      '    <meta property="wn:copyright">', esc(COPYRIGHT_TEXT), '</meta>\n',
      '    <meta property="dcterms:modified">', modified, '</meta>\n'
    );
    if (hasCover) {
      parts.push('    <meta name="cover" content="cover-image"/>\n');
    }

    parts.push(
      '  </metadata>\n',
      '  <manifest>\n',
      '    <item id="css" href="styles.css" media-type="text/css"/>\n',
      '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n',
      '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>\n',
      '    <item id="title-page" href="title.xhtml" media-type="application/xhtml+xml"/>\n'
    );

    if (hasCover) {
      parts.push(
        '    <item id="cover-image" href="', esc(coverFile), '" media-type="', esc(coverMime), '" properties="cover-image"/>\n',
        '    <item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>\n'
      );
    }

    for (let i = 0; i < toc.length; i++) {
      const item = toc[i];
      parts.push('    <item id="', item.id, '" href="', item.fileName, '" media-type="application/xhtml+xml"/>\n');
    }

    parts.push('  </manifest>\n  <spine toc="ncx">\n');
    if (hasCover) {
      parts.push('    <itemref idref="cover-page"/>\n');
    }
    parts.push(
      '    <itemref idref="title-page"/>\n',
      '    <itemref idref="nav" linear="no"/>\n'
    );
    for (let i = 0; i < toc.length; i++) {
      parts.push('    <itemref idref="', toc[i].id, '"/>\n');
    }

    parts.push('  </spine>\n  <guide>\n');
    if (hasCover) {
      parts.push('    <reference type="cover" title="Bìa sách" href="cover.xhtml"/>\n');
    }
    parts.push(
      '    <reference type="toc" title="Mục lục" href="nav.xhtml"/>\n',
      '  </guide>\n</package>\n'
    );
    return parts.join('');
  }

  /**
   * Build an EPUB 3.0 + NCX archive Blob from book metadata and chapters.
   * @param {Object} bookMeta
   * @param {Array<Object>} chapters
   * @param {(completed: number, total: number) => void} [onProgress]
   * @returns {Promise<Blob>}
   */
  function normalizeBookMeta(TC, rawMeta) {
    const clean = (v) => TC.stripInvalidXmlChars(v == null ? '' : String(v)).trim();
    const rawSlug = clean(rawMeta.slug == null ? 'book' : rawMeta.slug) || 'book';
    const safeSlug = rawSlug.replace(/[^A-Za-z0-9._-]/g, '_');
    return {
      slug: safeSlug,
      title: clean(rawMeta.title) || rawSlug,
      author: clean(rawMeta.author),
      description: clean(rawMeta.description),
      categories: Array.isArray(rawMeta.categories) ? rawMeta.categories.map(clean).filter(Boolean) : [],
      rangeNote: clean(rawMeta.rangeNote),
      missingLabels: Array.isArray(rawMeta.missingLabels) ? rawMeta.missingLabels.map(clean).filter(Boolean) : []
    };
  }

  async function appendChaptersToZip(zip, TC, chapters, onProgress) {
    const list = Array.isArray(chapters) ? chapters : [];
    const toc = [];
    for (let i = 0; i < list.length; i++) {
      const ch = list[i] || {};
      const id = 'ch_' + String(i + 1).padStart(5, '0');
      const fileName = id + '.xhtml';
      const chapterKey = ch.key != null ? String(ch.key) : (ch.number != null ? String(ch.number) : String(i + 1));
      const chapterNum = ch.number != null ? Number(ch.number) : parseFloat(chapterKey.replace(',', '.'));
      const missing = !!ch.missing;

      const rawLines = Array.isArray(ch.paragraphs)
        ? ch.paragraphs
        : (typeof ch.content === 'string' ? ch.content.split(/\r?\n/) : []);
      const bodyText = Array.isArray(ch.paragraphs) ? rawLines.join('\n') : (typeof ch.content === 'string' ? ch.content : '');

      const displayTitle = TC.resolveChapterTitle(ch.title, missing ? '' : bodyText, chapterKey);
      const paragraphs = missing ? [] : TC.cleanParagraphsFromLines(rawLines, Number.isNaN(chapterNum) ? null : chapterNum);
      await zip.addDeflated('OEBPS/' + fileName, buildChapterXhtml(TC.escapeXml, { displayTitle, paragraphs, missing }));
      toc.push({ id, fileName, displayTitle });

      if (typeof onProgress === 'function') onProgress(i + 1, list.length);
      if ((i + 1) % 50 === 0 && i + 1 < list.length) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    return toc;
  }

  async function buildEpub(bookMeta, chapters, onProgress) {
    const { ZipWriter, TextCleaner: TC } = NS;
    if (!ZipWriter || !TC) throw new Error('WNEpub.ZipWriter and WNEpub.TextCleaner are required');

    const rawMeta = bookMeta || {};
    const meta = normalizeBookMeta(TC, rawMeta);
    const cover = rawMeta.cover && rawMeta.cover.bytes && rawMeta.cover.bytes.byteLength > 0 ? rawMeta.cover : null;
    const hasCover = !!cover;
    const coverMime = hasCover ? (cover.mime || 'image/jpeg') : 'image/jpeg';
    const coverFile = 'cover' + extForMime(coverMime);
    const bookId = 'urn:webnovel-vn:' + meta.slug;
    const modified = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const esc = TC.escapeXml;

    const zip = ZipWriter.create();
    zip.addStored('mimetype', 'application/epub+zip');
    await zip.addDeflated('META-INF/container.xml', buildContainerXml());
    await zip.addDeflated('META-INF/copyright.txt', COPYRIGHT_TEXT + '\n');
    await zip.addDeflated('OEBPS/styles.css', STYLES_CSS);
    if (hasCover) {
      await zip.addDeflated('OEBPS/' + coverFile, cover.bytes);
      await zip.addDeflated('OEBPS/cover.xhtml', buildCoverXhtml(esc, meta.title, coverFile));
    }
    await zip.addDeflated('OEBPS/title.xhtml', buildTitleXhtml(TC, meta));
    const toc = await appendChaptersToZip(zip, TC, chapters, onProgress);
    await zip.addDeflated('OEBPS/nav.xhtml', buildNavXhtml(esc, meta.title, hasCover, toc));
    await zip.addDeflated('OEBPS/toc.ncx', buildTocNcx(esc, bookId, meta.title, hasCover, toc));
    await zip.addDeflated('OEBPS/content.opf', buildContentOpf(esc, bookId, meta, modified, hasCover, coverFile, coverMime, toc));
    return await zip.toBlob('application/epub+zip');
  }

  NS.EpubBuilder = {
    COPYRIGHT_TEXT,
    WATERMARK_COMMENT,
    convertCoverToJpeg,
    buildEpub
  };
})();
