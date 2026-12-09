(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  // Strip XML 1.0 illegal control characters
  const ILLEGAL_XML_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

  function stripIllegalXml(str) {
    return String(str == null ? '' : str).replace(ILLEGAL_XML_RE, '');
  }

  function escapeXml(str) {
    return stripIllegalXml(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function contentToParagraphs(raw) {
    if (!raw) return [];
    let text = stripIllegalXml(raw)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>\s*<p[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, '');

    const lines = text.split('\n');
    const paragraphs = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line) paragraphs.push(line);
    }
    return paragraphs;
  }

  function padChapterIndex(index) {
    return String(index).padStart(4, '0');
  }

  function sanitizeFilename(name) {
    const cleaned = String(name || 'ebook')
      .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || 'ebook';
  }

  function buildStyleCss() {
    return [
      'body {',
      '  font-family: Georgia, "Times New Roman", serif;',
      '  line-height: 1.7;',
      '  margin: 1em 1.2em;',
      '  color: #1a1a1a;',
      '}',
      'h1, h2 {',
      '  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;',
      '  line-height: 1.35;',
      '  margin: 0 0 1em 0;',
      '}',
      'h2.chapter-title {',
      '  font-size: 1.35em;',
      '  border-bottom: 1px solid #d1d5db;',
      '  padding-bottom: 0.4em;',
      '}',
      'p {',
      '  margin: 0 0 0.85em 0;',
      '  text-indent: 1.5em;',
      '  text-align: justify;',
      '}',
      '.cover-wrap {',
      '  text-align: center;',
      '  margin: 0;',
      '  padding: 0;',
      '}',
      '.cover-wrap img {',
      '  max-width: 100%;',
      '  max-height: 95vh;',
      '  height: auto;',
      '}'
    ].join('\n');
  }

  function buildCoverXhtml(title) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="vi">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(title || 'Cover')}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <div class="cover-wrap">
    <img src="cover.jpg" alt="${escapeXml(title || 'Cover')}"/>
  </div>
</body>
</html>`;
  }

  function buildChapterXhtml(chapterTitle, paragraphs, lang) {
    const bodyHtml = paragraphs
      .map((p) => `  <p>${escapeXml(p)}</p>`)
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXml(lang || 'vi')}">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(chapterTitle)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <h2 class="chapter-title">${escapeXml(chapterTitle)}</h2>
${bodyHtml}
</body>
</html>`;
  }

  function buildNavXhtml(bookTitle, chapterEntries, lang) {
    const items = chapterEntries
      .map((ch) => `      <li><a href="${ch.href}">${escapeXml(ch.title)}</a></li>`)
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(lang || 'vi')}">
<head>
  <meta charset="UTF-8"/>
  <title>${escapeXml(bookTitle)}</title>
  <link rel="stylesheet" type="text/css" href="style.css"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Mục lục</h1>
    <ol>
${items}
    </ol>
  </nav>
