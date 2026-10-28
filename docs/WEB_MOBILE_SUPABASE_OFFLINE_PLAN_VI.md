# Kế hoạch web + mobile, MongoDB → Supabase và Offline-First

Ngày lập: 24/10/2026. Trạng thái: thiết kế và kế hoạch triển khai, chưa thực hiện migration hoặc thay đổi dịch vụ đang chạy.

## 1. Mục tiêu và quyết định kiến trúc

1. Web React/Vite hiện tại tiếp tục hoạt động, giữ URL và cách hiển thị dữ liệu nghiệp vụ.
2. Thêm ứng dụng React Native + Expo + TypeScript cho Android/iOS; giao diện thích ứng mobile, dùng chung dữ liệu và quy tắc backend với web.
3. Chuyển nguồn dữ liệu chính từ MongoDB sang PostgreSQL trên Supabase, bảo toàn ID, dữ liệu, quan hệ và hợp đồng API hiện tại.
4. Mobile đọc dữ liệu đã tải từ SQLite; ghi yêu thích khi offline và đồng bộ khi online. Giữ ghế, thanh toán và quản trị cần online.
5. Thiết lập Clean Architecture cho mobile và phần backend được chuyển đổi. Không coi việc đặt tên thư mục là đủ đáp ứng tiêu chuẩn.

Quyết định: giữ Express làm API chung và giữ Clerk trong đợt này. Không đồng thời chuyển hệ đăng nhập sang Supabase Auth hoặc viết lại Express thành Edge Functions. Supabase cung cấp PostgreSQL/BaaS; Clerk tiếp tục quản lý danh tính. Supabase có hỗ trợ tích hợp Clerk nếu sau này cần truy cập Data API trực tiếp [S1].

Điều chỉnh so với proposal: proposal dự kiến Supabase Auth và Edge Functions. Cần cập nhật proposal hoặc ghi rõ đây là lộ trình theo giai đoạn. Hai tiêu chuẩn AI và Fastlane vẫn là hạng mục riêng phải hoàn thành trước bảo vệ.

## 2. Hiện trạng đã xác minh từ source

| Khu vực | Hiện trạng | Hệ quả đối với chuyển đổi |
|---|---|---|
| Web | React/Vite, axios `/api`, Clerk | Giữ các endpoint và DTO cũ; mobile cấu hình URL HTTPS đầy đủ |
| MongoDB | `Movie`, `Show`, `Booking`, `User` qua Mongoose | Phải kiểm kê collection thật; tên collection có thể khác tên model |
| Movie | ID kiểu string; `genres`, `casts` là mảng | Không ép mọi ID sang UUID; giữ thứ tự mảng diễn viên |
| Show | `movie`, `showDateTime`, `showPrice`, `occupiedSeats` | Cần tách inventory ghế nhưng tái tạo được JSON cũ |
| Booking | `amount`, `bookedSeats`, `isPaid`, `paymentLink`, timestamps | Giữ tổng tiền lịch sử và liên kết thanh toán; không suy đoán trạng thái mới chỉ từ `isPaid=false` |
| Favorites | Clerk `privateMetadata.favorites` | Chỉ export MongoDB sẽ thiếu yêu thích |
| Admin | Clerk `privateMetadata.role` | Giữ kiểm tra quyền từ nguồn tin cậy, không nhận role do client gửi |
| Lịch chiếu | API detail nhóm theo ngày UTC; time trả theo giờ Việt Nam | V1 giữ khóa ngày cũ để URL chọn ghế không hỏng; V2 nhóm rõ theo ngày rạp |
| Thanh toán | Stripe + webhook + Inngest | Mọi writer, webhook và job phải chuyển cùng nguồn DB |
| Giữ ghế | Kiểm tra và ghi ở các bước riêng | Chuyển thành transaction có khóa dòng và kiểm thử cạnh tranh |
| Thời hạn | Checkout hiện đặt 30 phút, job nhả ghế sau 10 phút | Phải thống nhất vòng đời và đối soát Stripe trước nhả ghế |
| AI web | Transformers.js trong Web Worker | Giữ web hiện có; không giả định worker trình duyệt chạy nguyên trạng trên React Native |
| Phòng/ghế | Sơ đồ ghế web tạo từ code A–J, 1–9 | Dữ liệu rạp/phòng mới phải ghi rõ là seed bổ sung, không phải dữ liệu di chuyển |

