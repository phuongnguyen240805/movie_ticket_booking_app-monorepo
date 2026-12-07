# Kế hoạch chuyển monorepo sang API chung + Supabase PostgreSQL

Ngày lập: 12/11/2026. Trạng thái: kế hoạch, chưa áp dụng migration hoặc thay đổi production.

## 1. Quyết định kiến trúc

- Giữ `apps/api` (Express) làm backend chung cho web và Expo mobile.
- Web/mobile gọi HTTP API; không kết nối database trực tiếp.
- Giữ Clerk làm hệ thống đăng nhập, cùng application và environment giữa các client/API.
- Supabase cung cấp PostgreSQL. Chưa chuyển sang Supabase Auth, Edge Functions hoặc truy cập Data API từ client.
- Giữ Inngest và Stripe; toàn bộ job/webhook dùng cùng PostgreSQL repository với API.
- Giữ SQLite mobile làm cache catalog; thao tác booking/payment luôn online.

```text
apps/web ─────────────┐
                     ├── packages/api-client ── apps/api ── Supabase PostgreSQL
apps/mobile + SQLite ┘                            │
          Clerk session token ────────────────────┤
                                                 ├── Stripe
Clerk webhook ── Inngest ── API functions ─────────┘
```

Clerk third-party integration của Supabase chỉ cần nếu sau này client truy cập Data API bằng JWT Clerk. Với kết nối SQL ở Express, API chịu trách nhiệm xác thực và kiểm tra quyền. Tích hợp JWT không tự đồng bộ bảng users.

## 2. Hiện trạng đã kiểm tra

- `apps/api/src/configs/db.js` dùng Mongoose và `MONGODB_URI`.
- Movie/User/Show/Booking vẫn là Mongo models; controller và Inngest gọi trực tiếp các model.
- Favorites hiện nằm trong Clerk private metadata, phải export riêng khi migrate.
- Web gọi API bằng các service Axios hiện tại; mobile dùng package chung cho public catalog V2.
- Mobile chưa tích hợp Clerk và chưa có booking/favorites/tickets.
- `apps/api/.env` vừa được lấy từ backend cũ, hiện là cấu hình Mongo; chưa có credential PostgreSQL được cung cấp.
- Vercel `movieticketbooking` vẫn nối repo frontend cũ, chưa deploy monorepo.
- Có kế hoạch tổng thể và verifier snapshot, chưa có schema/importer PostgreSQL nghiệp vụ.

## 3. Cấu trúc đích

```text
apps/api/src/
  configs/postgres.js            # Pool, timeout, lifecycle, TLS
  repositories/postgres/         # Query/transaction cho từng nghiệp vụ
  use-cases/                     # Booking, favorites, payment, user sync
  controllers/                   # HTTP adapter và serializer V1/V2
  services/inngest/              # Gọi use case, không gọi Mongo model
  services/stripe/               # Xác thực chữ ký + xử lý payment idempotent
packages/contracts/              # DTO, validation, hợp đồng HTTP
packages/api-client/             # base URL, token callback, lỗi, request ID
packages/domain/                 # Quy tắc thuần, không phụ thuộc SDK
supabase/migrations/             # SQL schema/index/role/grant versioned
scripts/migration/               # Inventory, export/import, đối soát
```

Chọn `pg` với SQL có tham số và migration SQL để kiểm soát transaction giữ ghế. Kết nối runtime dùng role riêng với quyền tối thiểu; credential chạy migration tách khỏi runtime. Express chạy lâu dài ưu tiên direct connection hoặc session pooler phù hợp khả năng mạng; giới hạn pool theo số instance và hạn mức DB. Nếu dùng transaction pooler, kiểm tra hạn chế prepared statements của driver. Không tắt kiểm tra TLS.

## 4. Các giai đoạn và điều kiện hoàn thành

### P0 — Chốt dữ liệu và hợp đồng API

1. Lập inventory mọi reader/writer: controllers, catalog, Stripe, tất cả Inngest functions, scripts/admin.
2. Ghi hợp đồng API V1 hiện có: URL, payload, status, response, trường `_id`, populate và cách sort; viết spec local và fixture đã loại dữ liệu riêng.
3. Định nghĩa API V2 dùng chung cho catalog/detail/showtimes, favorites, bookings và checkout.
4. Backup Mongo + export Clerk users/favorites/role; thống kê số lượng và quan hệ mồ côi. Không chỉnh production ở bước này.
5. Chạy bộ kiểm tra hiện tại để ghi baseline mới; kết quả cũ trong tài liệu không thay cho lần chạy này.

