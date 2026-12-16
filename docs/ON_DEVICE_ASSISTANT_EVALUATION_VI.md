# Đánh giá trợ lý on-device

## Tình trạng hiện tại

`tests/assistant-eval-synthetic.jsonl` là bộ kiểm tra **tổng hợp do nhóm phát triển viết**, không phải câu của người dùng. Nó chỉ giúp phát hiện lỗi hồi quy; không được tính vào mốc 150 câu test người thật. Corpus ví dụ nhúng trong `screeningLanguageModel.ts` cũng là dữ liệu tổng hợp dùng làm prototype cho bộ phân loại n-gram. Đây chưa phải mô hình được huấn luyện từ một tập dữ liệu đại diện.

Lần chạy smoke hiện tại trên 20 câu tổng hợp: đường kết hợp đạt micro F1 khoảng **0,964**, macro F1 intent **0,889**, intent micro F1 **0,95**, thể loại F1 **0,944**. F1 theo lớp intent: tìm suất **1,00**, gợi ý phim **0,889**, tìm ghế **1,00**, chưa rõ **0,667**. Đây là số liệu trên dữ liệu nhỏ do nhóm tự viết, không phải kết quả held-out người thật và không xác nhận mục tiêu chất lượng. Thời gian host trong lần chạy này trung bình khoảng **0,19 ms**, p95 **0,25 ms**; không phải phép đo trên điện thoại.

Evaluator `tests/assistant-evaluation.test.ts` chạy riêng ba đường: quy tắc, phân loại n-gram hiện có và kết hợp parser. Báo cáo precision/recall/F1 cho intent, thể loại gồm cả thể loại bị loại trừ, khu vực ghế, khung giờ, ngày, giờ bắt đầu và số vé; intent còn có F1 từng lớp. Bộ kiểm tra xác nhận mỗi câu test là duy nhất, mang nhãn `split: "test"`, đúng nguồn, và không trùng câu với corpus prototype hiện tại.

Schema dữ liệu version 1 ở `docs/assistant-utterance-v1.schema.json`. Công cụ `scripts/validate-assistant-dataset.py` kiểm tra nhãn, định dạng ngày, câu trùng sau chuẩn hóa và `groupId` không rò qua các split. `groupId` phải là mã ẩn danh/cụm paraphrase, không chứa thông tin định danh.

Chạy bằng PowerShell từ thư mục gốc:

```powershell
pnpm test:assistant-eval
```

Kết quả mặc định là dữ liệu tổng hợp và phải được đọc như smoke evaluation. Thời gian in ra khi chạy trên máy phát triển là benchmark máy chủ/host, không đại diện cho điện thoại. Kích thước file TypeScript chỉ là kích thước mã nguồn, không phải kích thước trọng số đã biên dịch. Classifier hiện không có file trọng số riêng.

## Thêm tập test người thật

Thu thập câu tiếng Việt tự nguyện, đã ẩn danh, không chứa thông tin tài khoản/thanh toán. Gán `groupId` giống nhau cho các biến thể/câu paraphrase gần nhau và đặt cả nhóm vào cùng split. Không đưa câu test vào corpus train hoặc dùng để tinh chỉnh rồi báo lại cùng một kết quả. Mỗi dòng JSONL theo schema:

```json
{"schemaVersion":1,"utteranceId":"u-001","groupId":"g-001","source":"human","split":"test","text":"Tìm hai ghế giữa cho phim hành động tối nay","intent":"find_screening","movieTitle":null,"genres":["action"],"excludedGenres":[],"seatZone":"middle","timeWindow":"evening","day":"today","specificDate":null,"hourFrom":null,"partySize":2,"budget":null}
```

Nhãn được phép: `intent` là `find_screening`, `recommend_movie`, `find_seats`, `unknown`; `seatZone` là `front`, `middle`, `back`, `any`; `timeWindow` là `morning`, `afternoon`, `evening`, `late`, hoặc `null`; `day` là `today`, `tomorrow`, `weekend`, hoặc `null`. Slot không được nói trong câu phải gán `null` (riêng `seatZone` không yêu cầu thì `any`). `genres` và `excludedGenres` dùng tên thể loại chuẩn hóa như `science fiction`. `specificDate` dùng `YYYY-MM-DD` khi câu nêu ngày cụ thể; `budget` cùng đơn vị với giá vé.