Chưa kiểm chứng DB thật, số lượng bản ghi, tài khoản dịch vụ, pending payment và cấu hình triển khai. Các số liệu đối soát phải lấy ở giai đoạn kiểm kê, không suy ra từ source.

## 3. Kiến trúc đích

```text
Web React/Vite ────────────────┐
                              ├── Express API chung ── PostgreSQL / Supabase
Mobile React Native           │        │
  Presentation                │        ├── Clerk: xác thực / role
       ↓                      │        ├── Stripe: checkout / webhook
  Domain                      │        ├── Inngest: tác vụ nền
       ↑                      │        └── TMDB: metadata / trailer
  Data                        │
    ├── SQLite local          │
    └── HTTP remote ──────────┘
```

Mobile UI đọc trạng thái từ repository được hỗ trợ bởi SQLite. Repository làm mới dữ liệu qua Express rồi ghi SQLite, sau đó thông báo UI. Cả web và mobile dùng cùng các use case server cho giữ ghế, thanh toán và phân quyền.

Supabase Realtime không phải cơ chế đồng bộ SQLite hoàn chỉnh. MVP dùng HTTP snapshot và đồng bộ yêu thích do nhóm triển khai. Realtime có thể thêm sau để báo có thay đổi, vẫn phải có cơ chế lấy lại dữ liệu khi bỏ lỡ sự kiện.

## 4. Tổ chức repository

Quyết định cập nhật sau trao đổi: dùng pnpm monorepo thông thường. Nhập snapshot source vào workspace mới, giữ hai thư mục gốc làm mốc đối chiếu. Mobile nằm trong `apps/mobile`, không tạo repository độc lập. Web/API vẫn build và deploy riêng; phải điều chỉnh cấu hình Vercel/Render khi chuyển deployment.

```text
D:/workspace/
  Movie_Ticket_Booking_App/
    apps/web/                            # Source React/Vite
    apps/api/                            # Source Express
    apps/mobile/                         # React Native/Expo
    packages/domain/                     # Domain dùng chung, TypeScript thuần
    packages/contracts/                  # Hợp đồng API
    packages/api-client/                 # HTTP client
    packages/design-tokens/              # Giá trị theme dùng chung
    supabase/
    scripts/migration/
```

Backend, cấu trúc đích cho phần được chuyển:

```text
src/
  domain/
    entities/
    repositories/                        # Contract, không import Express/DB SDK
    usecases/                            # Catalog, favorites, reserve, confirm payment
  data/
    postgres/                            # Pool, SQL, transaction
    repositories/
    integrations/                        # Clerk, Stripe, TMDB, Inngest
    mappers/
  presentation/
    http/
      v1/                                # Adapter tương thích /api hiện tại
      v2/                                # API mobile có phiên bản
      middleware/
      serializers/                       # SQL rows → JSON mà web đang dùng
    jobs/
    webhooks/
  app/                                   # DI, server bootstrap, config
supabase/
  migrations/                            # Schema, index, policy, reservation function
  seed.sql                               # Dữ liệu demo bổ sung, tách dữ liệu migrated
scripts/migration/
  inventory.*
  export.*
  transform.*
  import.*
  verify.*
docs/
  api/v1-contract.md
  api/v2-openapi.yaml
  migration-runbook.md
  acceptance-checklist.md
tests/
  contracts/
  migration/
  integration/
```

Trong quá trình chuyển đổi, controller/model cũ có thể tồn tại cho adapter Mongo. Không đổi toàn bộ đường dẫn cùng lúc. Composition root chọn đúng adapter cho từng môi trường; production chỉ có một nguồn ghi nghiệp vụ tại mỗi thời điểm.

Mobile:

```text
src/
  domain/
    entities/                            # Movie, Showtime, Booking, Favorite
    repositories/                        # MovieRepository, FavoriteRepository...
    usecases/                            # ObserveMovies, RefreshMovies, SetFavorite...
    errors/
  data/
    local/
      database.ts
      migrations/
      dao/
    remote/
      apiClient.ts
      dtos/
    repositories/
    mappers/
    sync/                                # Worker outbox, retry, single-flight
    auth/                                # Clerk adapter, token storage
  presentation/
    screens/                             # Discover, Details, Showtimes, Seats, Tickets...
    components/
    stores/
    navigation/
    theme/
  app/
    dependencies.ts
    lifecycle.ts
App.tsx
tests/
  domain/
  architecture/
  offline/
```

