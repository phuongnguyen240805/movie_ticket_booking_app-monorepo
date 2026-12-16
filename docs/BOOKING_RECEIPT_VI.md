# Biên nhận đặt vé qua email

## Luồng hoạt động

Web và mobile dùng cùng API booking. Khi Stripe xác nhận giao dịch thành công,
API đánh dấu booking đã thanh toán và đưa sự kiện vào outbox. Inngest xử lý sự
kiện, tạo PDF biên nhận, rồi gửi email xác nhận kèm tệp PDF cho email tài khoản.
Khóa chống gửi trùng theo booking được giữ nguyên.

Biên nhận gồm mã booking, khách hàng, email, phim, giờ chiếu Việt Nam, ghế,
tổng tiền, mã tham chiếu Stripe và thời điểm cập nhật trạng thái thanh toán.
Endpoint `GET /api/v2/me/bookings/:bookingId/receipt` cho phép khách đăng nhập
tải lại PDF; chỉ booking đã thanh toán thuộc đúng tài khoản mới được trả về.
Web có nút **Tải biên nhận** trong danh sách vé đã thanh toán. Mobile có nút
cùng tên: tải PDF bằng API đã xác thực, lưu tạm vào thiết bị rồi mở bảng chia
sẻ hệ thống để khách lưu vào Tệp hoặc chia sẻ.

Không cần migration database. Các giá trị booking và thanh toán hiện có được
dùng làm nguồn dữ liệu. PDF hiện sử dụng font PDF chuẩn, nên phần văn bản trong
PDF được chuyển về ASCII để hiển thị ổn định; email HTML vẫn giữ tiếng Việt.

## Cấu hình cần thiết

Trong môi trường API cần có `SMTP_USER`, `SMTP_PASS` và `SENDER_EMAIL`, cùng
Inngest chạy ở local hoặc hosted. Luồng chỉ chạy ở cấu hình PostgreSQL/Inngest;
chế độ demo không gửi email. Không đặt SMTP secret trong web/mobile env.

## Giới hạn

Tệp này là **biên nhận xác nhận thanh toán**, không phải hóa đơn điện tử có giá
trị kê khai thuế. Muốn phát hành hóa đơn thuế cần bổ sung thông tin pháp lý của
người bán/người mua và tích hợp nhà cung cấp hóa đơn điện tử.
