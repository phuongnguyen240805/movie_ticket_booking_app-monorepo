# Chạy monorepo với PostgreSQL trên Supabase

Nếu setup lần đầu, xem [hướng dẫn dev từng bước](HUONG_DAN_CHAY_DEV.md): lấy hai URI, tạo runtime login, cấu hình ba env và khởi động API/web/Expo.

## Lệnh từ root workspace

Yêu cầu Node 24.19.x, pnpm 11.22.0. Chạy `pnpm install --frozen-lockfile` lần đầu.

| Lệnh | Mục đích |
|---|---|
| `pnpm dev` | Chạy API + web song song |
| `pnpm dev:all` | Chạy API + web + Expo song song |
| `pnpm dev:api`, `pnpm dev:web`, `pnpm dev:mobile` | Chạy từng app trong terminal riêng |
| `pnpm dev:mobile:go` | Mở Expo chế độ Expo Go; vẫn cần app Expo Go tương thích SDK |
| `pnpm dev:mobile:clear` | Khởi động Expo và xóa Metro cache |
| `pnpm dev:demo` | API catalog fixture; không có booking/payment |
| `pnpm db:status` | Đọc trạng thái migration/checksum, không tạo bảng hay sửa DB |
| `pnpm db:migrate` | Áp dụng các migration SQL chưa chạy bằng MIGRATION_DATABASE_URL |
| `pnpm db:import:check migration-data/source.json` | Kiểm tra snapshot nguồn; không kết nối DB |
| `pnpm db:import migration-data/source.json` | Import transactional và kiểm tra roundtrip |
| `pnpm db:export migration-data/roundtrip.json` | Export PostgreSQL; không ghi đè file có sẵn |
| `pnpm db:export-source migration-data/source.json` | Export legacy Mongo/Clerk/Stripe |
| `pnpm db:verify migration-data/source.json migration-data/roundtrip.json` | Đối soát snapshot |
| `pnpm build` | Kiểm tra cú pháp API + build web + xuất JS/Hermes mobile |
| `pnpm build:api`, `pnpm build:web`, `pnpm bundle:mobile` | Build từng phần; API JavaScript chạy trực tiếp, không có dist compile |
| `pnpm preview:web` | Xem web đã build; không tự chạy API/proxy dev, không dùng thay production server |
| `pnpm start` hoặc `pnpm start:api` | Chạy API không watch; không tự migration hoặc bật NODE_ENV=production |
| `pnpm mobile:android`, `pnpm mobile:ios` | Build/run native; cần Android toolchain hoặc macOS/Xcode tương ứng |
| `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:postgres` | Các nhóm kiểm tra |
| `pnpm check` | Toàn bộ kiểm tra + build web/mobile |

Đường dẫn file truyền vào lệnh import/export tính từ terminal gọi lệnh (root trong ví dụ). Các lệnh bên dưới dùng filter cũng áp dụng quy tắc này. Không có lệnh reset/drop/rollback tự động để tránh xóa dữ liệu ngoài ý muốn. Mobile bundle không phải APK/IPA đã ký.

## Lấy MIGRATION_DATABASE_URL

Vào Supabase Dashboard → chọn project → **Connect** → chọn **URI / Direct connection**, copy connection string PostgreSQL và thay placeholder password bằng database password. Nếu mạng máy không hỗ trợ IPv6, chọn **Session pooler** (cổng 5432) trong cùng hộp thoại. Không chọn Transaction pooler cho migration. Mật khẩu có ký tự đặc biệt phải được percent-encode trong URI.

```dotenv
MIGRATION_DATABASE_URL="postgresql://postgres:<URL_ENCODED_PASSWORD>@db.<PROJECT_REF>.supabase.co:5432/postgres"
```

Đây là tên biến do dự án quy định, không phải key riêng được Supabase sinh ra. Không dùng anon/publishable/service_role API key hoặc password đăng nhập tài khoản Supabase thay database password. URI migration có quyền DDL; DATABASE_URL runtime dùng login quyền thấp hơn. Giữ cả hai ở apps/api/.env, không đưa vào web/mobile hoặc Git.

Sau khi điền env: `pnpm db:status` → `pnpm db:migrate` → `pnpm db:status` → cấp runtime role theo mục bên dưới → `pnpm dev`. Migration không tự tạo login/mật khẩu runtime.

Mã nguồn runtime đã chuyển sang PostgreSQL. Supabase project/connection string do người dùng cấu hình sau. Các lệnh dưới đây chạy từ workspace root trừ SQL trong Supabase.

## 1. Env

Điền riêng trong `apps/api/.env`:

```dotenv
DATABASE_URL=<URI của login runtime PostgreSQL>
MIGRATION_DATABASE_URL=<URI của owner có quyền DDL>
DB_POOL_MAX=5
WEB_APP_URL=http://localhost:5173
CORS_ORIGIN=http://localhost:5173
```

