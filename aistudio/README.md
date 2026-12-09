# aistudio

Ghép bản raw, convert, transcript của cùng một chương rồi gửi lên Gemini để đối chiếu và sửa.

| File (dự kiến) | Việc |
|---|---|
| `align.py` | Ghép chương theo số `NNNN` trong `library/<truyện>/` |
| `client.py` | Gọi Gemini, xoay vòng key, theo dõi hạn mức (học từ Guzz) |
| `run.py` | Chạy một chương hoặc cả khoảng chương, chạy tiếp từ chỗ dừng |
| `prompts/` | Prompt đối chiếu, làm mượt, bảng tên riêng |

API key để ở `%LOCALAPPDATA%\MakeEnovel\`, không để trong repo.
