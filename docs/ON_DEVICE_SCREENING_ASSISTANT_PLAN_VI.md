# Trợ lý on-device chọn suất chiếu và ghế

**Trạng thái:** Giai đoạn 1 (cache offline), giai đoạn 2 (phân tích TypeScript và hỗ trợ nạp artifact intent đã huấn luyện), giai đoạn 3 (cá nhân hóa cục bộ), giai đoạn 4 (xác minh lịch/ghế trước đặt) và tooling giai đoạn 5 đã có. Artifact hiện là `untrained`; chưa có bộ dữ liệu human để huấn luyện hoặc test held-out, và chưa đo trên điện thoại thật.

## Mục tiêu sản phẩm

Giúp khách mô tả nhu cầu bằng tiếng Việt, ví dụ “tối nay sau 7 giờ, đi hai người, ngồi giữa”, rồi nhận một số lựa chọn phim/suất chiếu và ghế liền nhau. Trợ lý giải thích vì sao lựa chọn phù hợp và chuyển người dùng sang thanh toán sau khi họ xác nhận.

## Ranh giới an toàn và dữ liệu

- API là nguồn đúng cho phim, suất chiếu, giá, tình trạng ghế, tài khoản, giữ chỗ và thanh toán.
- Thiết bị tải lịch chiếu/trạng thái ghế mới nhất rồi lọc, xếp hạng và đề xuất ghế cục bộ. Không gửi câu mô tả hay hồ sơ gu xem tới dịch vụ AI ngoài.
- Tình trạng ghế có thể đổi ngay sau khi tải. Server phải kiểm tra lại nguyên tử khi tạo booking; nếu ghế vừa bị người khác lấy, báo lỗi và tải đề xuất mới.
- AI không tự tạo booking, giữ ghế, xác nhận thanh toán hay đọc booking history. Khách phải đăng nhập để đặt; guest vẫn được xem đề xuất.
- Nếu API/mạng không khả dụng, không giả vờ rằng ghế còn trống. Có thể giải thích rằng cần kết nối để lấy suất và ghế trực tiếp.

## Luồng người dùng

1. Mở tab **Gợi ý** và nhập phim/thể loại, ngày hoặc khung giờ, ngân sách, số vé và vị trí ghế.
2. Mobile phân tích yêu cầu tại chỗ; gọi API lấy suất của các phim ứng viên và tình trạng ghế của các suất phù hợp.
3. Bộ xếp hạng trên thiết bị đánh giá các điều kiện, tìm nhóm ghế liền nhau và đưa ra tối đa năm gợi ý có lý do.
4. Người dùng chọn gợi ý. Nếu chưa đăng nhập, yêu cầu đăng nhập trước khi tiếp tục đặt.
5. Hiển thị checkout Stripe bằng luồng booking hiện có. API là nơi quyết định cuối cùng về ghế và tiền; quay về ứng dụng để cập nhật vé.

## Lộ trình triển khai

### Giai đoạn 1 — Cache offline (đã triển khai)

- Lưu lịch chiếu, giá, sơ đồ ghế và trạng thái ghế mới nhất trên SQLite của thiết bị; dữ liệu danh mục phim tiếp tục dùng cache hiện có.
- Hiện tuổi dữ liệu; cảnh báo lịch quá 24 giờ và ghế quá 5 phút là chưa xác minh; ẩn suất đã qua.
- Ngoại tuyến chỉ xem/gợi ý, không tạo booking hay mở checkout. Có mạng thì đồng bộ lịch và ghế qua API hiện có.

### Giai đoạn 2 — Hiểu câu tiếng Việt trên thiết bị (đã triển khai bản đầu)

- Suy luận intent thuần TypeScript: có thể đọc artifact TF-IDF ký tự + Logistic Regression xuất JSON; nếu chưa có artifact human hợp lệ thì dùng prototype hiện tại và quy tắc dự phòng. Không dùng LLM, native runtime hay API AI ngoài.
- Bộ trích xuất slot xử lý thể loại (kể cả thể loại bị phủ định), vị trí ghế, khung giờ, câu có/không dấu và một số lỗi gõ. Quy tắc cụ thể vẫn ưu tiên tên phim, ngày, giờ, số vé và ngân sách.
- Độ tin cậy thấp hoặc không có ứng viên sẽ hỏi rõ thay vì tự đoán. Câu ví dụ nhúng trong classifier là dữ liệu tổng hợp, không được tính là dữ liệu người thật.
- Đây là mô hình gọn dựa trên ví dụ, chưa có tập train/test người thật hoặc số đo độ chính xác/độ trễ trên điện thoại.