Giữ Clerk, Inngest, Stripe, TMDB và SMTP hiện có. Không đưa URI database vào `VITE_*` hoặc `EXPO_PUBLIC_*`. `MONGODB_URI` chỉ dùng khi export dữ liệu cũ, không được API runtime đọc.

- Express chạy lâu dài: dùng direct URI nếu mạng hỗ trợ hoặc session pooler trong mục Connect của Supabase.
- Runtime và migration dùng login khác nhau. Không dùng owner/BYPASSRLS cho API.
- Driver giữ TLS certificate verification cho remote. Nếu cần CA của project, điền PEM vào `DB_CA_CERT` (có thể dùng `\n`). Không đặt rejectUnauthorized:false.
- Nếu dùng transaction pooler, không bật named prepared statements. Repository hiện dùng query có tham số nhưng không đặt tên prepared statement.

## 2. Tạo schema và cấp quyền runtime

Chạy migration bằng owner:

```sh
pnpm --filter @movie/api db:migrate
```

Schema nằm ở `cinema`, không ở exposed `public`. Migration tạo `movie_app` NOLOGIN, có DML và RLS policy trong schema này, không có DDL. Tạo login runtime riêng bằng công cụ quản trị Supabase rồi cấp membership:

```sql
GRANT movie_app TO your_runtime_login;
```

Thay `your_runtime_login` bằng login đã tạo, cấp quyền CONNECT database nếu cấu hình của bạn yêu cầu. Mật khẩu chỉ cấu hình qua công cụ quản trị/env riêng. Với pooler, dùng định dạng username mà Supabase cung cấp cho role/project; không tự đoán URI.

Không thêm `cinema` vào exposed schemas và không cấp schema usage cho anon/authenticated. Test cục bộ đã kiểm tra runtime không có DDL và anonymous không đọc được schema. Supabase thật cần kiểm tra lại quyền sau khi cấu hình.

`db:migrate` dùng migration history có checksum riêng `public.movie_schema_migrations`, có advisory lock và transaction. Không chỉnh một migration đã áp dụng. Trong đợt này dùng duy nhất runner này cho thư mục `supabase/migrations`; không đồng thời chạy cùng SQL qua Dashboard hoặc `supabase db push` rồi giả định hai migration histories tự khớp nhau.

## 3. Chuyển dữ liệu cũ nếu cần bảo toàn

Dừng writer/job theo kế hoạch cutover trước snapshot cuối. Không chạy export/import vào production tự động khi start API.

```sh
mkdir migration-data
pnpm db:export-source migration-data/source.json
pnpm db:import:check migration-data/source.json
pnpm db:import migration-data/source.json
pnpm db:export migration-data/roundtrip.json
node scripts/migration/verify-snapshot.mjs migration-data/source.json migration-data/roundtrip.json
```

- Exporter chỉ đọc Mongo/Clerk/Stripe; không thay đổi tài khoản hoặc giao dịch. Chưa chạy exporter với dữ liệu thật trong lượt triển khai này.
- Import giữ nguyên ID, metadata, tiền USD, timestamp, booking/seats và favorites. Unknown fields/null giữ trong JSONB; quan hệ và tiền được chuẩn hóa thành cột SQL.
- Importer dùng transaction, có thể chạy lại cùng snapshot nếu target chưa bị thay đổi, chỉ commit sau khi roundtrip verifier đạt. Không dùng importer để merge vào một DB đã có ghi mới.
- Pending booking bắt buộc có inventory Stripe session để job mới tiếp tục reconcile đúng session cũ. Source có ghế mồ côi/trùng booking hoặc favorite tham chiếu phim không tồn tại sẽ bị chặn và cần đối soát, không âm thầm bỏ dữ liệu.
- File nguồn/đích không bị ghi đè; dùng tên mới cho mỗi lần export. `migration-data/` được ignore. Output CLI không in credential hoặc profile người dùng.
- Nếu bắt đầu bằng DB trống, bỏ bước import và thêm phim/suất chiếu bằng màn quản trị. Clerk user được đồng bộ qua webhook hoặc ensure-profile khi request đã xác thực đầu tiên tới API.

## 4. Chạy web và native

```sh
pnpm dev:api
pnpm dev:web
pnpm dev:mobile
```

Mỗi lệnh chạy terminal riêng. API thiếu DATABASE_URL/schema sẽ dừng, không tự fallback Mongo. Muốn chỉ xem demo catalog dùng `pnpm dev:demo`; demo không nhận booking/payment.