```powershell
$env:ASSISTANT_EVAL_DATASET = 'D:\duong-dan\human-heldout.jsonl'
pnpm test:assistant-eval
```

Evaluator sẽ báo `incomplete` nếu số câu người thật dưới 150. Giữ nguyên bản dữ liệu gốc, ghi cách tuyển mẫu và việc gán nhãn; không tạo câu bằng AI để bù số lượng. Câu tổng hợp phải để `source: "synthetic"`, chạy và báo riêng.

### Huấn luyện intent và xuất trọng số

Pipeline dùng scikit-learn trên máy phát triển để huấn luyện TF-IDF n-gram ký tự + Logistic Regression; ứng dụng mobile chỉ chạy phép vector hóa và phân lớp TypeScript. Nó giữ slot ngày/giờ/số vé/tên phim ở quy tắc hiện có. Test set không được truyền vào lệnh train.

```powershell
python -m pip install -r scripts/assistant-ai-requirements.txt
python scripts/validate-assistant-dataset.py .\data\train.jsonl .\data\validation.jsonl .\data\test.jsonl
python scripts/train-assistant-intent.py --train .\data\train.jsonl --validation .\data\validation.jsonl --output .\apps\mobile\src\presentation\assistant-intent-model.json
```

Trainer chỉ chấp nhận file train và validation tách riêng; nguồn phải là human trừ khi bật cờ `--allow-synthetic` để thử nghiệm prototype. Model sinh từ nguồn tổng hợp được gắn nhãn `synthetic` và mobile chủ động không sử dụng. Artifact human phải có đủ bốn intent và được xuất kèm validation metric, ngưỡng confidence, kích thước và SHA-256. Sau khi xuất, chạy lại typecheck/test và đánh giá riêng bằng test held-out. Không dùng validation metric làm test metric.

Trọng số hiện trong repository là placeholder `untrained`; chưa có dữ liệu human nên chưa có artifact model đã huấn luyện để tích hợp. Khi artifact không hợp lệ hoặc chưa được huấn luyện, mobile hiển thị chế độ prototype/quy tắc và tiếp tục fallback cục bộ.

## Đo trên điện thoại thật

Mở tab **Gợi ý**, gửi nhiều câu đại diện và ghi `model … ms` cùng `kết hợp … ms` đang hiển thị trên màn hình. Lặp lại sau khi làm nóng ứng dụng; ghi model điện thoại, phiên bản OS, phiên bản Expo/JS engine, số lần chạy và median/p95. Không dùng thời gian từ Vitest/PC làm kết quả điện thoại. Mục tiêu dưới 50 ms cần được xác nhận trên thiết bị thật.

## Kịch bản demo

1. **Có mạng:** đồng bộ lịch và ghế; hỏi “Tối nay, hai ghế giữa”; xem thời điểm cập nhật và gợi ý; chọn xác minh lại để tiếp tục luồng booking hiện có. Máy chủ vẫn xác nhận ghế/giá.
2. **Mạng yếu:** đồng bộ trước, bật mạng chập chờn; tìm từ cache. Gợi ý ghế cũ phải ghi “chưa xác minh”; thao tác đặt tải lại ghế và dừng nếu không xác nhận được.
3. **Mất mạng:** tắt mạng sau khi đồng bộ; tìm lịch đã lưu và xem tuổi dữ liệu. Không được tạo booking, giữ ghế hay mở checkout khi offline.

Trợ lý còn trả lời cục bộ theo mẫu cho nội dung giới thiệu, thời lượng, điểm, thể loại và diễn viên khi các trường đó có sẵn trong catalog đã tải; thiếu trường thì nói chưa có dữ liệu. Hướng dẫn đặt vé là câu trả lời tĩnh. Đây không phải khả năng sinh văn bản tự do và evaluator hiện chưa đo độ hữu ích của câu trả lời, nên cần đánh giá riêng với người dùng.

## Tiêu chí chưa được chứng minh

Mốc F1 tổng thể từ 0,85, latency dưới 50 ms và trọng số dưới 2 MB chưa thể xác nhận bằng fixture tổng hợp/host. Cần tối thiểu 150 câu test người thật và phép đo trên thiết bị thật. Do classifier là TypeScript n-gram không có file trọng số riêng, không thể coi kích thước source là trọng số mô hình.
