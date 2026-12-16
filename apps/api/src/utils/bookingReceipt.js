const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[character]));

const ascii = value => String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, character => character === 'đ' ? 'd' : 'D')
    .replace(/[^\x20-\x7E]/g, '?');

const pdfText = value => ascii(value).replace(/([\\()])/g, '\\$1');

function money(amount, currency) {
    try {
        return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: currency.toUpperCase() }).format(amount);
    } catch {
        return `${amount} ${currency.toUpperCase()}`;
    }
}

function dateTime(value) {
    return new Intl.DateTimeFormat('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short',
    }).format(new Date(value));
}

export function createBookingReceipt(booking, recipient) {
    const currencyCode = booking.currency || 'usd';
    const data = {
        receiptNumber: `MB-${booking._id}`,
        customerName: recipient?.name || 'Khach hang',
        customerEmail: recipient?.email || '',
        movieTitle: booking.show?.movie?.title || 'Phim dien anh',
        showTime: dateTime(booking.show.showDateTime),
        seats: booking.bookedSeats || [],
        total: money(booking.amount, currencyCode),
        paymentReference: booking.paymentReference || booking._id,
        paidAt: dateTime(booking.updatedAt || new Date().toISOString()),
    };
    const rows = [
        ['Ma bien nhan', data.receiptNumber], ['Khach hang', data.customerName],
        ['Email', data.customerEmail], ['Phim', data.movieTitle],
        ['Suat chieu (gio Viet Nam)', data.showTime], ['Ghe', data.seats.join(', ') || '—'],
        ['Tong thanh toan', data.total], ['Ma giao dich', data.paymentReference],
        ['Thoi diem thanh toan', data.paidAt],
    ];
    const commands = [
        '0.89 0.04 0.12 rg 0 0 595 842 re f', '1 1 1 rg 38 38 519 766 re f',
        '0.08 0.09 0.12 rg', 'BT /F1 19 Tf 58 756 Td (MOVIE BOOKING) Tj ET',
        'BT /F1 11 Tf 58 730 Td (PAYMENT RECEIPT - NOT A TAX INVOICE) Tj ET',
        '0.89 0.04 0.12 rg 58 708 479 1 re f',
    ];
    let y = 675;
    for (const [label, value] of rows) {
        commands.push(`0.42 0.45 0.50 rg BT /F1 10 Tf 58 ${y} Td (${pdfText(label)}) Tj ET`);
        commands.push(`0.08 0.09 0.12 rg BT /F1 11 Tf 220 ${y} Td (${pdfText(value)}) Tj ET`);
        y -= 38;
    }
    commands.push('0.42 0.45 0.50 rg BT /F1 9 Tf 58 85 Td (This receipt confirms a completed ticket payment.) Tj ET');
    const stream = commands.join('\n');
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        `<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream`,
    ];
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (const [index, object] of objects.entries()) {
        offsets.push(Buffer.byteLength(pdf, 'ascii'));
        pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xrefOffset = Buffer.byteLength(pdf, 'ascii');
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    const htmlRows = rows.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>`).join('');
    const html = `<div style="font-family:Arial,sans-serif;color:#20212a;max-width:640px;margin:auto"><h1 style="color:#e50914">Movie Booking</h1><h2>Biên nhận thanh toán</h2><p>Cảm ơn ${escapeHtml(data.customerName)}. Thanh toán vé của bạn đã được xác nhận.</p><table style="border-collapse:collapse;width:100%">${htmlRows}</table><p>Biên nhận PDF được đính kèm email này. Đây không phải hóa đơn điện tử dùng để kê khai thuế.</p></div>`;
    return { data, html, pdf: Buffer.from(pdf, 'ascii') };
}