Domain không import React, React Native, Zustand, SQLite, axios hoặc SDK dịch vụ. Presentation dùng use case/contract; Data triển khai contract; `app/` nối các dependency. ESLint kiểm tra import boundary. Không chia sẻ component web sang native; chỉ tách package logic thuần sau khi đã xác định phần thực sự dùng chung.

## 5. Bảo toàn dữ liệu và định dạng hiển thị

### 5.1. Chính sách ID và kiểu dữ liệu

- Giữ ID đang có dưới dạng `text`: movie ID string, Clerk user ID và chuỗi ObjectId của show/booking. Không cấp ID mới cho bản ghi cũ.
- Giữ timestamp gốc, không để default `now()` ghi đè lúc import. Dùng `timestamptz` cho thời điểm; serialize theo hợp đồng V1.
- `release_date` là ngày phát hành, dùng `date` nếu toàn bộ dữ liệu hợp lệ; giữ bản gốc trong staging và báo cáo giá trị không chuyển được.
- Tiền dùng `numeric` với độ chính xác chốt sau kiểm kê, không dùng float để tính thanh toán. Serializer V1 trả kiểu JSON number mà web đang dùng sau kiểm tra miền giá trị. Không tự đổi đơn vị tiền hoặc làm tròn giá trị lịch sử.
- Phân biệt trường vắng mặt, `null`, mảng rỗng và object rỗng. Lập quy tắc cho từng trường; giữ payload gốc để đối chiếu khi kiểu SQL không biểu diễn trực tiếp sự khác biệt.
- `jsonb` phù hợp với metadata, `casts`, `genres` trong bước đầu [S2]. Bảo toàn giá trị và thứ tự phần tử mảng; không yêu cầu thứ tự key object hay chuỗi JSON giống từng byte.
- Nếu phát hiện trường ngoài schema, giữ trong staging/metadata và quyết định mapping; không âm thầm bỏ qua.

### 5.2. Schema tối thiểu

| Bảng | Cột/ràng buộc chính | Quy tắc |
|---|---|---|
| `profiles` | `id text PK`, name, email, image, deleted_at | Liên kết Clerk bằng ID cũ; giữ profile lịch sử cần cho đơn |
| `movies` | `id text PK`, title, overview, paths, release_date, casts/genres jsonb | Giữ đủ trường web đang đọc, kể cả giá trị rỗng |
| `cinemas`, `auditoriums` | ID, FK | Tạo cấu hình mặc định có nguồn gốc seed nếu dữ liệu cũ không có |
| `seats` | ID, auditorium_id, code; UNIQUE phòng + code | Seed từ sơ đồ ghế hiện tại, xác minh mọi seat code cũ |
| `showtimes` | `id text PK`, movie_id, auditorium_id, starts_at, price | Bảo toàn show ID, giờ và giá cũ |
| `bookings` | `id text PK`, user_id, showtime_id, amount, is_paid, lifecycle_status, payment_link, timestamps | Giữ `is_paid` gốc; trạng thái nội bộ mới phải có dữ liệu đối soát |
| `booking_items` | booking_id, seat_id, ordinal, price snapshot nếu có | Giữ thứ tự `bookedSeats`; không bịa giá từng ghế lịch sử |
| `showtime_seats` | PK showtime_id + seat_id, state, holder_user_id, booking_id nullable, expires_at | Một inventory row/ghế/suất; khóa trong transaction |
| `favorites` | PK user_id + movie_id, is_favorite, version | Import từ Clerk; giữ bản ghi false như tombstone |
| `favorite_operations` | PK user_id + operation_id, request hash, kết quả | Deduplicate retry và phát hiện dùng lại ID với payload khác |
| `payment_events` | provider_event_id UNIQUE, payload cần thiết, processed_at | Webhook có thể gửi lặp; xử lý idempotent |

`occupiedSeats` chỉ chứa user ID, không luôn đủ dữ liệu suy ra booking/payment/expiry. Nếu không đối chiếu được, giữ ghế ở trạng thái legacy blocked cùng holder gốc; lập báo cáo để xử lý. Không tự đánh dấu đã thanh toán hoặc tự nhả ghế.

