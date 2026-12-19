# MakeEnovel

Kho công cụ tổng hợp phục vụ quy trình làm Ebook truyện (từ cào/tải chương, lưu cache IndexedDB, làm mượt bằng AI, đến đóng gói EPUB/TXT) và các Tampermonkey userscript hỗ trợ đọc/nghe truyện.

---

## Cài nhanh Userscript (Tampermonkey / Violentmonkey)

> Yêu cầu đã cài tiện ích mở rộng **Tampermonkey** (hoặc **Violentmonkey**) trên Chrome / Edge. Bấm trực tiếp vào link **Cài đặt** bên dưới để mở giao diện cài 1-click (tự động nhận bản cập nhật qua `@updateURL`).

| Userscript | Trang áp dụng | Mô tả | Cài 1-click |
|---|---|---|---|
| **WebTruyenDich Ebook Exporter** | `webtruyendich.com/truyen/*` | Tải & đóng gói EPUB/TXT theo đợt trên RAM, lưu cache IndexedDB, hỗ trợ 2 chế độ **Reader Cache** (`/api/getChapterStream`) & **Ebook API**, tự bỏ qua chương đã lưu và thích nghi khoảng chờ. | [Cài đặt (.user.js)](https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webtruyendich-ebook.user.js) |
| **WebNovel.vn EPUB Exporter** | `webnovel.vn/*` | Xuất truyện từ webnovel.vn sang file EPUB (hỗ trợ chọn khoảng chương, xác nhận mở chương VIP, tối ưu cho Lazibook). | [Cài đặt (.user.js)](https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-epub.user.js) |
| **Nghe Truyện: Audio WebNovel** | `webnovel.vn/*` | Sửa trình phát audio trên webnovel.vn: chuyển chương liền mạch, tô sáng đúng dòng, tự cuộn, chạm dòng để nghe, menu tốc độ, nhớ vị trí, điều khiển màn hình khóa. | [Cài đặt (.user.js)](https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-audio.user.js) |
| **Nghe Truyện: Tự mở chương 0 Xu** | `webnovel.vn/*` | Tự bấm mở các chương đã mua hoặc miễn phí (0 Xu) trên webnovel.vn mà không bao giờ tự mua chương mất Xu. | [Cài đặt (.user.js)](https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/dist/webnovel-free-open.user.js) |
| **SachHiepVien Direct Mega** | `sachiepvien.net/*` | Hỗ trợ lấy link tải trực tiếp Mega trên SachHiepVien. | [Cài đặt (.user.js)](https://raw.githubusercontent.com/CozyCode890/MakeEnovel/main/userscripts/src/sachiepvien/sachiepvien-direct-mega.user.js) |

---

## Cây thư mục

| Thư mục | Nội dung |
|---|---|
| `userscripts/src/common/` | Mô-đun dùng chung (pure-JS PKZIP `zip-writer.js`, `epub-builder.js`) |
| `userscripts/src/<web>/` | Mã nguồn mô-đun của từng trang (`webtruyendich/`, `webnovel/`, `sachiepvien/`) |
| `userscripts/dist/` | Các file `*.user.js` đã đóng gói, sẵn sàng cài vào Tampermonkey |
| `userscripts/tools/build.py` | Công cụ build và kiểm tra đồng bộ `--check` |
| `userscripts/tests/` | Bộ kiểm thử tự động trên Chrome headless + kiểm định EPUB bằng Python |
| `docs/` | Luồng xử lý ([docs/pipeline.md](docs/pipeline.md)), ghi chú từng site & tài liệu tham khảo |
| `crawlers/`, `aistudio/`, `epub/` | Quy trình cào raw/convert, đối chiếu sửa lỗi bằng Gemini, và xuất EPUB |
| `.agents/skills/userscript-bloat-audit/` | Skill kiểm toán độ phình code userscript (`audit_userscripts.py`) |

---

## Build & Kiểm thử (cho nhà phát triển)

Yêu cầu **Python 3.10+** và **Chrome/Edge** (để chạy kiểm thử trình duyệt headless):

```powershell
# Build tất cả userscript ra userscripts/dist/
python userscripts/tools/build.py

# Kiểm tra dist/*.user.js đã khớp src/ chưa
python userscripts/tools/build.py --check

# Chạy toàn bộ bộ test (Chrome headless + kiểm định ZIP/XML EPUB)
python userscripts/tests/run_tests.py

# Kiểm toán độ phình code, mã chết, trùng lặp và rủi ro RAM
python .agents/skills/userscript-bloat-audit/scripts/audit_userscripts.py
```

## Quy ước
- Tên file chương: 4 chữ số (`0001.txt`), thống nhất giữa `raw/`, `convert/`, `transcript/`, `edited/`.
- Không lưu API key Gemini hay dữ liệu bản quyền trong repo (`library/`, `vendor/`, `*.key`, `.env` đã được chặn trong `.gitignore`).
