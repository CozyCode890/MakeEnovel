import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BUNDLE_PATH = path.resolve(__dirname, '../dist/webtruyendich-ebook.user.js');

// Load built userscript in test mode
globalThis.__MAKEENOVEL_TEST__ = true;
const code = fs.readFileSync(BUNDLE_PATH, 'utf8');
vm.runInThisContext(code, { filename: 'webtruyendich-ebook.user.js' });

const NS = globalThis.MakeEnovelNS;
assert.ok(NS, 'MakeEnovelNS should be exposed in test mode');
const { ZipWriter, EpubBuilder, CacheStore, SiteApi, Downloader } = NS;
assert.ok(ZipWriter && EpubBuilder && CacheStore && SiteApi && Downloader, 'All modules must be loaded');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed += 1;
  console.log(`  [PASS] ${name}`);
}

console.log('Running WebTruyenDich Ebook Exporter automated tests...');

// 1. Page mode detection
await test('SiteApi.detectPageMode handles /ebook, /novel, and chapter URLs', () => {
  assert.deepEqual(SiteApi.detectPageMode('/truyen/lam-cao-khai-minh/ebook'), {
    mode: 'ebook',
    slug: 'lam-cao-khai-minh'
  });
  assert.deepEqual(SiteApi.detectPageMode('/truyen/lam-cao-khai-minh/'), {
    mode: 'novel',
    slug: 'lam-cao-khai-minh'
  });
  assert.deepEqual(SiteApi.detectPageMode('/truyen/lam-cao-khai-minh/chuong-1'), {
    mode: 'other',
    slug: null
  });
});

// 2. Astro tuple unwrapper & TOC decoder
await test('SiteApi.unwrapAstroValue and decodeTocRows work accurately', () => {
  const raw = [0, {
    novelId: [0, 5353],
    sources: [1, [[0, { sourceId: [0, 4], sourceName: [0, '69shuba'], chapterCount: [0, 3109] }]]]
  }];
  const unwrapped = SiteApi.unwrapAstroValue(raw);
  assert.equal(unwrapped.novelId, 5353);
  assert.equal(unwrapped.sources.length, 1);
  assert.equal(unwrapped.sources[0].sourceName, '69shuba');

  const rows = [
    [1, 1, 'chuong-1', 'Chương 1', 12], // hasContent(4) + isTranslated(8) -> OK
    [2, 2, 'chuong-2', 'Chương 2', 5],  // isLocked(1) + hasContent(4) -> SKIP
    [3, 3, 'chuong-3', 'Chương 3', 0],  // !hasContent -> SKIP
    [4, 4, 'chuong-4', 'Chương 4', 4]   // hasContent(4) -> OK
  ];
  const decoded = SiteApi.decodeTocRows(rows);
  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].slug, 'chuong-1');
  assert.equal(decoded[1].slug, 'chuong-4');
});

// 3. Stream line parser & error validation
await test('SiteApi.parseStreamLines extracts prose, emits @@STATUS, and rejects errors/short text', () => {
  const longProse = 'Đây là nội dung chương truyện dịch mượt mà. '.repeat(12);
  const statuses = [];
  const rawStream = [
    '@@STATUS:{"event":"translating","key_info":"key-1"}',
    longProse,
    '[END]'
  ].join('\n');

  const parsed = SiteApi.parseStreamLines(rawStream, (evt) => statuses.push(evt));
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].event, 'translating');
  assert.equal(parsed, longProse.trim());

  // Short text should fail
  assert.throws(() => SiteApi.parseStreamLines('Quá ngắn\n[END]'), /quá ngắn/i);

  // Fatal ALL_KEYS_EXHAUSTED should mark fatal = true
  try {
    SiteApi.parseStreamLines('[__STREAM_ERROR__]: ALL_KEYS_EXHAUSTED\n');
    assert.fail('Should have thrown fatal error');
  } catch (err) {
    assert.equal(err.fatal, true);
    assert.equal(err.code, 'ALL_KEYS_EXHAUSTED');
  }
});

