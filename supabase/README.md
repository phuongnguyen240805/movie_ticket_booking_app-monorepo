# Supabase migration status

**Cập nhật 12/11/2026:** runtime đã chuyển sang PostgreSQL, có schema/importer và integration tests local. Supabase project và cutover dữ liệu thật do người dùng cấu hình sau. Xem [hướng dẫn hiện tại](../docs/SUPABASE_SETUP.md) và [báo cáo triển khai](../docs/SUPABASE_MIGRATION_EXECUTION_REPORT.md). Nội dung dưới là trạng thái ban đầu của bản base, được giữ làm lịch sử.

Chưa áp dụng schema hoặc thay đổi DB thật. API thực hiện tại vẫn dùng MongoDB; API demo dùng fixture.

Thứ tự triển khai tiếp theo theo `docs/WEB_MOBILE_SUPABASE_OFFLINE_PLAN_VI.md`:

1. Inventory MongoDB + Clerk, backup bất biến, chốt hợp đồng V1 và các ngoại lệ.
2. Viết schema PostgreSQL versioned với ID text, timestamp/tiền đúng kiểu; staging riêng và role/policy.
3. Import có dry-run/resume, đối soát về cùng source shape bằng verifier ở `scripts/migration/`.
4. Viết repository PostgreSQL cho TOÀN BỘ writer, webhook, job; chạy test contract/RLS/concurrency.
5. Rehearsal và cutover có kiểm soát. Không bật PostgreSQL riêng cho một nửa luồng booking.

Verifier là cổng kiểm tra bảo toàn dữ liệu, không phải script export/import hay chứng nhận DB thật đã migrate.
Snapshot JSON phải gồm `movies`, `shows`, `bookings`, `users`, `favorites`.
`favorites` phải export từ Clerk theo `{ userId, movieId }`; array rỗng chỉ khi nguồn thực sự không có yêu thích.
Mongo Extended JSON cần giữ cùng biểu diễn ở hai bản đối chiếu, hoặc normalize bằng cùng một quy tắc trước khi chạy.

```sh
node scripts/migration/verify-snapshot.mjs migration-data/source.json migration-data/roundtrip.json
```

Lệnh chạy từ root, chỉ đọc file, không kết nối DB. Exit code khác 0 nếu mất/thừa/thay đổi bản ghi, thiếu collection hoặc trùng ID. Snapshot chứa dữ liệu riêng phải ở ngoài Git; thư mục `migration-data/` đã được ignore.
