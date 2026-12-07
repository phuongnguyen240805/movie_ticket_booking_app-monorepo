# Báo cáo triển khai Supabase/API migration

Ngày: 12/11/2026. Phạm vi: triển khai source/schema/công cụ và kiểm thử cục bộ. Theo yêu cầu người dùng, cấu hình Supabase project và chuyển dữ liệu/deploy thật để sau.

## Kết quả triển khai

Web và Expo mobile gọi shared HTTP client → Express API → PostgreSQL. Clerk giữ vai trò đăng nhập; Inngest và Stripe cùng truy cập nghiệp vụ qua PostgreSQL repository.

- API runtime không còn gọi Mongoose/Mongo models; chỉ exporter legacy dùng Mongo để lấy dữ liệu chuyển đổi.
- Schema SQL giữ ID gốc, quan hệ user/movie/show/booking và tiền USD theo đơn vị nhỏ nhất. Metadata/unknown fields giữ trong JSONB; timestamp dùng timestamptz.
- Có bảng lịch sử ghế, reservation chống trùng, favorites có version, event deduplication và transactional outbox.
- Giữ response V1 phục vụ web, bổ sung V2 cho API client/mobile. User/admin route có xác thực và phân quyền; không lấy userId/amount do client gửi làm nguồn tin cậy.
- Clerk user sync xử lý upsert, duplicate/out-of-order event và tombstone khi xóa. Favorites chuyển khỏi Clerk metadata sang PostgreSQL sau import.
- Inngest job, Stripe webhook, admin và catalog cùng dùng PostgreSQL repository. Sửa reminder query sai tên trường và notification handler sai event shape.
- Booking giữ ghế bằng transaction; idempotency key chống tạo lặp. Hold và checkout chung deadline 31 phút. Provider lỗi giữ pending/outbox; reconcile session trước khi nhả ghế.
- Payment webhook kiểm tra chữ ký, amount/currency/booking/session; replay không tạo thêm confirmation. Thanh toán muộn sau khi ghế đã cấp lại đi vào payment_review, không cấp vé trùng.
- Web services dùng client chung; mobile có Clerk hosted auth/SecureStore, vé/favorites/showtimes/booking online, SQLite cache cá nhân và chống ghi cache từ response cũ sau logout.
- Có migration runner, exporter Mongo/Clerk/Stripe và importer dry-run/transaction/resume với roundtrip verification.
- Chuẩn bị env PostgreSQL trống, Blueprint Render ở root, build Vercel monorepo và CI chạy PostgreSQL integration.

## Báo cáo từng phase

| Phase | Kết quả cục bộ | Kiểm chứng | Phần vận hành để sau |
|---|---|---|---|
| P0 inventory/contract | Đã kiểm kê route/payload/response và mọi reader/writer/job | Regression base/web; MIGRATION_API_INVENTORY.md | Backup/inventory nguồn thật |
| P1 schema | SQL migration, checksum history, runtime role, RLS/private schema | Migration chạy lại không tạo trùng; runtime không có DDL, anonymous không đọc schema | Áp dụng lên Supabase đã cấu hình |
| P2 data tools | Export, dry-run, transactional import và export đối soát | Fixture tiếng Việt/null/metadata/paid booking/favorites roundtrip đúng; import lại đúng; nguồn lỗi không ghi dở | Export/import dữ liệu thật và đối soát ngoại lệ |
| P3 API/Clerk/Inngest | Đã chuyển runtime khỏi Mongo | HTTP V1/V2, auth/ownership, favorite version, event sai thứ tự; handler user/reminder/notification với PostgreSQL | Clerk webhook và Inngest Cloud thực tế |
| P4 booking/payment | Transaction ghế, idempotency, outbox, reconcile và late-payment review | Hai request cùng ghế chỉ một thắng; payment lặp; expiry không nhả ghế paid; payment muộn không giành ghế mới; Stripe SDK/webhook HTTP local | Hosted checkout và hoàn tiền/review vận hành |
| P5 web/mobile | Client chung, Clerk mobile, personal API, SQLite cache | Token mới mỗi request, không tự retry mutation, response validation, cache logout/account switch; typecheck/web tests | Hosted auth/native callback và APK/IPA trên thiết bị |
| P6 deployment | Config/runbook chuẩn bị; entrypoint API thật chạy PostgreSQL local | Health/catalog/auth/Inngest endpoint từ entrypoint, smoke demo và build artifacts | Đổi repo Vercel/Render, Supabase URI, webhook URLs và cutover thật |