- Web local: `API_PROXY_TARGET=http://localhost:3000`.
- Android emulator: `EXPO_PUBLIC_API_URL=http://10.0.2.2:3000`.
- Điện thoại thật: API HTTPS hoặc IP LAN máy dev; localhost trên điện thoại trỏ chính điện thoại.
- Mobile dùng cùng Clerk application/environment, có hosted login qua `@clerk/expo` và SecureStore. Bật Native API và khai báo bundle/package IDs trong Clerk Dashboard trước khi thử login. Config plugin cần native build mới để callback hoạt động trong bản cài.
- Màn tài khoản hỗ trợ vé, favorite và booking online; thanh toán mở trình duyệt. Sau thanh toán quay lại app và cập nhật vé. Chưa có automatic payment deep-link return.
- Catalog và vé đã tải đọc từ SQLite; trạng thái offline không thay thế xác nhận payment/ghế online. Cache tài khoản được cách ly/xóa khi đổi account/logout. Favorites offline outbox nâng cao chưa nằm trong đợt API/database này.

## 5. Deploy khi Supabase đã sẵn sàng

1. Render dùng `render.yaml` tại workspace root; start `pnpm --filter @movie/api start`. Cấu hình runtime DATABASE_URL và service secrets, không cần migration owner credential trên web service.
2. Vercel project `movieticketbooking` đổi Git repository sang monorepo, Root Directory `apps/web`, bật quyền đọc source ngoài root. `apps/web/vercel.json` đã có install/build/output cho monorepo.
3. Trên Vercel Environment Variables, đặt `VITE_BASE_URL=https://<domain-api-monorepo>` (không thêm `/api`) cho từng environment Production/Preview cần dùng, rồi build/deploy lại. Web gọi API trực tiếp, không còn rewrite backend cũ. Cập nhật cả API URL mobile. Không deploy frontend sang API mới chưa có schema/dữ liệu.
4. Đặt WEB_APP_URL/CORS_ORIGIN đúng domain web. Callback Stripe được tạo từ WEB_APP_URL, không tin Origin của request native.
5. Sync Inngest app tới `<api-origin>/api/inngest`; giữ Clerk → Inngest webhook cùng environment. Stripe gửi webhook tới `<api-origin>/api/stripe`, với secret tương ứng endpoint.
6. Kiểm tra đăng ký → user row → booking → payment → email → vé trên cả hai client trước khi mở ghi thật.

Giữ nguyên account Clerk và Inngest. Tích hợp Supabase third-party Clerk JWT không bắt buộc vì client gọi Express; API kiểm tra session/quyền trước khi truy vấn SQL.

## 6. Kiểm tra

```sh
pnpm test:postgres
pnpm check
```

`test:postgres` tự khởi động PostgreSQL thật, chạy migration/integration và dọn DB test. Không cần Docker, không kết nối Supabase. PostgreSQL binaries dùng dev dependency; package hydration chỉ cho phép nền tảng Windows/Linux x64 trong workspace policy. Toàn bộ DB test nằm ở `.tmp/`, không dùng database người dùng.

Máy đang thiếu dung lượng ổ C: đã dùng virtual store pnpm trên cùng ổ với package cache để hardlink, tránh copy binary lớn sang D. Nếu cần cài lại trên máy này:

```powershell
pnpm install --frozen-lockfile --virtual-store-dir C:/Users/ADMIN/AppData/Local/pnpm/movie-booking-virtual --package-import-method hardlink
$buildTemp = Join-Path (Get-Location) '.tmp/build'
New-Item -ItemType Directory -Path $buildTemp -Force | Out-Null
$env:TEMP = $buildTemp
$env:TMP = $buildTemp
pnpm check
```

Các biến TEMP/TMP trên chỉ áp dụng terminal hiện tại. Máy khác/CI đủ dung lượng dùng lệnh pnpm chuẩn; không commit đường dẫn cache máy cá nhân vào `.npmrc`.

## Giới hạn vận hành cần biết

- Outbox giữ event bền vững và phát lại khi Inngest lỗi; job phải chịu được at-least-once delivery.
- Booking hold và Stripe checkout cùng deadline 31 phút; job reconcile mỗi 5 phút bù khi event/scheduler chậm. Request timeout không tự giải phóng ghế khi chưa xác minh session Stripe.
- Late payment khi ghế đã giải phóng vào `payment_review`, phát event cảnh báo và không cấp vé trùng. Hoàn tiền/giải quyết review vẫn cần người vận hành.
- Email có khóa nghiệp vụ lưu DB để chống gửi lại thông thường. SMTP có thể đã nhận thư nhưng client mất acknowledgement; không thể tuyên bố exactly-once email qua SMTP.
- Chưa thay thế kiểm thử APK/IPA trên thiết bị hoặc kiểm chứng hosted Clerk/Stripe/Inngest và quyền Supabase production.

Tham chiếu: [PostgreSQL connection](https://supabase.com/docs/guides/database/connecting-to-postgres), [Clerk integration](https://clerk.com/docs/guides/development/integrations/databases/supabase), [Vercel monorepos](https://vercel.com/docs/monorepos), [Render monorepos](https://render.com/docs/monorepo-support).
