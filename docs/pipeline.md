# Luồng làm việc

```
cào raw (69shuba)        ─┐
cào convert (metruyencv) ─┼─► library/<truyện>/{raw,convert,transcript}/NNNN.txt
transcript               ─┘
        │
        ▼  aistudio/align.py: ghép ba bản theo số chương
        ▼  aistudio/run.py:   gửi lên Gemini, lưu log
library/<truyện>/edited/NNNN.txt
        │
        ▼  epub/
library/<truyện>/<truyện>.epub
```

## Nguồn của từng bản

| Bản | Nguồn | Công cụ |
|---|---|---|
| raw | 69shuba.com | `vendor/Shuka` hoặc `userscripts/src/69shuba` |
| convert | metruyencv | `vendor/metruyencv_downloader` hoặc `userscripts/src/metruyencv` |
| transcript | (chưa chốt) | |
| webnovel | webnovel.vn | `D:\WebNovel\webnovel-epub-local` (không chép vào đây) |