Không thêm ràng buộc UNIQUE trên lịch sử booking_items khiến các lần đặt đã hủy/không thanh toán không thể import. Invariant ghế đang giữ/đã bán được thực thi ở inventory và transaction.

### 5.3. Giữ API V1 cho web

Đường dẫn `/api/...` hiện tại là V1 trên thực tế. Giữ nguyên URL này; thêm `/api/v2/...` cho mobile.

| Endpoint web | Nội dung phải giữ |
|---|---|
| `GET /api/show/all` | `{success, shows}`; các phần tử là movie với `_id`, poster_path, genres, casts...; giữ điều kiện suất tương lai và quy tắc thứ tự |
| `GET /api/show/:movieId` | `{success, movie, dateTime, trailer}`; `dateTime[date] = [{time, showId}]` |
| `GET /api/booking/seats/:showId` | `{success, occupiedSeats: string[]}` |
| `POST /api/booking/create` | Nhận `{showId, selectedSeats}`; giữ response thành công mà web đang dùng |
| `GET /api/user/bookings` | `{success, bookings}`; mỗi booking có `show.movie` lồng nhau như populate cũ |
| `GET /api/user/favorites` | `{success, movies}` với movie DTO cũ |
| `POST /api/user/update-favorite` | Giữ thao tác toggle cho web, thực thi tại cùng nguồn favorites mới |
| `/api/admin/*`, `/api/show/add` | Giữ shape dashboard, bookings, shows và yêu cầu quyền admin |

Ví dụ chuyển `showtimes.movie_id` bằng JOIN rồi serializer tạo lại `booking.show.movie`; không để SQL row thô trả về web. `occupiedSeats` object ở những response show/admin cũng phải được tái tạo nếu hợp đồng hiện tại có trường đó. Kiểm kê cả `_id`, `__v`, timestamps và trường optional để quyết định xuất/ẩn theo fixture thực tế.

Chi tiết ngày: V1 hiện nhóm ngày bằng UTC dù hiển thị giờ Việt Nam. Trong migration giữ cách nhóm đó; thêm test suất 00:30 Việt Nam để không hỏng route cũ. V2 dùng `startsAt` ISO UTC và `localDate` theo `Asia/Ho_Chi_Minh`. Sửa quy tắc ngày của web là thay đổi riêng, có cập nhật URL/UI đồng bộ.

Ghi nhận lỗi cũ như response lỗi trả `success:true`. Không biến mọi bug thành yêu cầu tương thích: giữ payload thành công, sửa lỗi có kiểm thử frontend; V2 dùng status và error code chuẩn.

### 5.4. API V2 tối thiểu

- `GET /api/v2/catalog/snapshot`: phim và membership catalogue trong một snapshot, timestamp và revision.
- `GET /api/v2/movies/:id`: chi tiết phim, trailer metadata, suất chiếu; hỗ trợ local lưu riêng dữ liệu detail đã tải.
- `GET /api/v2/me/favorites`: snapshot favorites có version và cả tombstone cần thiết.
- `PUT /api/v2/me/favorites/:movieId`: `{isFavorite, operationId, expectedVersion}`; server lấy user từ token.
- `GET /api/v2/me/bookings`: dữ liệu người đang đăng nhập; tách đã xác nhận/chờ thanh toán.
- `GET /api/v2/showtimes/:id/seats`: inventory mới nhất, server timestamp.
- `POST /api/v2/bookings`: validate ghế, max 5, idempotency key, giữ ghế transaction.
- `POST /api/v2/bookings/:id/checkout`: tạo/khôi phục phiên checkout cho chủ booking, trả URL.

MVP dùng snapshot để tránh thiết kế cursor không chặt chẽ làm mất cập nhật. Snapshot catalogue không xóa metadata phim vẫn cần cho lịch sử vé hoặc yêu thích; membership là dữ liệu riêng. Trước khi dùng delta sync phải thiết kế cursor có thứ tự commit, tombstone và quy trình reset, không chỉ `updated_at > lastSync`.

## 6. Kế hoạch migration và cắt chuyển

### Giai đoạn A — Kiểm kê và đóng băng hợp đồng

