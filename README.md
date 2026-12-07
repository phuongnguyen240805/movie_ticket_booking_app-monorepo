# Movie Booking — pnpm monorepo

Hướng dẫn từng bước cho lần chạy đầu: [Lấy cấu hình Supabase và chạy API, web, Expo trên dev](docs/HUONG_DAN_CHAY_DEV.md).

**Cập nhật 12/11/2026:** API thật đã chuyển sang PostgreSQL/Supabase; Clerk và Inngest được giữ lại, mobile có đăng nhập và gọi API cá nhân. Supabase thật chưa được cấu hình/deploy. Bắt đầu từ [SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md); xem [báo cáo từng phase](docs/SUPABASE_MIGRATION_EXECUTION_REPORT.md). Các mô tả base dưới đây phản ánh giai đoạn nhập source ban đầu.

Base được xây từ source React/Vite và Express hiện tại, thêm React Native/Expo và SQLite. Các thư mục source cũ ở ngoài workspace được giữ nguyên. Chưa di chuyển MongoDB, thay auth hoặc triển khai lên dịch vụ đang chạy.

## Yêu cầu và cài đặt

- Node 24.19.x và pnpm 11.22.0 (pin trong `packageManager`).
- Chạy `pnpm install --frozen-lockfile` tại root. Chỉ có một `pnpm-lock.yaml`; không chạy npm install trong các app.
- Web/API pin direct dependency theo lockfile gốc để giảm thay đổi khi nhập workspace; React/React DOM web được cập nhật bản vá 19.1.4 để đáp ứng peer của Clerk. Dependency transitive được pnpm giải lại và khóa trong lockfile mới; OpenTelemetry API pin 1.9.0 phù hợp SDK cũ của backend.

```text
apps/web       React/Vite; UI và URL hiện tại
apps/api       Express; API cũ + GET /api/v2/catalog/snapshot
apps/mobile    Expo; catalogue + chi tiết từ cache; Material 3 Light/Dark
packages/domain         Entity, repository interface, use case, filter dùng chung
packages/contracts      Kiểm tra response trước khi lưu
packages/api-client     HTTP client không phụ thuộc React
packages/design-tokens  Giá trị giao diện dùng chung
scripts                 Kiểm tra kiến trúc, đối soát snapshot migration
supabase                Trạng thái và hướng triển khai migration
docs                    Kế hoạch và kết quả kiểm chứng
```

## Chạy local

Mỗi lệnh chạy trong một terminal riêng tại root:

```sh
pnpm dev:demo
pnpm dev:web
pnpm dev:mobile
```

API demo ở `http://localhost:3000`, chỉ có catalogue fixture, thông báo source demo. Không hỗ trợ đăng nhập, đặt vé, thanh toán hoặc quản trị. Nếu `NODE_ENV=production`, server từ chối demo mode. Web vẫn cần Clerk publishable key hợp lệ để khởi tạo app hiện tại; demo API không giả lập Clerk.

Copy `apps/web/.env.example` thành `apps/web/.env`; điền public key Clerk, để `VITE_BASE_URL=` trống và `API_PROXY_TARGET=http://localhost:3000` khi dev. Khi build/deploy production, đặt `VITE_BASE_URL=https://<domain-api-monorepo>` trong environment của nơi build, không thêm `/api`. Web production gọi trực tiếp URL này; backend cần `CORS_ORIGIN` đúng domain web. Không còn rewrite tới backend cũ. Đổi env Vite cần build/deploy lại.

Copy `apps/mobile/.env.example` thành `apps/mobile/.env`, đặt `EXPO_PUBLIC_API_URL`:

- Android emulator: `http://10.0.2.2:3000`.
- Điện thoại thật: `http://<IP-LAN-của-máy>:3000`, cùng mạng và cho phép cổng 3000 qua firewall.
- API thật: HTTPS URL của deployment có endpoint V2 mới. Backend cũ chưa deploy code này sẽ trả 404 cho V2.

Không tự dùng backend remote làm fallback nếu cấu hình local lỗi. Biến `EXPO_PUBLIC_*` là public; không điền secrets.

