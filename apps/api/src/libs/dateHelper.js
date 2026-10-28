import { DateTime } from 'luxon';

const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';

// Lấy thời điểm hiện tại ở Việt Nam, rồi chuyển sang UTC 
const getVNNowUTC = () => DateTime.now().setZone(VN_TIMEZONE).toUTC().toJSDate();

// Chuyển Date về đối tượng DateTime với múi giờ Việt Nam.
const toVNDateTime = (date) => DateTime.fromJSDate(date).setZone(VN_TIMEZONE);

// Dùng khi frontend gửi về thời gian dạng ISO (giờ VN), backend convert về UTC để lưu vào DB.
const convertVNTimeToUTC = (isoDateString) =>
    DateTime.fromISO(isoDateString, { zone: VN_TIMEZONE }).toUTC().toJSDate();

// Chuyển Date từ DB (UTC) sang giờ Việt Nam
// const formatToVN = (date, format = 'dd/MM/yyyy HH:mm') =>
//     DateTime.fromJSDate(date).setZone(VN_TIMEZONE).toFormat(format);

export { getVNNowUTC, toVNDateTime, convertVNTimeToUTC };