Hoàn thành khi có inventory đầy đủ, API contract và snapshot nguồn phục hồi được. Nếu Supabase đã có dữ liệu/schema từ nơi khác, phải kiểm kê trước; không áp dụng schema mới chồng lên một cách mặc định.

### P1 — Supabase staging và schema

Tạo migration cho các bảng đề xuất:

| Bảng | Quy tắc chính |
|---|---|
| `users` | ID text giữ nguyên Clerk user ID; thông tin profile; đánh dấu xóa khi cần giữ lịch sử booking |
| `movies` | ID text giữ nguyên; ngày phát hành kiểu date; genres/casts JSONB ban đầu để bảo toàn cấu trúc |
| `shows` | Movie FK, thời điểm `timestamptz`, giá và currency rõ ràng |
| `bookings` | ID text giữ ID cũ; user/show FK, amount, trạng thái, hold expiry, Stripe session/payment IDs |
| `booking_seats` | Lịch sử ghế của từng booking; unique booking + seat |
| `seat_reservations` | Quyền chiếm ghế hiện tại; unique `(show_id, seat_code)`; booking sở hữu, trạng thái/expiry |
| `favorites` | Unique user + movie; version/update timestamp cho đồng bộ |
| `processed_events` | Unique provider + event ID, trạng thái xử lý webhook và chống replay |
| `outbox_events` | Event được ghi cùng transaction nghiệp vụ, retry gửi Inngest khi lỗi mạng |

- Giá lưu số nguyên theo đơn vị nhỏ nhất của currency; không đổi currency hoặc làm tròn dữ liệu cũ âm thầm. Phải chốt quy tắc chuyển từ `amount`/`showPrice` hiện tại.
- Chuẩn hóa UTC khi lưu; chuyển sang Asia/Bangkok khi hiển thị theo yêu cầu sản phẩm.
- Index FK, showtime, booking theo user/time/status, hold expiry và outbox pending.
- Không expose các bảng nghiệp vụ qua anon/authenticated Data API; thu hồi grant không cần thiết và cấu hình RLS/phạm vi exposed schema phù hợp. Kiểm tra quyền thực tế của role runtime, không giả định SQL connection tự nhận JWT Clerk.
- Kiểm tra migration từ DB rỗng và seed fixture có thể tái tạo.

Hoàn thành khi schema chạy được trên staging, giữ được ID/quan hệ và test quyền không cho client đọc booking người khác.

### P2 — Import và đối soát dữ liệu

1. Viết exporter Mongo và Clerk, importer có dry-run, checkpoint/resume và chạy lại an toàn.
2. Import theo quan hệ users/movies → shows → bookings/seats → favorites.
3. Đối chiếu `occupiedSeats` với booking chưa trả tiền/đã trả tiền; xuất báo cáo ngoại lệ, không tự suy đoán chủ ghế hoặc xóa booking.
4. Export PostgreSQL về source shape rồi dùng `scripts/migration/verify-snapshot.mjs`; bổ sung kiểm tra tiền, timestamp, FK và trạng thái ghế sau normalization.
5. Snapshot và báo cáo chứa dữ liệu riêng để ngoài Git; không in credential hoặc dữ liệu user vào log.

Hoàn thành khi số bản ghi, ID, quan hệ, tiền và favorites đối soát đúng; mọi ngoại lệ có cách xử lý được ghi nhận.

### P3 — Chuyển toàn bộ API, Clerk sync và Inngest sang PostgreSQL

