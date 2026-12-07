# Tiến độ triển khai từ kế hoạch

**Cập nhật 12/11/2026:** đã triển khai PostgreSQL schema/repository, chuyển runtime API/Inngest/Stripe khỏi Mongo, shared HTTP client và Clerk mobile. Xem `SUPABASE_MIGRATION_EXECUTION_REPORT.md` cho kiểm chứng mới và phần production còn chờ cấu hình. Nội dung ngày 24/10 dưới đây là lịch sử bản base, không phải trạng thái runtime mới.

Ngày: 24/10/2026. Workspace mới: `D:/workspace/Movie_Ticket_Booking_App`.

## Đã triển khai

- pnpm workspace, một lockfile, 3 ứng dụng và 4 package dùng chung; chưa dùng Nx.
- Nhập source web/API hiện tại, giữ nguyên thư mục gốc và không copy env/secrets/Git lồng nhau.
- Web dùng `@movie/domain` cho bộ lọc; khai báo trực tiếp `prop-types`, `react-router` vốn đã được import trong code.
- API factory tách khỏi bootstrap dịch vụ; giữ routes V1, raw webhook trước JSON parser và thêm public V2 catalogue.
- Chế độ API demo opt-in, dùng fixture có nhãn demo; chặn booking/payment/admin và không chạy khi production.
- React Native/Expo entrypoint, Material 3, Dark Mode theo hệ thống và nút chuyển sáng/tối, tìm kiếm/danh sách/chi tiết từ catalogue.
- Domain thuần TypeScript; API client/contract riêng; SQLite repository đọc local-first, refresh theo vòng đời/kết nối, single-flight.
- Cache JSON giữ field bổ sung/null/nested array; cập nhật snapshot và timestamp trong transaction; schema version chặn downgrade.
- Kiểm tra boundary bằng AST, API HTTP contract, SQLite file-backed integration, migration snapshot verifier.
- GitHub Actions kiểm tra và xuất artifact web/mobile bundle. Chưa phải pipeline Fastlane release.

## Kết quả kiểm tra trên máy

| Kiểm tra | Kết quả |
|---|---|
| `pnpm typecheck` | Đạt cho shared packages, tests, mobile |
| `pnpm lint` | Không lỗi; 4 cảnh báo dependency hook tồn tại trong source web cũ |
| `pnpm test` | 50 test đạt: 14 base + 36 web |
| `pnpm build:web` | Đạt |
| `pnpm bundle:mobile` | Đạt; Metro/Hermes bundle Android và iOS |
| `pnpm smoke:api` | Đạt từ entrypoint thật ở chế độ demo: health, V1/V2 cùng dữ liệu, chặn thao tác ghi |
| `pnpm peers check` | Không còn peer dependency mismatch |
| `pnpm install --frozen-lockfile --prefer-offline` | Đạt với lockfile hiện tại |

Các test SQLite dùng SQLite thật qua Node driver và file tạm, không mock lưu trữ; chưa chạy lại chính các kịch bản trên native expo-sqlite bằng thiết bị.

## Chưa triển khai / chưa xác nhận

- Chưa có migration DB thật hoặc schema PostgreSQL nghiệp vụ; chưa đổi Mongo thành Supabase.
- Chưa có dữ liệu thật để đối soát. Verifier chỉ chứng minh phát hiện sai lệch trên fixture kiểm thử.
- Chưa có auth mobile, đồng bộ favorites/outbox, tickets, giữ ghế, checkout mobile hoặc AI native/streaming.
- Poster vẫn là URL remote; chưa có filesystem media cache. Offline hiện bảo đảm metadata đã tải.
- Chưa refactor toàn bộ legacy web/API sang Clean Architecture.
- Chưa build/cài APK/IPA, test tương tác trên thiết bị, đo 60fps hoặc ký release Fastlane.
- Việc nhập lịch sử Git và remote monorepo được ghi riêng tại `GIT_HISTORY.md`; chưa thay deployment Vercel/Render.

## Các mốc tiếp theo

1. P0/P1: inventory Mongo + Clerk, backup, schema và import thử trên Supabase staging; chạy roundtrip verifier.
2. P2: chuyển toàn bộ repository/writer/jobs/webhook sang PostgreSQL, serializer V1, contract/concurrency/auth tests.
3. P3/P4 mở rộng: auth mobile, detail/showtime API, tickets cache và media cache.
4. P5: favorites có version, outbox idempotent, xử lý conflict; booking/checkout online.
5. P6: kiểm thử thiết bị, rehearsal/cutover, cập nhật deployment.
6. AI thực sự, performance và Fastlane theo proposal trước bảo vệ.

Root README có lệnh chạy và cấu hình môi trường. Kế hoạch gốc trong cùng thư mục đã được cập nhật phần tổ chức monorepo; các mục database còn là kế hoạch, không phải trạng thái đã hoàn thành.