- Thu thập fixture API đã loại thông tin cá nhân, cho cả user thường/admin.
- Thống kê record count, ID, orphan, duplicate, shape JSON, ngày, tiền, seat code và trạng thái booking.
- Kiểm kê nguồn ngoài Mongo: Clerk users/favorites/roles; Stripe sessions/events; Inngest đang chờ; env và proxy web.
- Chụp màn hình các màn chính, ghi nhận bộ lọc, sắp xếp, tổng doanh thu, link phim/suất chiếu.
- Cố định thời gian trong test để catalogue không tự đổi vì suất chiếu đã qua.
- Đầu ra: data dictionary, API contract, inventory report và danh sách ngoại lệ.

### Giai đoạn B — Schema, backup và import thử

- Sao lưu MongoDB bằng định dạng bảo toàn BSON/Extended JSON; export Clerk cần thiết vào vị trí riêng có kiểm soát, ngoài Git.
- Tạo Supabase staging, schema versioned bằng migration, role tối thiểu và policy.
- Quy trình: `inventory → export → staging → transform → validate → import → verify`.
- Script import có `run_id`, dry-run, resume và upsert theo ID; chạy lại không nhân đôi. Nguồn export bất biến được checksum.
- Thứ tự: profiles/movies → phòng/ghế → showtimes → bookings/items → inventory → favorites.
- Lưu ngoại lệ vào report; không tự bỏ bản ghi hoặc đổi giá để import thành công. Giải quyết orphan theo bằng chứng hoặc profile lưu trữ có đánh dấu, không gán sang người khác.
- So sánh mỗi bản ghi theo ID và hash canonical sau mapping; tổng số record chỉ là một trong các kiểm tra.

### Giai đoạn C — Adapter PostgreSQL và chạy đối chiếu

- Controller gọi use case/repository; adapter PostgreSQL và serializer V1 giữ contract.
- Chuyển cả Clerk event handlers, Stripe webhook, Inngest booking/email jobs, admin writer và TMDB import.
- Đối chiếu đọc trên cùng snapshot/frozen time; Mongo vẫn là nguồn ghi khi chưa cutover. Không chạy thanh toán hoặc email hai lần để so sánh.
- Favorites: export Clerk ban đầu, đối soát lại lúc cutover; sau cutover V1 toggle và V2 set cùng ghi PostgreSQL. Clerk metadata chỉ còn bản lưu tham chiếu, không phải nguồn favorites song song.
- Admin role giữ ở Clerk. Không import role vào bảng cho client tự sửa.

### Giai đoạn D — Cutover có cửa sổ bảo trì ghi

1. Chặn các thao tác ghi mới ở web/mobile và admin; vẫn cho phép đọc nếu phù hợp.
2. Drain request đang chạy. Đối soát hoặc hết hạn an toàn các checkout đang mở; không nhả ghế khi Stripe vẫn có thể thanh toán.
3. Tạm dừng job ghi; ghi nhận cursor/checkpoint của sự kiện. Webhook tiếp tục nhận bằng hàng đợi bền vững hoặc trả lỗi retry phù hợp; không trả 200 nếu chưa lưu/áp dụng an toàn.
4. Export cuối khi các nguồn ghi đã được kiểm soát, gồm Mongo và Clerk favorites. Không merge snapshot cuối vào staging cũ rồi bỏ sót bản ghi đã xóa; rebuild target từ snapshot cuối hoặc reconcile tập ID và deletion rõ ràng.
5. Import, đối soát dữ liệu/API/ghế/tiền; kiểm tra payment events chưa xử lý và Inngest đang chờ.
6. Chuyển API, webhook và worker sang PostgreSQL trong cùng đợt cấu hình; replay sự kiện có deduplication và kiểm tra lại.
7. Smoke test web/mobile rồi mở lại ghi. Mongo giữ read-only cho đối chiếu và khôi phục.

Không hứa zero downtime trong MVP. Cửa sổ bảo trì được đo từ diễn tập; chỉ thông báo lịch thật sau khi có số liệu.

### Rollback