- Inject repository vào controller/use case; thay Mongoose ở catalog, show, booking, user và admin.
- Giữ serializer V1 tương thích với web cũ; public V2 catalog vẫn đúng contract mobile hiện tại.
- Thêm auth middleware trả 401 khi thiếu token, 403 khi sai quyền; luôn lấy user ID từ session, không tin user ID do client gửi.
- Favorites chuyển sang bảng PostgreSQL; giữ endpoint toggle V1 cho tương thích, V2 dùng đặt trạng thái yêu thích rõ ràng để retry an toàn.
- Clerk user created/updated dùng upsert, xử lý duplicate và event đến sai thứ tự; dùng timestamp/version và tombstone để event cũ không khôi phục user đã xóa. Không mất lịch sử vé khi user bị xóa.
- Xử lý user vừa đăng nhập nhưng webhook chưa đến bằng cơ chế ensure profile từ Clerk có kiểm soát.
- Chuyển cả job nhả ghế, xác nhận email, nhắc lịch và thông báo show mới sang PostgreSQL.
- Lỗi cần retry phải được throw lại; job đọc booking thiếu hoặc đã xử lý phải kết thúc an toàn.
- Ghi event vào outbox cùng transaction; dispatcher gửi với event ID ổn định, consumer chịu được gửi trùng. Email dùng khóa nghiệp vụ chống trùng; nếu nhà cung cấp không hỗ trợ idempotency thì ghi rõ giới hạn khi gửi thành công nhưng mất acknowledgement.

Hoàn thành khi không còn Mongo reader/writer trong đường chạy PostgreSQL, bao gồm webhook và tác vụ nền. Không bật một nửa controller PostgreSQL trong khi job vẫn ghi Mongo.

### P4 — Giữ ghế và thanh toán có transaction

1. Validate show, seat layout, ghế trùng, số ghế và giá phía server.
2. Trong transaction: khóa tài nguyên theo thứ tự ổn định, claim ghế bằng unique constraint, tạo booking + hold + outbox. Hai request cùng ghế chỉ một request thành công; request còn lại trả 409.
3. Tạo Stripe checkout ngoài DB transaction, có idempotency key; xử lý timeout/trạng thái chưa rõ bằng truy vấn/reconcile trước khi tạo session mới.
4. Chốt một mốc expiry thống nhất giữa booking hold, Stripe session và Inngest. Hiện code nhả ghế sau 10 phút nhưng checkout tồn tại 30 phút: phải sửa trước cutover.
5. Payment webhook và job expiry cùng khóa booking/reservation và chuyển trạng thái có điều kiện. Job cũ không được nhả ghế của booking mới hoặc booking đã thanh toán.
6. Xác minh Stripe signature, session/booking, amount và currency; unique event ID và payment ID ngăn xử lý trùng qua nhiều event.
7. Payment đến sau khi ghế đã được cấp cho người khác đi vào trạng thái cần hoàn tiền/đối soát; không tự xác nhận vé trùng ghế.
8. Callback checkout lấy từ cấu hình/allowlist; không phụ thuộc duy nhất vào `req.headers.origin` vì native có thể không gửi Origin. Có phương án quay lại app từ checkout.

Hoàn thành khi test cạnh tranh ghế, webhook lặp/sai thứ tự, timeout Stripe, job lặp và payment đến muộn đều bảo toàn trạng thái.

### P5 — Web và mobile cùng gọi API

- Mở rộng `packages/api-client`: callback lấy token mới mỗi request, base URL, timeout, chuẩn lỗi, idempotency key cho mutation cần thiết. Không retry tự động thao tác không idempotent.
- Chuyển web services sang client chung theo từng nhóm endpoint, giữ UI và URL hiện có.
- Tích hợp Clerk Expo, token cache và callback/deep link; dùng cùng Clerk application/environment với web/API.
- Mobile gọi catalog/detail/showtimes, favorites và vé của tôi qua API; cache SQLite gắn với user và xóa/cô lập dữ liệu cá nhân khi logout/đổi tài khoản.
- Catalog/vé đã tải có thể xem offline; tính khả dụng ghế và trạng thái thanh toán phải kiểm tra online. Favorites outbox có version/conflict rule là phần mở rộng sau luồng online cơ bản.

Hoàn thành khi web/mobile thấy cùng dữ liệu và account; người dùng không truy cập dữ liệu tài khoản khác; catalog offline hiện tại không bị hỏng.

### P6 — Deploy staging, rehearsal và cutover