Để chạy API thật, điền `DATABASE_URL` và các cấu hình Clerk/Stripe/TMDB/mail/Inngest trong `apps/api/.env`, áp dụng schema bằng `MIGRATION_DATABASE_URL` theo `docs/SUPABASE_SETUP.md`, rồi `pnpm dev:api`. Không bật `DATA_SOURCE=demo`. API V1 giữ response tương thích; V2 dùng cùng PostgreSQL catalogue. `MONGODB_URI` chỉ còn phục vụ exporter dữ liệu cũ.

## Offline mobile

Mobile đọc cache trước, refresh qua API rồi thay snapshot SQLite bằng transaction. Refresh khi mở app, quay lại foreground, có mạng trở lại hoặc kéo làm mới. Nếu mạng/API lỗi, cache không bị xóa. Kiểm tra schema version để không ghi đè DB từ app mới hơn.

Bản base chỉ cache thông tin phim trong catalogue và mô tả đi kèm; chưa có sync favorites, tickets, booking hay media file cache. Poster đang dùng URL nên chưa bảo đảm ảnh offline. Không có đăng nhập mobile hoặc thao tác tài chính giả. Chi tiết đầy đủ, lịch chiếu và những tính năng đó được triển khai theo các mốc tiếp theo.

## Kiểm thử

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm smoke:api
pnpm build:web
pnpm bundle:mobile
# hoặc tất cả:
pnpm check
```

- Base tests gọi Express qua HTTP thật và dùng SQLite file thật qua Node `node:sqlite`: persist/reopen, mất mạng, transaction rollback, dữ liệu JSON, concurrent refresh, schema version.
- Web giữ bộ test Vitest hiện có; bộ lọc phim được chuyển vào package dùng chung.
- Checker dùng TypeScript AST kiểm tra import Domain/mobile, gồm import/export/dynamic import/require dạng literal. Đây chưa phải kiểm chứng kiến trúc toàn bộ legacy web/API.
- Export Expo kiểm tra Metro bundle Android/iOS; không đồng nghĩa APK/IPA, test UI trên thiết bị hay xác nhận 60fps.
- CI chạy cùng `pnpm check`, upload web/mobile bundle; chưa thay thế Fastlane ký số release.

Checklist thủ công trên thiết bị: tải catalogue → tắt mạng → force close → mở lại → đọc dữ liệu đã lưu → bật mạng → refresh. Kiểm tra sáng/tối, cỡ chữ, back navigation và lỗi cấu hình. Cần chạy riêng trên thiết bị; test Node SQLite không thay thế native driver/device test.

## Deployment và Git

Repository chính dùng nhánh `main`, remote đích là `https://github.com/phuongnguyen240805/movie_ticket_booking_app-monorepo.git`. Lịch sử nhánh main của cả frontend/backend được ghép vào monorepo, không squash và giữ nguyên mã commit/tác giả gốc. Các commit tích hợp chuyển source về `apps/web`, `apps/api`, sau đó áp dụng bản workspace hiện tại. Xem `docs/GIT_HISTORY.md` để tra nguồn và cách kiểm chứng.

Hai repository/thư mục gốc được giữ nguyên. Không tiếp tục phát triển đồng thời hai bản sau khi quyết định chuyển workspace chính. Việc giữ lịch sử không đồng nghĩa toàn bộ UI mới ở repo nguồn đã được đồng bộ vào bản workspace; code tại commit tích hợp là snapshot monorepo đang được phát triển.

Vercel: root `apps/web`, install từ workspace root (`pnpm install --frozen-lockfile`), build `pnpm --filter @movie/web build`, output `apps/web/dist` nếu chạy build từ root; cấu hình theo root directory thực tế của deployment. Bật quyền đọc file ngoài root app để truy cập package chung.

Render: dùng `render.yaml` tại root workspace, install pnpm từ `packageManager`; build `pnpm install --frozen-lockfile`, start `pnpm --filter @movie/api start`, health `/api/health`. Migration/import thực hiện riêng trước khi mở writer mới.

## Lộ trình sau base

Xem `docs/IMPLEMENTATION_STATUS.md` và `docs/WEB_MOBILE_SUPABASE_OFFLINE_PLAN_VI.md`. Thứ tự: inventory/schema/import thử → adapter PostgreSQL toàn hệ thống → hợp đồng V1 và đối soát dữ liệu → mobile auth/favorites/tickets/outbox → booking concurrency/payment → cutover → AI/Fastlane/performance. Không đánh dấu năm tiêu chuẩn đã hoàn thành chỉ vì base build được.