- Trước khi mở ghi PostgreSQL: có thể quay về Mongo sau khi xác minh mọi webhook/job nhận trong thời gian đó đã được replay đúng nguồn.
- Sau khi đã có ghi PostgreSQL: không chỉ đổi biến môi trường về Mongo. Phải đóng ghi, export journal thay đổi mới, reverse-map/replay và đối soát cả payment/favorites; hoặc sửa tiến trên PostgreSQL.
- Script reverse migration và diễn tập rollback là điều kiện nếu muốn cam kết quay về Mongo sau mở ghi. Nếu chưa có, giới hạn rollback ở mốc trước mở ghi và ghi rõ trong runbook.

## 7. SQLite và đồng bộ mobile

`expo-sqlite` lưu DB qua các lần khởi động [S3]. Nhóm tự triển khai đồng bộ, không chỉ thêm package.

| Bảng local | Vai trò |
|---|---|
| `movies`, `catalog_membership` | Metadata và danh sách phim được hiển thị, không xóa nhầm phim trong vé cũ |
| `showtimes` | Lịch đã tải; không cam kết tồn ghế hoặc giá hiện tại |
| `favorites` | user_id, movie_id, local desired state, server version, pending |
| `confirmed_bookings`, `booking_items` | Lịch sử được server xác nhận; QR chỉ cache khi hệ thống đã có vé hợp lệ |
| `sync_outbox` | operation_id, user_id, payload, base_version, status, attempts, next_retry_at |
| `sync_metadata` | last_success, scope, snapshot revision, schema version |
| `media_cache` | Đường dẫn poster đã tải; ảnh thực lưu trong filesystem |

### Đọc và làm mới

1. Mở app: migrate SQLite, đọc local ngay; user chưa từng tải dữ liệu thấy empty state.
2. Khi có kết nối và API reachable: tải snapshot; ghi dữ liệu + metadata bằng transaction.
3. Repository phát cập nhật để UI render lại; refresh lỗi vẫn giữ cache và thông báo lần cập nhật cuối.
4. Kích hoạt sync khi mở app, quay lại foreground, mạng phục hồi, user refresh. Không cam kết hệ điều hành luôn cho chạy nền.
5. Tách dữ liệu theo tài khoản. Đăng xuất xóa cache riêng/outbox của tài khoản theo chính sách đã chọn, hoặc đóng vùng lưu riêng; không gửi hàng đợi user A bằng token user B. Nếu xóa outbox đang pending, UI phải báo trước để người dùng biết thay đổi chưa đồng bộ sẽ mất.
6. Token lưu bằng secure storage; chỉ token còn hợp lệ mới được gọi API. Offline có thể xem dữ liệu đã lưu của tài khoản trên thiết bị; không cho đăng nhập online mới hoặc cấp quyền từ cache.

### Ghi yêu thích và xử lý xung đột

- Cùng một local transaction: cập nhật favorite + tạo outbox, UI phản hồi ngay và hiện pending.
- Gửi trạng thái mong muốn `isFavorite`, không replay API toggle V1.
- Một worker xử lý tuần tự theo tài khoản, single-flight; retry với exponential backoff/jitter. HTTP timeout không đồng nghĩa server chưa ghi; retry đúng operationId.
- Server khóa favorite, kiểm tra expectedVersion và lưu mutation + operation result trong cùng transaction. Operation đã xử lý trả lại kết quả cũ trước kiểm tra version.
- Nếu web/device khác đã thay đổi version: trả conflict. MVP chọn server thắng, bỏ pending tương ứng và thông báo người dùng; muốn áp dụng lại phải tạo thao tác mới trên version mới.
- Các thao tác offline liên tiếp chưa gửi cùng một phim có thể gộp về trạng thái cuối. Thao tác đã gửi mà chưa rõ kết quả phải được retry/đối soát trước; không đổi payload của operationId cũ.
- Sau push, pull snapshot; merge không ghi đè local pending chưa xử lý. Tombstone chống yêu thích đã xóa xuất hiện lại.
- 401: refresh session hoặc yêu cầu đăng nhập, giữ pending. 403/validation: dừng retry và hiện lý do. Network/5xx: retry có giới hạn nhịp, không spam API.

### Ranh giới offline