- CI chạy lint/typecheck/test/build hiện có, contract V1/V2 và integration PostgreSQL thật với dữ liệu fixture.
- Test luồng đăng ký → user sync → đặt vé → thanh toán → email → vé trên web/mobile; kiểm thử tình huống Clerk/Inngest/Stripe bị chậm hoặc lỗi trên môi trường cô lập.
- Cập nhật Render dùng workspace root + pnpm; chuyển Vercel từ repo frontend cũ sang monorepo, root `apps/web` và build/output phù hợp. Kiểm tra quyền đọc shared packages ngoài root.
- Cập nhật API URL mobile, rewrite web, CORS, Clerk callback và Inngest sync URL; kiểm tra Stripe webhook đích.
- Rehearsal cutover: tạm dừng nhận booking mới và các writer quản trị, reconcile checkout đang mở, drain/pause worker có kiểm soát, import delta cuối và đối soát. Webhook trong khoảng dừng phải được lưu bền vững để replay hoặc nhận lỗi có thể retry; không trả thành công rồi bỏ sự kiện.
- Chuyển toàn bộ API/webhook/job sang PostgreSQL trong cùng đợt; replay có deduplication, xác minh rồi mới mở ghi.
- Trước khi PostgreSQL nhận ghi có thể rollback về Mongo đã đối soát. Sau khi nhận ghi, không chỉ đổi env về Mongo: cần đóng ghi, chuyển ngược delta và đối soát hoặc sửa tiến.
- Giữ bản backup và snapshot nguồn; chỉ gỡ Mongo runtime/dependency sau khi kiểm chứng ổn định.

Hoàn thành khi bản staging và đợt cutover có bằng chứng đối soát; đăng nhập, booking/payment, webhook/job và mobile hoạt động trên PostgreSQL.

## 5. Env đích

| Nơi | Biến và mục đích |
|---|---|
| API | `DATABASE_URL` cho role runtime PostgreSQL; TLS/pool config; Clerk keys; Inngest keys; Stripe keys; TMDB; SMTP; `CORS_ORIGIN`; callback checkout được allowlist |
| Migration/CI riêng | `MIGRATION_DATABASE_URL` có quyền DDL; credential CLI Supabase chỉ khi workflow cần |
| Web | Giữ `VITE_CLERK_PUBLISHABLE_KEY`, currency/media URLs; `/api` rewrite khi deploy, `API_PROXY_TARGET` cho local |
| Mobile | `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` |

Không cần public Supabase key cho client trong kiến trúc này. `SUPABASE_URL` và service key chỉ thêm khi thực sự dùng Supabase SDK/Storage ở server; không thêm cho đủ danh sách. `MONGODB_URI` chỉ còn dùng ở công cụ export trong giai đoạn chuyển đổi, chưa xóa trước khi importer và backup được xác nhận.

## 6. Dữ liệu đầu vào còn cần trước khi triển khai kết nối thật

- Supabase project đích, tình trạng schema/dữ liệu đã có và connection string qua kênh riêng.
- Quyền đọc/export Mongo và Clerk để kiểm kê dữ liệu thật.
- Xác nhận môi trường staging/production, dữ liệu cần bảo toàn và cửa sổ cutover khi đến P6.

Không cần các credential này để bắt đầu P0, viết migration local, repository và fixture tests.

## 7. Thứ tự triển khai thành các thay đổi có thể review

1. PR1: inventory, baseline, contract V1/V2 và cấu hình PostgreSQL mẫu.
2. PR2: migrations, roles, PostgreSQL pool và schema integration tests.
3. PR3: exporter/importer và báo cáo đối soát staging.
4. PR4: repositories + toàn bộ API/job/webhook PostgreSQL trên staging.
5. PR5: transaction booking, Stripe/idempotency, outbox và concurrency tests.
6. PR6: shared API client, web migration, Clerk mobile và API cá nhân.
7. PR7: deployment monorepo, rehearsal, cutover và cập nhật trạng thái thực tế.

PR4/PR5 có thể chia nhỏ để review nhưng chỉ bật môi trường ghi mới khi cả hai đạt kiểm chứng. Lộ trình offline nâng cao/AI/Fastlane trong kế hoạch cũ vẫn là công việc riêng.

## Tài liệu tham chiếu

- Kế hoạch tổng thể hiện có: `docs/WEB_MOBILE_SUPABASE_OFFLINE_PLAN_VI.md`.
- Trạng thái triển khai: `docs/IMPLEMENTATION_STATUS.md`.
- Supabase PostgreSQL connection: https://supabase.com/docs/guides/database/connecting-to-postgres
- Supabase migration workflow: https://supabase.com/docs/guides/deployment/database-migrations
- Clerk/Supabase integration: https://clerk.com/docs/guides/development/integrations/databases/supabase