### Giai đoạn 3 — Cá nhân hóa riêng tư (đã triển khai)

- Người dùng chủ động đánh giá phim và gợi ý suất/ghế là hợp hoặc không hợp; phản hồi lưu trong SQLite riêng trên thiết bị.
- Xếp hạng dùng phản hồi để điều chỉnh ưu tiên phim/thể loại, khung giờ và khu vực ghế; nếu khu ghế ưu tiên hết chỗ thì tìm nhóm ghế còn trống khác.
- Có nút xóa hồ sơ. Không đọc booking history, không đồng bộ hồ sơ lên server và không gửi sở thích cho dịch vụ AI ngoài.

### Giai đoạn 4 — Đồng bộ và xác minh trước khi đặt (đã triển khai)

- Có mạng thì tải lại lịch và ghế ngay trước khi tạo booking. Suất không còn hoặc giờ/giá thay đổi sẽ dừng lại và yêu cầu người dùng xem/xác nhận lại.
- Nếu ghế vừa bán, đề xuất một nhóm ghế liền nhau khác và yêu cầu người dùng bấm xác nhận lần nữa; không tự đổi ghế rồi đặt.
- Chỉ tiếp tục sau khi máy chủ xác minh ghế/giá; giữ nguyên luồng đăng nhập, booking và Stripe hiện tại.

### Giai đoạn 5 — Đánh giá và demo

- Có schema JSONL v1 tại `docs/assistant-utterance-v1.schema.json`, validator kiểm tra nhãn/duplicate/group split, và pipeline huấn luyện n-gram ký tự + Logistic Regression ngoài thiết bị, xuất artifact JSON cho TypeScript.
- Test/evaluator so sánh rules/model/hybrid; báo precision/recall/F1 theo intent/slot, confusion matrix, tỷ lệ cần làm rõ, host latency và kích thước source. Dữ liệu tổng hợp được đánh dấu riêng.
- Artifact trong app hiện là placeholder chưa train; runtime chỉ chấp nhận artifact gắn nguồn human, artifact synthetic không được dùng làm model production.
- Chưa có 150 câu test human, chưa đo trên điện thoại thật và chưa có model artifact để xác nhận F1 từ 0,85, p95 dưới 50 ms hoặc trọng số dưới 2 MB.
- Hướng dẫn train/evaluation và kịch bản demo online/mạng yếu/offline nằm trong `docs/ON_DEVICE_ASSISTANT_EVALUATION_VI.md`.

## Tiêu chí nghiệm thu

- Yêu cầu về số vé không vượt giới hạn đặt hiện tại (5); gợi ý ghế thuộc cùng một suất, còn trống tại thời điểm truy vấn và liền nhau theo sơ đồ rạp.
- Lọc đúng phim/suất/giờ/ngân sách khi tiêu chí được nhận diện; nếu không hiểu điều kiện thì hỏi lại hoặc bỏ qua điều kiện đó, không bịa kết quả.
- Gợi ý nêu rõ giờ, tổng giá theo dữ liệu suất chiếu, ghế, và lý do xếp hạng.
- Guest không thể đặt; tài khoản đã đăng nhập có thể đi qua Stripe và trở về màn hình vé.
- `SEAT_TAKEN` hoặc dữ liệu cũ không tạo booking sai; thông báo cho người dùng và cho phép tải lại.
- Không có request AI bên ngoài chứa câu hỏi hay sở thích cá nhân.
- Có empty/error/loading state; mạng lỗi không để spinner vô hạn hoặc hiển thị ghế trống giả.

## Công việc hiện tại

- Giai đoạn 1 đến 5 có code/tooling; còn thiếu dữ liệu train/validation/test human đã ẩn danh và kiểm thử trên điện thoại/API thật.
- Khi có train + validation human, chạy `scripts/train-assistant-intent.py`; artifact sẽ được nạp bởi TypeScript runtime. Tập test phải giữ riêng và chỉ dùng evaluator.
- Chưa thể tuyên bố chất lượng đại diện trước khi có test held-out human và phép đo điện thoại thật.

## Tệp tích hợp chính

- `apps/mobile/src/presentation/AssistantScreen.tsx`
- `apps/mobile/src/presentation/screeningAssistant.ts`
- `apps/mobile/src/presentation/screeningLanguageModel.ts`
- `apps/mobile/src/data/local/assistantFeedbackStore.ts`
- `apps/mobile/src/app/MovieApp.tsx`
- `packages/api-client/src/index.ts` (các endpoint đã tồn tại)
- `apps/api/src/repositories/postgres.js` (kiểm tra ghế nguyên tử khi reserve)
