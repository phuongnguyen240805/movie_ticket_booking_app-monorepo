# P0 — Inventory API và database

Kiểm tra source ngày 12/11/2026. Đây là hợp đồng quan sát từ code, chưa phải kết quả HTTP live.

## Endpoint cần bảo toàn

| Method/path | Quyền đích | Input chính | Success response đang được client sử dụng |
|---|---|---|---|
| GET /api/health | Public | — | success, message, source |
| GET /api/v2/catalog/snapshot | Public | — | success, movies[], fetchedAt, source |
| GET /api/show/all | Public | — | success, shows[] (danh sách Movie) |
| GET /api/show/:movieId | Public | movieId | success, movie, dateTime[date]: {time, showId}[], trailer[] |
| GET /api/show/now-playing | Admin | Clerk token | success, movies[] từ TMDB |
| POST /api/show/add | Admin | movieId, showsInput[{date,time[]}], showPrice | success, message |
| GET /api/booking/seats/:showId | Public | showId | success, occupiedSeats: string[] |
| POST /api/booking/create | User | showId, selectedSeats[], Clerk token | success, message; paymentLink lấy qua bookings |
| GET /api/user/bookings | User | Clerk token | success, bookings[] có show.movie |
| GET /api/user/favorites | User | Clerk token | success, movies[] |
| POST /api/user/update-favorite | User | movieId, Clerk token | success, message; thao tác toggle |
| GET /api/admin/is-admin | Admin | Clerk token | success, isAdmin |
| GET /api/admin/dashboard | Admin | Clerk token | success, dashboardData{totalBookings,totalRevenue,activeShows,totalUser} |
| GET /api/admin/all-shows | Admin | Clerk token | success, shows[] có movie |
| GET /api/admin/all-bookings | Admin | Clerk token | success, bookings[] có user, show.movie |
| POST /api/stripe | Stripe signature | raw JSON | received: true |
| GET/POST/PUT /api/inngest | Inngest signature/protocol | SDK serve handler | SDK response |

Một số lỗi V1 đang trả HTTP 200, thậm chí success:true trong userController. Không sao chép lỗi này vào V2. Khi sửa status V1 phải kiểm tra service web xử lý 401/403/409 đúng cách. `clerkMiddleware()` chỉ đưa auth context vào request; cần chặn truy cập route cá nhân bằng middleware kiểm tra session riêng.

## Dữ liệu phải bảo toàn

| Nguồn | Fields/quan hệ | Lưu ý chuyển đổi |
|---|---|---|
| Movie | string _id, metadata, genres/casts arrays, timestamps | Giữ unknown fields/null khi normalize snapshot; không thay ID TMDB |
| Show | ObjectId _id, movie string FK, showDateTime, showPrice, occupiedSeats | ID chuyển text; đối soát occupiedSeats với booking |
| Booking | ObjectId _id, user Clerk ID, show ID, amount, bookedSeats, isPaid, paymentLink, timestamps | Giữ lịch sử; chuyển tiền có quy tắc; không suy trạng thái payment chỉ từ paymentLink |
| User | Clerk string _id, name, email, image | Clerk là nguồn danh tính; bảng users là profile ứng dụng |
| Clerk metadata | favorites[], privateMetadata.role | Export favorites độc lập; giữ quyền admin ở Clerk trong đợt chuyển DB |

## Mọi đường đọc/ghi cần chuyển đồng bộ

- `controllers/showController.js`: Movie read/create, Show read/insert; TMDB details/credits/videos; event show.added.
- `controllers/bookingController.js`: đọc/ghi Show và Booking; Stripe checkout; event checkpayment.
- `controllers/userController.js`: Booking populated; Movie favorites; hiện ghi favorites vào Clerk metadata.
- `controllers/adminController.js`: aggregate Booking/Show/User.
- `data/catalog.js`: public V2 catalog từ Show.populate(Movie).
- `services/stripe/stripeWebhooks.js`: cập nhật paid và phát show.booked.
- `services/inngest/user.inngest.js`: user created/updated/deleted.
- `services/inngest/booking.inngest.js`: timeout booking/nhả ghế và email xác nhận.
- `services/inngest/show.inngest.js`: reminder và thông báo show mới.

## Lỗi liên quan trực tiếp phải giải quyết trong migration

1. Booking kiểm tra ghế và ghi ghế rời nhau, có race; phải thay bằng transaction + constraint.
2. Job nhả ghế sau 10 phút, checkout Stripe tồn tại 30 phút; phải thống nhất expiry và reconcile payment muộn.
3. Callback checkout lấy từ Origin; native không bảo đảm có Origin. Chuyển sang allowlist cấu hình.
4. Clerk sync bắt lỗi rồi không throw; retry có thể không chạy. Upsert và chống event cũ/duplicate.
5. Reminder query `showTime` nhưng model dùng `showDateTime`.
6. Handler show notification dùng `(event)` thay vì destructure `({event})`, cần sửa khi chuyển job.
7. `getShows` dùng Set của object populated, cần deduplicate theo movie ID tại repository.

## Định hướng contract V2

- GET /api/v2/movies/:movieId và /api/v2/movies/:movieId/shows.
- GET /api/v2/me/bookings và /api/v2/me/favorites.
- PUT /api/v2/me/favorites/:movieId với trạng thái desired `favorite: boolean`, version để xử lý conflict.
- POST /api/v2/bookings với Idempotency-Key; trả bookingId, trạng thái, holdExpiresAt và checkoutUrl.
- Error envelope thống nhất: success:false, code, message; HTTP 400/401/403/404/409/503 phù hợp.
- Không nhận userId/amount từ client làm nguồn xác thực/giá.
- Contract catalog phải mở rộng source thêm postgres trước khi runtime PostgreSQL được bật.

## Kiểm chứng và phần chuyển sang vận hành

- Inventory trên ghi lại source Mongo trước khi refactor; các file legacy đã được thay bằng PostgreSQL repository/routes/functions.
- Đã phục hồi dependencies và chạy regression hiện có, thêm test PostgreSQL thật và API client/cache cá nhân.
- Export dữ liệu thật, cấp connection string Supabase và cutover được để sau theo yêu cầu người dùng. Chưa bật PostgreSQL production.
- Xem `SUPABASE_MIGRATION_EXECUTION_REPORT.md` cho kết quả từng phase và `SUPABASE_SETUP.md` cho các lệnh cấu hình.