| Tính năng | Offline |
|---|---|
| Danh sách/chi tiết phim | Có, với dữ liệu đã tải |
| Poster | Có nếu đã tải file; chỉ lưu URL là chưa đủ |
| Trailer YouTube | Không cam kết phát offline |
| Yêu thích | Có, chờ đồng bộ |
| Vé đã xác nhận | Có, sau khi đã tải; không tự tạo vé từ trạng thái local |
| Lịch chiếu | Có dạng cache, phân biệt suất đã qua và lần cập nhật cuối |
| Giữ ghế/thanh toán/admin | Online; không đưa vào hàng đợi tự mua sau |
| Chatbot LLM | Online; lịch sử đã tải có thể xem offline |

Mất mạng sau bấm đặt vé: dùng idempotency key để truy vấn/retry cùng yêu cầu khi kết nối lại; không tạo booking mới một cách mù quáng. Redirect/deep link từ checkout chỉ điều hướng; trạng thái thanh toán lấy từ server đã xác minh webhook.

## 8. Bảo vệ nguồn dữ liệu chung

- Mobile/web không có khóa DB đặc quyền. Express dùng role PostgreSQL chuyên biệt với quyền tối thiểu; credential nằm ở server.
- Xác thực Clerk trên mọi endpoint riêng; lấy chủ sở hữu từ token. Các query luôn giới hạn theo user; SQL parameterized.
- Bật RLS cho bảng có thể truy cập Data API; revoke quyền anon/authenticated nếu không dùng truy cập trực tiếp. Với server role bypass RLS, bắt buộc kiểm tra quyền/ownership ở use case và kiểm thử; không coi RLS là tự bảo vệ mọi kết nối backend.
- Reservation transaction khóa inventory theo thứ tự cố định, kiểm tra ghế cùng phòng/suất, hợp lệ, chưa bán/giữ, số lượng 1–5; toàn bộ nhóm ghế thành công hoặc rollback.
- Server tính giá, giữ amount lịch sử. Không tin amount hay isPaid từ client.
- Webhook xác minh chữ ký, deduplicate event, cập nhật booking/inventory atomic. Tác vụ email dùng outbox server hoặc cơ chế retry có dedup để tránh mất/gửi lặp do crash.
- Lưu trữ booking thất bại bằng trạng thái thay vì xóa ngay trong thiết kế mới; V1 lọc/serialize theo quy tắc đã chốt để không bất ngờ thêm đơn hết hạn vào màn hình cũ.

## 9. Lộ trình và đầu ra nghiệm thu

Ước lượng cho nhóm hai người đã quen React, làm bán thời gian: khoảng 5–7 tuần; chốt lại sau kiểm kê và migration thử. Không bao gồm hoàn thiện AI/Fastlane hay phát hành App Store.

| Mốc | Thời lượng dự kiến | Công việc | Điều kiện hoàn thành |
|---|---|---|---|
| P0 | 2–3 ngày | Inventory, fixture, contract, backup | Có nguồn dữ liệu đầy đủ gồm Clerk, ngoại lệ được ghi nhận |
| P1 | 3–5 ngày | Schema, script import/verify, role/policy | Import thử chạy lại không nhân đôi; mọi chênh lệch có báo cáo |
| P2 | 5–7 ngày | Repository PG, V1 serializer, jobs/webhooks | Web staging chạy trên PG, contract và nghiệp vụ tương đương |
| P3 | 3–4 ngày | Mobile skeleton ba lớp, auth, theme/navigation | Android/iOS project build được; boundary check đạt |
| P4 | 5–7 ngày | Local SQLite, catalog/detail/tickets, media | Airplane mode + restart vẫn đọc dữ liệu đã tải |
| P5 | 4–6 ngày | Favorites version/outbox, V2, checkout mobile | Retry/conflict/multi-account đạt; web và mobile thấy cùng trạng thái |
| P6 | 2–4 ngày | Cutover rehearsal, concurrency, rollback, UAT | Checklist không còn blocker; có runbook và số liệu thực |

P3 có thể bắt đầu sau chốt contract P0 bằng fixture; P4/P5 cần API V2 staging. P2 xong trước cutover. Có thể chia người A phụ trách backend/migration và người B mobile/SQLite; cả hai review contract và kiểm thử chéo trước cutover.

## 10. Bộ kiểm chứng bắt buộc

### Dữ liệu và web

