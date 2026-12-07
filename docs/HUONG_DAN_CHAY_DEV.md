# Chạy dự án trên dev

Chạy các lệnh tại `D:\workspace\Movie_Ticket_Booking_App`.

## 1. Lấy hai URI Supabase

Vào **Supabase → chọn project → Connect**. Copy URI **Direct connection**; nếu mạng không hỗ trợ IPv6, chọn **Session pooler cổng 5432**. Thay password placeholder bằng **database password**, không dùng API key. Password có ký tự đặc biệt cần URL-encode.

Trong `apps/api/.env`, điền URI admin để chạy migration:

```dotenv
MIGRATION_DATABASE_URL="<URI_SUPABASE_ADMIN>"
```

Cài dependency và tạo schema:

```powershell
pnpm install --frozen-lockfile
pnpm db:migrate
pnpm db:status
```

Sau đó mở **Supabase SQL Editor**, tạo login cho API (thay mật khẩu mẫu; chỉ chạy một lần):

```sql
create role movie_runtime login inherit password '<MAT_KHAU_RIENG>'
  nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
grant connect on database postgres to movie_runtime;
grant movie_app to movie_runtime;
```

Tạo `DATABASE_URL` từ cùng URI, đổi user/password sang login vừa tạo:

```dotenv
# Direct connection
DATABASE_URL="postgresql://movie_runtime:<PASSWORD_DA_ENCODE>@db.<PROJECT_REF>.supabase.co:5432/postgres"

# Nếu dùng Session pooler: username là movie_runtime.<PROJECT_REF>,
# host copy đúng từ Connect, port 5432. Chỉ giữ một DATABASE_URL.
```

`MIGRATION_DATABASE_URL` dùng tạo schema/import; `DATABASE_URL` dùng chạy API. Hai biến chỉ đặt trong env API. Hướng dẫn chi tiết hơn: [SUPABASE_SETUP.md](SUPABASE_SETUP.md).

## 2. Cấu hình ba env

**`apps/api/.env`** — giữ các key Clerk/Inngest/Stripe/TMDB/SMTP hiện có, bổ sung:

```dotenv
NODE_ENV=development
PORT=3000
DATABASE_URL="<URI_RUNTIME>"
MIGRATION_DATABASE_URL="<URI_ADMIN>"
WEB_APP_URL=http://localhost:5173
CORS_ORIGIN=http://localhost:5173
INNGEST_DEV=1
```

**`apps/web/.env`:**

```dotenv
VITE_BASE_URL=http://localhost:3000
VITE_CLERK_PUBLISHABLE_KEY=<PUBLIC_KEY_CLERK_TEST>
VITE_CURRENCY=$
VITE_TMDB_IMAGE_BASE_URL=https://image.tmdb.org/t/p/original
VITE_TRAILER_YTB_URL=https://www.youtube.com/embed/
```

**`apps/mobile/.env`:**

```dotenv
EXPO_PUBLIC_API_URL=http://10.0.2.2:3000
EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY=<PUBLIC_KEY_CLERK_TEST>
```

- `10.0.2.2` dành cho Android emulator. Điện thoại thật dùng `http://<IP-LAN-MAY-TINH>:3000`, cùng Wi-Fi.
- Public key Clerk phải cùng instance với API/web. Bật **Native API** trong Clerk Dashboard để đăng nhập mobile.
- Không thêm dấu `\` cuối dòng hoặc trước `:` trong URL. Không ghi đè/xóa các secret đang có.

## 3. Khởi động lần lượt

Mỗi lệnh trong **một terminal riêng**, cùng tại root dự án:

```powershell
pnpm dev:api         # Backend: localhost:3000
pnpm dev:web         # Web: localhost:5173, xem địa chỉ terminal in ra
pnpm dev:mobile:go   # Quét QR bằng Expo Go tương thích SDK của repo
```

Kiểm tra API tại `http://localhost:3000/api/health`. Điện thoại thật phải mở được URL này qua IP LAN của máy tính. Đổi env xong restart app tương ứng.

Muốn chạy chung: `pnpm dev` = API + web; `pnpm dev:all` = API + web + Expo. Dừng bằng **Ctrl+C**. Không cần chạy migration mỗi lần mở máy.

## 4. Job và thanh toán khi cần thử đầy đủ

Với `INNGEST_DEV=1`, mở terminal riêng:

```powershell
npx --ignore-scripts=false inngest-cli@latest dev --no-discovery -u http://localhost:3000/api/inngest
```

Xem jobs tại `http://localhost:8288`. Webhook Clerk Cloud không tự chuyển về local.

Thử thanh toán bằng Stripe test keys; sau khi cài và đăng nhập Stripe CLI (1.51+):

```powershell
stripe listen --all-snapshot --forward-to localhost:3000/api/stripe
```

Copy signing secret listener vào `STRIPE_WEBHOOK_SECRET`, restart API. Sau thanh toán trên điện thoại, quay lại app và cập nhật vé.

**DB mới chưa có phim:** dùng user admin để thêm phim/suất chiếu tương lai, hoặc làm phần import Mongo trong [SUPABASE_SETUP.md](SUPABASE_SETUP.md).

## 5. Lệnh cần nhớ

| Lệnh | Công dụng |
|---|---|
| `pnpm db:migrate` / `pnpm db:status` | Tạo schema / xem trạng thái |
| `pnpm test` / `pnpm test:postgres` | Test ứng dụng / PostgreSQL fixture |
| `pnpm build:web` | Build web; cần `VITE_BASE_URL` HTTPS của API deploy |
| `pnpm bundle:mobile` | Xuất bundle Android/iOS, chưa phải APK/IPA |
| `pnpm check` | Toàn bộ kiểm tra và build; cũng cần URL HTTPS cho web build |
| `pnpm start:api` | Chạy API không watch |

**Phân biệt:** dev web dùng `http://localhost:3000`; bản build production dùng API HTTPS. Supabase thật và đăng nhập trên thiết bị cần được cấu hình/kiểm tra trước khi kết luận chạy đầy đủ.