</body>
</html>`;
  }

  function buildTocNcx(uid, bookTitle, chapterEntries) {
    const navPoints = chapterEntries
      .map((ch, idx) => `    <navPoint id="navPoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(ch.title)}</text></navLabel>
      <content src="${ch.href}"/>
    </navPoint>`)
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(uid)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(bookTitle)}</text></docTitle>
  <navMap>
${navPoints}
  </navMap>
</ncx>`;
  }

  function buildContentOpf({ uid, title, author, description, lang, modifiedIso, chapterEntries, hasCover }) {
    const manifestItems = [
      '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
      '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
      '    <item id="style" href="style.css" media-type="text/css"/>'
    ];

    const spineItems = [];

    if (hasCover) {
      manifestItems.push('    <item id="cover-image" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/>');
      manifestItems.push('    <item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/>');
      spineItems.push('    <itemref idref="cover"/>');
    }

    for (let i = 0; i < chapterEntries.length; i++) {
      const ch = chapterEntries[i];
      manifestItems.push(`    <item id="${ch.id}" href="${ch.href}" media-type="application/xhtml+xml"/>`);
      spineItems.push(`    <itemref idref="${ch.id}"/>`);
    }

    const coverMeta = hasCover ? '\n    <meta name="cover" content="cover-image"/>' : '';
    const descXml = description
      ? `\n    <dc:description>${escapeXml(description)}</dc:description>`
      : '';
    const guideXml = hasCover
      ? `\n  <guide>\n    <reference type="cover" title="Cover" href="cover.xhtml"/>\n  </guide>`
      : '';

    return `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="BookId" xml:lang="${escapeXml(lang || 'vi')}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="BookId">${escapeXml(uid)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator>${escapeXml(author || 'Unknown')}</dc:creator>
    <dc:language>${escapeXml(lang || 'vi')}</dc:language>${descXml}
    <meta property="dcterms:modified">${escapeXml(modifiedIso)}</meta>${coverMeta}
  </metadata>
  <manifest>
${manifestItems.join('\n')}
  </manifest>
  <spine toc="ncx">
${spineItems.join('\n')}
  </spine>${guideXml}
</package>`;
  }

  /**
   * Build an EPUB archive as Uint8Array / Blob.
   * @param {object} options
   * @param {string|number} options.novelId
   * @param {string} options.title
   * @param {string} [options.author]
   * @param {string} [options.description]
   * @param {string} [options.lang]
   * @param {Array<{seq?: number, title: string, content: string}>} options.chapters
   * @param {Uint8Array|null} [options.coverBytes] JPEG bytes
   * @param {(done: number, total: number) => void} [options.onProgress]
   */
  async function buildEpub(options) {
    const {
      novelId,
      title,
      author,
      description,
      lang = 'vi',
      chapters = [],
      coverBytes = null,
      onProgress
    } = options || {};

    if (!NS.ZipWriter) {
      throw new Error('ZipWriter module is not loaded');
    }

    const zip = NS.ZipWriter.create();
    const uid = `urn:uuid:wtd-novel-${novelId || '0'}`;
    const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const hasCover = Boolean(coverBytes && coverBytes.byteLength > 0);

    // 1. mimetype MUST be the first entry and MUST NOT be compressed
    await zip.addFile('mimetype', 'application/epub+zip', { store: true });

    // 2. container.xml
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
    await zip.addFile('META-INF/container.xml', containerXml);
    await zip.addFile('OEBPS/style.css', buildStyleCss());

    if (hasCover) {
      await zip.addFile('OEBPS/cover.jpg', coverBytes, { store: true });
      await zip.addFile('OEBPS/cover.xhtml', buildCoverXhtml(title));
    }

    const chapterEntries = [];
    const total = chapters.length;
    for (let i = 0; i < total; i++) {
      const ch = chapters[i];
      const idxStr = padChapterIndex(i + 1);
      const id = `ch_${idxStr}`;
      const href = `${id}.xhtml`;
      const chTitle = (ch.title || `Chương ${ch.seq || i + 1}`).trim();
      const paragraphs = contentToParagraphs(ch.content);

      await zip.addFile(`OEBPS/${href}`, buildChapterXhtml(chTitle, paragraphs, lang));
      chapterEntries.push({ id, href, title: chTitle });

      if (typeof onProgress === 'function' && (i % 25 === 0 || i === total - 1)) {
        onProgress(i + 1, total);
      }
    }

    await zip.addFile('OEBPS/nav.xhtml', buildNavXhtml(title, chapterEntries, lang));
    await zip.addFile('OEBPS/toc.ncx', buildTocNcx(uid, title, chapterEntries));
    await zip.addFile('OEBPS/content.opf', buildContentOpf({
      uid,
      title,
      author,
      description,
      lang,
      modifiedIso,
      chapterEntries,
      hasCover
    }));

    return {
      bytes: zip.toUint8Array(),
      blob: zip.toBlob('application/epub+zip')
    };
  }

  function buildTxt({ title, author, chapters = [] }) {
    const parts = [];
    if (title) parts.push(String(title).trim());
    if (author) parts.push(`Tác giả: ${String(author).trim()}`);
    parts.push('='.repeat(40));
    parts.push('');

    for (let i = 0; i < chapters.length; i++) {
      const ch = chapters[i];
      const chTitle = (ch.title || `Chương ${ch.seq || i + 1}`).trim();
      const paragraphs = contentToParagraphs(ch.content);
      parts.push(chTitle);
      parts.push('');
      for (let j = 0; j < paragraphs.length; j++) {
        parts.push(paragraphs[j]);
      }
      parts.push('');
      parts.push('');
    }

    const text = parts.join('\n');
    return {
      text,
      blob: new Blob([text], { type: 'text/plain;charset=utf-8' })
    };
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeFilename(filename);
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { a.remove(); } catch (_) {}
      try { URL.revokeObjectURL(url); } catch (_) {}
    }, 3000);
  }

  NS.EpubBuilder = {
    buildEpub,
    buildTxt,
    contentToParagraphs,
    sanitizeFilename,
    triggerDownload
  };
})();
