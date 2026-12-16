const VN_OFFSET = '+07:00';

export function vietnamDateKey(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function isValidDateKey(day: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, date));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === date;
}

export function isFutureVietnamShow(day: string, time: string, now = Date.now()) {
  if (!isValidDateKey(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return false;
  const instant = Date.parse(`${day}T${time}:00${VN_OFFSET}`);
  return Number.isFinite(instant) && instant > now;
}
