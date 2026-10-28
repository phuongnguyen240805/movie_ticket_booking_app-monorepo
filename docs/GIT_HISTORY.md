# Lịch sử Git của monorepo

Ngày tích hợp: 28/10/2026. Remote đích: https://github.com/phuongnguyen240805/movie_ticket_booking_app-monorepo.git. Nhánh chính: `main`.

## Phạm vi giữ lịch sử

- Frontend: toàn bộ 35 commit đang có trên nhánh `main` của source local, tương ứng repo https://github.com/phuongnguyen240805/Movie_Ticket_Booking_App-frontend.
- Backend: toàn bộ 18 commit đang có trên nhánh `main` của source local, tương ứng repo https://github.com/phuongnguyen240805/Movie_Ticket_Booking_App-backend.
- Giữ nguyên commit ID, tác giả, thông điệp và thời gian của các commit gốc. Không squash hoặc rewrite lịch sử gốc.
- Tạo commit chuyển source frontend vào `apps/web`, rồi commit ghép backend vào `apps/api`; commit sau cùng áp dụng cây file monorepo hiện tại, gồm mobile/shared packages/SQLite/tests/config pnpm.
- Không nhập branch/tag khác chưa nằm trong lịch sử main. Các repository/thư mục gốc không bị chỉnh sửa hoặc push.

Code cuối cùng giữ đúng snapshot monorepo trước khi ghép lịch sử. Những thay đổi có trong tip source FE/BE nhưng chưa được chuyển vào workspace vẫn có trong lịch sử để đối chiếu; không tự ghi đè code workspace khi nhập lịch sử.

## Kiểm chứng

```sh
git log --graph --oneline --all
git merge-base --is-ancestor refs/remotes/legacy-fe/main main
git merge-base --is-ancestor refs/remotes/legacy-be/main main
git log --follow -- apps/web/src/App.jsx
git log --follow -- apps/api/src/controllers/bookingController.js
```

Hai lệnh `merge-base` trả exit code 0 khi tip nguồn là tổ tiên của main. Local refs `legacy-fe/main`, `legacy-be/main` lưu tip được nhập; chúng không phải remote mới và không cần đẩy riêng vì mọi commit đã reachable từ main.

`.env`, dependencies, bundle và dữ liệu migration riêng tư bị loại khỏi snapshot. Đã kiểm tra tên file nhạy cảm trong lịch sử và quét các mẫu secret phổ biến trước push; kiểm tra này không thay thế việc quản lý/thu hồi credential nếu trước đây từng công bố ở nơi khác.

Nhánh backup local `codex/snapshot-before-history` giữ snapshot trước khi ghép, không được push cùng main. Không dùng force-push để khởi tạo remote.

## Tip nguồn tại thời điểm nhập

- Frontend: `39b4d8245be1702f2d50b876c433bf1e2f7fee40`.
- Backend: `fb0bb719aadbc174f6ce1d5d0786abef45ad97f9`.
