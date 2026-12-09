(function () {
  'use strict';

  const NS = typeof MakeEnovelNS !== 'undefined'
    ? MakeEnovelNS
    : (globalThis.MakeEnovelNS = globalThis.MakeEnovelNS || Object.create(null));

  const MIN_VALID_CHARS = 200;
  const READER_IDLE_TIMEOUT_MS = 75000;
  const READER_TTFB_TIMEOUT_MS = 30000;
  const META_CACHE_PREFIX = 'wtd_novel_meta_v1:';

  const ERROR_PREFIXES = [
    '[__STREAM_ERROR__]:',
    '[STREAM ERROR]:',
    '[PROMPT ERROR]:',
    '[TRANSLATE ERROR]:',
    '[ERROR]:'
  ];

  const ERROR_PATTERNS = [
    '[__STREAM_ERROR__]',
    '[STREAM ERROR]',
    '[PROMPT ERROR]',
    '[TRANSLATE ERROR]',
    '[ERROR]',
    'SERVER QUÁ TẢI',
    'Truyện này chưa có memory',
    'Vui lòng đăng nhập',
    'Load failed',
    'Loading...',
    'Unexpected token',
    'Failed to fetch',
    'The model is overloaded',
    'network error',
    'TRANSLATE ERROR',
    'You exceeded your current quota',
    'quota exceeded',
    'RESOURCE_EXHAUSTED',
    'Rate limit exceeded',
    'API key not valid',
    'All API keys have exhausted',
    'Prompt blocked by PROHIBITED_CONTENT',
    'CAPTCHA',
    'This model is currently experiencing high demand',
    'Rất tiếc, đã xảy ra lỗi hệ thống',
    'An internal error has occurred',
    'Sorry, an error occurred'
  ];

  const ERROR_JSON_RE = /"error"\s*:/i;

  const TRANSLATORS = [
    { id: 'gemini-4', label: 'Gemini 4 (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
    { id: 'gemini-4-pro', label: 'Gemini 4 Pro (AI)', supportsMemory: true, supportsKey: true, supportsFree: false },
    { id: 'gemini-3.8', label: 'Gemini 3.8 (Free AI)', supportsMemory: true, supportsKey: false, supportsFree: true },
    { id: 'gemini-3.8-turbo', label: 'Gemini 3.8 Turbo (Free AI)', supportsMemory: true, supportsKey: false, supportsFree: true },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
    { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash Lite (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
    { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
    { id: 'gemma-4-31b-it', label: 'Gemma 4 31B IT (AI)', supportsMemory: true, supportsKey: true, supportsFree: true },
    { id: 'google', label: 'Google Dịch (không AI Memory)', supportsMemory: false, supportsKey: true, supportsFree: true }
  ];

  const TARGET_LANGS = (
    'vi:Tiếng Việt|en:English|ko:한국어|ja:日本語|zh:中文|th:ไทย|fr:Français|de:Deutsch|es:Español|'
    + 'pt:Português|ru:Русский|id:Bahasa Indonesia|it:Italiano|ar:العربية|hi:हिन्दी|tr:Türkçe|'
    + 'pl:Polski|nl:Nederlands|tl:Filipino|ms:Bahasa Melayu|my:မြန်မာ'
  ).split('|').map((item) => {
    const [code, name] = item.split(':');
    return { code, label: `${name} (${code})` };
  });

  NS.SiteConstants = {
    MIN_VALID_CHARS,
    READER_IDLE_TIMEOUT_MS,
    READER_TTFB_TIMEOUT_MS,
    META_CACHE_PREFIX,
    ERROR_PREFIXES,
    ERROR_PATTERNS,
    ERROR_JSON_RE,
    TRANSLATORS,
    TARGET_LANGS
  };
})();