- So sánh toàn bộ ID, mapping FK, count, nội dung canonical và timestamp; phân biệt backup raw với DTO đã chuyển.
- Giá tiền và trạng thái từng booking khớp nguồn; tổng doanh thu/đơn paid khớp khi cùng tập dữ liệu.
- Genres/casts, Unicode tiếng Việt, optional/null, URL ảnh và thứ tự mảng giữ đúng.
- Web list/detail/favorites/bookings/admin, deep link chọn ghế và checkout sandbox không lỗi sau đổi adapter.
- Test ngày gần nửa đêm Việt Nam, cuối tháng và dữ liệu UTC date khác local date.
- Trailer TMDB là dữ liệu ngoài có thể đổi; test bằng fixture cố định, smoke test live riêng. Không coi thay đổi từ TMDB là DB migration làm sai.
- Kiểm tra trường hợp UI lịch sử đang tính `showPrice × số ghế` khác `booking.amount`: ghi nhận sai lệch có sẵn, không sửa DB để che lỗi. Nếu cần đổi UI dùng amount, thực hiện thay đổi riêng có nghiệm thu.

### Offline và đồng bộ

- Sau tải dữ liệu, tắt mạng + force close + mở lại vẫn xem phim/vé/poster đã tải.
- Chưa từng tải và offline: empty state, không spinner vô hạn.
- Yêu thích offline, restart, reconnect: state cuối đúng; timeout sau server commit không tạo thao tác lặp.
- Web thay đổi khi mobile offline: conflict xử lý theo chính sách, không âm thầm ghi đè.
- Hai thiết bị, token hết hạn, logout/login user khác: không rò dữ liệu hoặc gửi sai outbox.
- Không có nút xác nhận ghế/thanh toán khả dụng khi offline; reconnect không tự đặt vé.

### Tính đúng đắn server và vận hành

- 20 yêu cầu cùng ghế: tối đa một giữ ghế thành công; nhiều ghế không bị giữ một phần.
- Webhook lặp, đến trễ, đến lúc expiry: không bán trùng/nhả ghế đã paid.
- User A không đọc/sửa booking của B; user thường không ghi admin.
- Mọi job đang chờ sau migration chỉ ghi PG; process restart không mở lại writer Mongo cũ.
- Rollback rehearsal trong phạm vi cam kết, gồm payment event và favorites trong cửa sổ bảo trì.

## 11. Mốc demo đầu tiên và các giới hạn

Mốc đầu: web staging đọc dữ liệu di chuyển qua V1 trên PostgreSQL; mobile hiển thị cùng phim qua V2 → SQLite; bật airplane mode và khởi động lại vẫn đọc được. Chỉ chuyển production sau khi kiểm chứng booking, webhook, job và đối soát cuối.

SQLite trong kế hoạch phục vụ mobile; web tiếp tục online như hiện tại. Offline web là phạm vi bổ sung riêng nếu cần. Mobile không cần giống từng pixel với web nhưng phải giữ nội dung/ngữ nghĩa, tiền, giờ, ID và liên kết đúng. Giao diện native cần Material 3/Dark Mode; 60fps chỉ được kết luận sau đo trên release build.

Kế hoạch này chưa làm cho dự án tự động đạt cả năm tiêu chuẩn: AI native/streaming và Fastlane release vẫn phải triển khai, kiểm chứng riêng. Nếu hội đồng yêu cầu Clean Architecture cho cả web, thêm đợt tách web Domain/Data/Presentation; web hiện tại chưa được xem là đạt chỉ vì mobile đã đạt.

## Nguồn và tệp đã đối chiếu

- Backend: `src/models/*.js`, `src/controllers/*.js`, `src/routes/*.js`, `src/middlewares/auth.js`, `src/libs/dateHelper.js`, Stripe/Inngest services, `src/index.js`.
- Frontend: services, `AppContext.jsx`, `SeatLayout.jsx`, `MyBookings.jsx`, `movieCatalog.js`, `movieAI.js`, README và package.json.
- Proposal: `C:/Users/ADMIN/Downloads/Movie_Booking_AI_Proposal_EN.md` (mục tiêu, không xem là tính năng đã triển khai).
- [S1: Supabase — Clerk integration](https://supabase.com/docs/guides/auth/third-party/clerk)
- [S2: Supabase — JSON và JSONB](https://supabase.com/docs/guides/database/json)
- [S3: Expo — SQLite](https://docs.expo.dev/versions/latest/sdk/sqlite/)
