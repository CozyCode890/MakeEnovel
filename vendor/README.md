# vendor

Tool kéo từ mạng về. Giữ nguyên, không sửa trực tiếp; muốn sửa thì chép sang `crawlers/` hoặc `userscripts/`.
Các thư mục con không đưa lên git; kéo lại bằng lệnh `git clone` bên dưới.

| Tool | Nguồn | Commit | Giấy phép | Dùng để |
|---|---|---|---|---|
| `metruyencv_downloader` | https://github.com/nguyentd01/metruyencv_downloader | `199c627` | MIT | Python. Mẫu để viết Tampermonkey script; lấy bản convert thô |
| `Shuka` | https://github.com/seizue/Shuka | `dec8624` | MIT | C# (.NET, Windows + Android). Cào 69shuba.com |

```
git clone https://github.com/nguyentd01/metruyencv_downloader.git
git clone https://github.com/seizue/Shuka.git
```

Lưu ý: `Shuka/installer_output/Shuka_Setup.exe` là file cài đặt có sẵn trong repo gốc, chưa kiểm, chưa chạy.