// 4. Batching, Cache Skip, Resume, Retry Failed, and Fatal Stop
await test('Downloader batches, skips cached chapters, retries failed, and supports resume', async () => {
  const novelId = 5353;
  const sourceId = 4;
  const targetLang = 'vi';
  await CacheStore.clearScope(novelId, sourceId, targetLang);

  const validText = (n) => `Chương ${n}: ` + 'Nội dung hợp lệ đủ dài hơn hai trăm ký tự để vượt qua kiểm tra chất lượng chương. '.repeat(5);

  // Pre-seed chapters 1 and 2 in cache
  await CacheStore.putChapter({ novelId, sourceId, targetLang, chapterUrl: 'c-1', seq: 1, title: 'Ch 1', content: validText(1) });
  await CacheStore.putChapter({ novelId, sourceId, targetLang, chapterUrl: 'c-2', seq: 2, title: 'Ch 2', content: validText(2) });

  const chapters = [1, 2, 3, 4, 5, 6].map((n) => ({ id: n, seq: n, slug: `c-${n}`, title: `Chương ${n}` }));
  const calledSlugs = [];
  let failOnceC4 = true;

  const mockSiteApi = {
    async fetchChapterStream(payload) {
      calledSlugs.push(payload.chapter_url);
      if (payload.chapter_url === 'c-4' && failOnceC4) {
        failOnceC4 = false;
        const err = new Error('Temporary 503');
        err.fatal = false;
        throw err;
      }
      if (payload.chapter_url === 'c-5') {
        const err = new Error('Persistent failure');
        err.fatal = false;
        throw err;
      }
      const n = Number(payload.chapter_url.split('-')[1]);
      return validText(n);
    }
  };

  const progressEvents = [];
  const res = await Downloader.runDownload({
    novelId,
    sourceId,
    targetLang,
    translator: 'gemini-4',
    useMemory: true,
    chapters,
    skipCached: true,
    batchSize: 2,
    concurrency: 2,
    maxRetries: 1,
    baseDelayMs: 1,
    siteApi: mockSiteApi,
    cacheStore: CacheStore,
    onProgress: (p) => progressEvents.push(p)
  });

  assert.equal(res.status, 'completed_with_errors');
  assert.equal(res.skippedCount, 2, 'Chapters 1 & 2 must be skipped');
  assert.equal(res.completedCount, 3, 'Chapters 3, 4 (retried), 6 must succeed');
  assert.equal(res.failedCount, 1, 'Chapter 5 must fail');
  assert.equal(res.failedChapters[0].slug, 'c-5');
  assert.ok(!calledSlugs.includes('c-1') && !calledSlugs.includes('c-2'), 'Cached chapters must never hit API');

  // Verify cache summary & resume selection
  const summary = await CacheStore.getCachedSummary(novelId, sourceId, targetLang);
  assert.equal(summary.validCount, 5);
  assert.equal(summary.maxSeq, 6);

  // Verify fatal error stops immediately
  const fatalRes = await Downloader.runDownload({
    novelId,
    sourceId,
    targetLang,
    chapters: [{ id: 7, seq: 7, slug: 'c-7', title: 'Chương 7' }, { id: 8, seq: 8, slug: 'c-8', title: 'Chương 8' }],
    skipCached: false,
    batchSize: 2,
    concurrency: 1,
    maxRetries: 2,
    baseDelayMs: 1,
    cacheStore: CacheStore,
    siteApi: {
      async fetchChapterStream() {
        const err = new Error('All keys exhausted');
        err.code = 'ALL_KEYS_EXHAUSTED';
        err.fatal = true;
        throw err;
      }
    }
  });
  assert.equal(fatalRes.status, 'fatal');
  assert.equal(fatalRes.fatalError.code, 'ALL_KEYS_EXHAUSTED');
});

// 5. EPUB (with JPEG cover) and TXT generation
await test('EpubBuilder builds valid EPUB with JPEG cover and TXT output', async () => {
  const sampleChapters = [
    { seq: 1, title: 'Chương 1: Mở đầu & <Thử nghiệm>', content: 'Đoạn một có ký tự đặc biệt <tag> & "quotes".\n\nĐoạn hai rõ ràng.' },
    { seq: 2, title: 'Chương 2: Tiếp theo', content: 'Đoạn một chương hai.<br/>Đoạn hai sau thẻ br.' }
  ];
  // Minimal valid JPEG SOI/EOI bytes for structural test
  const fakeJpeg = new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, 0x4A, 0x46, 0x49, 0x46, 0x00, 0x01, 0xFF, 0xD9]);

  const { bytes } = await EpubBuilder.buildEpub({
    novelId: 5353,
    title: 'Lâm Cao Khải Minh',
    author: 'Xuy Ngưu Giả',
    description: 'Mô tả truyện mẫu',
    lang: 'vi',
    chapters: sampleChapters,
    coverBytes: fakeJpeg
  });

  assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 500, 'EPUB bytes should be generated');

  // Write sample EPUB to temp path for Python zipfile/XML validator
  const outPath = path.resolve(__dirname, '_sample_test.epub');
  fs.writeFileSync(outPath, bytes);

  const { text } = EpubBuilder.buildTxt({
    title: 'Lâm Cao Khải Minh',
    author: 'Xuy Ngưu Giả',
    chapters: sampleChapters
  });
  assert.ok(text.includes('Lâm Cao Khải Minh'));
  assert.ok(text.includes('Chương 1: Mở đầu'));
  assert.ok(!text.includes('<br/>'), 'TXT export should strip HTML <br/> tags');
});

console.log(`\nAll ${passed} tests passed!`);