## Kiểm tra thực tế

| Lệnh/nhóm | Kết quả |
|---|---|
| pnpm install --frozen-lockfile | Đạt; máy này dùng virtual store cùng ổ cache + hardlink để tiết kiệm dung lượng |
| pnpm lint | Đạt, 0 lỗi; còn 4 cảnh báo hook dependency có trước thay đổi này |
| pnpm typecheck | Đạt cho packages/tests/mobile |
| pnpm test | 56 test đạt: 20 base/shared/cache + 36 web |
| pnpm test:postgres | 16 test đạt, PostgreSQL 18.6 thật cục bộ, UTF-8 và runtime role riêng |
| pnpm smoke:api | Đạt entrypoint demo, V1/V2 parity và chặn ghi |
| pnpm build:web | Đạt; còn cảnh báo chunk lớn của bundle ứng dụng |
| pnpm bundle:mobile | Đạt Hermes Android và iOS khi TEMP/TMP đặt trên D |

PostgreSQL test dùng fixture độc lập trong .tmp/, tự dừng/xóa DB sau test, không chạm DB người dùng. Hosted Clerk/SMTP/Inngest/Supabase không được gọi trong test. Stripe SDK chạy qua HTTP stand-in local và signature helper của SDK, không tạo giao dịch thật. Inngest handler được kiểm tra bằng step adapter cục bộ và repository thật; chưa phải kiểm chứng execution/retry trên Inngest Cloud.

## Sự cố môi trường đã xử lý

- Ban đầu C hết dung lượng, D khoảng 1 GB; dependency install ENOSPC và Docker không khởi động được.
- Theo yêu cầu tự dọn, đã dọn cache pnpm không dùng, runtime cache .previous/cài dở và Puppeteer binary cache không có tiến trình sử dụng. Không xóa source/env/DB/profile trình duyệt. Bộ cài VS Code đang khóa được giữ nguyên.
- Auto-review từng từ chối xóa cả thư mục tạm; đã bỏ thao tác đó, xác minh và chuyển sang cleanup cache hẹp hơn. Lần duyệt lệnh khác bị giới hạn sử dụng; đã chạy tiếp thành công sau yêu cầu continue.
- Cài dependencies qua hardlink với virtual store trên C để tránh copy binary lớn sang D; không commit đường dẫn riêng của máy vào .npmrc.
- Docker được thay bằng embedded PostgreSQL dev dependency. Lần initdb đầu dùng WIN1252 phát hiện lỗi tiếng Việt; chuyển UTF-8 và test roundtrip sau đó đạt.
- C lại đầy khi build Hermes; chuyển TEMP/TMP của lệnh test/build sang .tmp/build trên D. Không đổi TEMP/TMP toàn hệ thống.

## Những việc chưa tuyên bố hoàn thành

1. Chưa cấu hình/chạy migration trên Supabase thật hoặc nhập production data — người dùng chủ động để sau.
2. Chưa thay Git repository/domain/rewrite/webhook trên dịch vụ đang chạy. Rewrite Vercel giữ backend cũ tới khi API mới sẵn sàng.
3. Chưa kiểm chứng login Clerk/callback/checkout trên thiết bị; bundle không phải APK/IPA hoặc device test.
4. Chưa có favorites offline outbox nâng cao, automatic payment deep-link return, AI native hoặc Fastlane; đây là phần tiếp theo của kế hoạch tổng thể.
5. Email SMTP có khóa chống trùng nhưng vẫn có trường hợp mất acknowledgement sau khi nhà cung cấp đã nhận thư. Không cam kết exactly-once email. Late payment review cần người vận hành xử lý.
6. Test PostgreSQL local chạy 18.6; Supabase project/version, quyền và pooler thật cần xác minh khi cấu hình. Chưa có Postman CLI; bằng chứng HTTP local nêu trên là fixture test trong repository.

## Tiếp tục khi cấu hình Supabase

Làm theo docs/SUPABASE_SETUP.md: điền DATABASE_URL/MIGRATION_DATABASE_URL, chạy schema, cấp runtime role, dry-run/import/verify nếu có dữ liệu cũ, chạy API rồi kiểm tra hosted services trước cutover. Không cần tạo tài khoản Clerk/Inngest mới.
