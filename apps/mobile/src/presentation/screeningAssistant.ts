import type { AssistantFeedback, Movie, PersonalizationSeatZone, PersonalizationTimeWindow } from '@movie/domain';
import { genreNames } from '@movie/domain';
import type { ShowTime } from '@movie/api-client';
import { inferAssistantLanguage, isGenreToken, type AssistantIntent, type TimeWindow } from './screeningLanguageModel';

export type SeatZone = 'front' | 'middle' | 'back' | 'any';
export interface ScreeningPreferences {
  intent: AssistantIntent;
  confidence: number;
  partySize: number;
  day: 'today' | 'tomorrow' | 'weekend' | null;
  specificDate: string | null;
  hourFrom: number | null;
  hourTo: number | null;
  timeWindow: TimeWindow;
  maxPrice: number | null;
  budgetNeedsClarification: boolean;
  seatZone: SeatZone;
  genres: string[];
  excludedGenres: string[];
  titleTerms: string[];
}
export interface ScreeningOption { movie: Movie; show: ShowTime; seats: string[]; reason: string; score: number }

const movieQuestionStopWords = new Set(['phim', 'movie', 'film', 'cho', 'toi', 'minh', 'la', 'gi', 'nao', 'co', 've', 'bao', 'nhieu']);

export function answerLocalQuestion(prompt: string, movies: Movie[]): string | null {
  const query = normalizeAssistantText(prompt);
  if (/(?:huong dan dat ve|cach dat ve|dat ve nhu the nao|lam sao dat ve)/.test(query)) {
    return 'Cách đặt vé: chọn phim, mở lịch chiếu, chọn suất và ghế, kiểm tra thông tin rồi xác nhận. Bạn cần đăng nhập và có kết nối mạng để máy chủ xác minh ghế/giá và mở thanh toán.';
  }
  if (!/(?:noi dung|tom tat|ke ve|thoi luong|bao lau|danh gia|diem|the loai|dien vien|ai dong)/.test(query)) return null;
  const queryTokens = new Set(query.split(/[^a-z0-9]+/).filter(token => token.length > 1 && !movieQuestionStopWords.has(token)));
  const candidates = movies.map(movie => {
    const titleTokens = [...new Set(normalizeAssistantText(movie.title).split(/[^a-z0-9]+/).filter(token => token.length > 1 && !movieQuestionStopWords.has(token)))];
    const matched = titleTokens.filter(token => queryTokens.has(token)).length;
    return { movie, score: titleTokens.length ? matched / titleTokens.length : 0, matched };
  }).filter(item => item.matched > 0).sort((left, right) => right.score - left.score);
  if (!candidates.length) return 'Bạn muốn hỏi thông tin phim nào? Hãy ghi tên phim để mình tra trong dữ liệu đang có trên ứng dụng.';
  if (candidates.length > 1 && candidates[1].score === candidates[0].score) {
    return `Mình tìm thấy nhiều phim có tên gần giống: ${candidates.slice(0, 3).map(item => item.movie.title).join(', ')}. Hãy ghi tên đầy đủ hơn nhé.`;
  }
  if (candidates[0].score < 0.3) return 'Mình chưa xác định được chính xác tên phim. Hãy ghi tên đầy đủ hơn nhé.';
  const movie = candidates[0].movie;
  const details: string[] = [];
  if (/(?:noi dung|tom tat|ke ve)/.test(query)) details.push(movie.overview?.trim() ? `Nội dung ${movie.title}: ${movie.overview.trim()}` : `Ứng dụng hiện chưa có phần giới thiệu cho phim ${movie.title}.`);
  if (/(?:thoi luong|bao lau)/.test(query)) details.push(movie.runtime && movie.runtime > 0 ? `Thời lượng: ${movie.runtime} phút.` : `Ứng dụng hiện chưa có dữ liệu thời lượng của ${movie.title}.`);
  if (/(?:danh gia|diem)/.test(query)) details.push(typeof movie.vote_average === 'number' ? `Điểm đánh giá trong dữ liệu phim: ${movie.vote_average}/10.` : `Ứng dụng hiện chưa có điểm đánh giá cho ${movie.title}.`);
  if (/the loai/.test(query)) {
    const genres = genreNames(movie);
    details.push(genres.length ? `Thể loại: ${genres.join(', ')}.` : `Ứng dụng hiện chưa có thể loại của ${movie.title}.`);
  }
  if (/(?:dien vien|ai dong)/.test(query)) {
    const cast = movie.casts?.map(person => person.name).filter((name): name is string => Boolean(name));
    details.push(cast?.length ? `Diễn viên được lưu trong dữ liệu: ${cast.slice(0, 8).join(', ')}.` : `Ứng dụng hiện chưa có danh sách diễn viên của ${movie.title}.`);
  }
  return details.join(' ');
}

const genreTerms: Record<string, string[]> = {
  action: ['action', 'hanh dong'], comedy: ['comedy', 'phim hai', 'hai huoc'], romance: ['romance', 'lang man', 'tinh cam'],
  horror: ['horror', 'kinh di', 'ma'], animation: ['animation', 'hoat hinh'], family: ['family', 'gia dinh', 'tre em'],
  thriller: ['thriller', 'giat gan', 'toi pham'], drama: ['drama', 'tam ly', 'chinh kich'],
};
const ignored = new Set(['phim', 'xem', 'muon', 'toi', 'nay', 'mai', 'cho', 'minh', 'mot', 'bo', 've', 'ghe', 'suat', 'chieu', 'luc', 'gio', 'sau', 'truoc', 'ngan', 'sach', 'duoi', 'da', 'ngoi', 'giua', 'rap', 'nguoi', 'ban', 'di', 'can', 'hom', 'cuoi', 'tuan', 'sang', 'buoi', 'bay', 'chu', 'nhat', 'toi', 'nhom', 'gan', 'man', 'hinh', 'nghin', 'ngan', 'budget', 'under', 'below', 'khong', 'nhung', 'ngoai', 'qua', 'tu', 'khoang']);
export const normalizeAssistantText = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLowerCase();

export function parsePartySize(query: string): number | null {
  const match = normalizeAssistantText(query).match(/(?:di|cho|can|nhom)?\s*(\d+|mot|hai|ba|bon|tu|nam|one|two|three|four|five)\s*(?:nguoi|ve|ghe|cho)/);
  if (!match) return null;
  const words: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4, tu: 4, nam: 5, one: 1, two: 2, three: 3, four: 4, five: 5 };
  const size = Number(match[1]) || words[match[1]];
  return Number.isFinite(size) ? Math.max(1, Math.min(5, size)) : null;
}

function includesPhrase(query: string, phrase: string): boolean {
  const normalized = ` ${query.replace(/[^a-z0-9]+/g, ' ').trim()} `;
  return normalized.includes(` ${phrase} `);
}

export function parseScreeningPreferences(prompt: string): ScreeningPreferences {
  const query = normalizeAssistantText(prompt);
  const model = inferAssistantLanguage(prompt);
  const specificDate = resolveRequestedDate(query);
  const requestedPartySize = parsePartySize(query);
  const hour = query.match(/(?:sau|tu|luc|khoang)?\s*(\d{1,2})(?::(\d{2}))?\s*(?:gio|h|g)(?:\s*(sang|chieu|toi))?/);
  let hourFrom = hour ? Number(hour[1]) : null;
  if (hourFrom !== null && (hour?.[3] === 'toi' || hour?.[3] === 'chieu') && hourFrom < 12) hourFrom += 12;
  const inferredTimeWindow = hourFrom === null ? model.timeWindow : null;
  if (hourFrom === null && inferredTimeWindow === 'evening') hourFrom = 17;
  if (hourFrom === null && inferredTimeWindow === 'morning') hourFrom = 6;
  if (hourFrom === null && inferredTimeWindow === 'afternoon') hourFrom = 12;
  if (hourFrom === null && inferredTimeWindow === 'late') hourFrom = 21;
  const hourTo = inferredTimeWindow === 'morning' ? 11 : inferredTimeWindow === 'afternoon' ? 17 : inferredTimeWindow === 'evening' ? 23 : inferredTimeWindow === 'late' ? 23 : null;
  const budget = query.match(/(?:duoi|toi da|khong qua|ngan sach|budget|under|below)\s*\$?\s*(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan)?/);
  const budgetNeedsClarification = Boolean(budget?.[2]);
  const maxPrice = budget && !budgetNeedsClarification ? Number(budget[1].replace(',', '.')) : null;
  const excludedGenres = model.excludedGenres;
  const ruleGenres = Object.entries(genreTerms).filter(([, terms]) => terms.some(term => includesPhrase(query, term))).map(([genre]) => genre);
  const genres = [...new Set([...ruleGenres, ...model.genres])].filter(genre => !excludedGenres.includes(genre));
  const seatZone: SeatZone = /giua|trung tam/.test(query) ? 'middle' : /hang dau|phia truoc|gan man hinh/.test(query) ? 'front' : /hang sau|phia sau/.test(query) ? 'back' : model.seatZone;
  const titleTerms = query.split(/\s+/).filter(term => term.length > 2 && !ignored.has(term) && !/^\d+$/.test(term) && !Object.values(genreTerms).flat().includes(term) && !isGenreToken(term));
  return { intent: model.intent, confidence: model.confidence, partySize: requestedPartySize ?? 1, day: /cuoi tuan|thu bay|chu nhat/.test(query) ? 'weekend' : /ngay mai|toi mai/.test(query) ? 'tomorrow' : /hom nay|toi nay/.test(query) ? 'today' : null, specificDate, hourFrom, hourTo, timeWindow: model.timeWindow, maxPrice, budgetNeedsClarification, seatZone, genres, excludedGenres, titleTerms };
}

function averageSentiment(items: AssistantFeedback[]): number {
  return items.length ? items.reduce((sum, item) => sum + item.sentiment, 0) / items.length : 0;
}

function moviePreferenceScore(movie: Movie, feedback: AssistantFeedback[]): number {
  const genres = genreNames(movie).map(normalizeAssistantText);
  const related = feedback.filter(item => item.movieId === movie._id || item.genres.some(genre => genres.includes(normalizeAssistantText(genre))));
  const direct = averageSentiment(related.filter(item => item.movieId === movie._id));
  const genre = averageSentiment(related.filter(item => item.genres.some(value => genres.includes(normalizeAssistantText(value)))));
  return direct * 4 + genre * 3;
}

export function rankMovies(movies: Movie[], preferences: ScreeningPreferences, feedback: AssistantFeedback[] = []): Movie[] {
  const scored = movies.map(movie => {
    const title = normalizeAssistantText(movie.title);
    const text = normalizeAssistantText(`${movie.title} ${movie.overview || ''} ${genreNames(movie).join(' ')}`);
    const genres = genreNames(movie).map(normalizeAssistantText);
    const titleMatch = preferences.titleTerms.filter(term => title.includes(term)).length;
    const textMatch = preferences.titleTerms.filter(term => text.includes(term)).length;
    const genreMatch = preferences.genres.filter(wanted => genres.some(value => value.includes(wanted))).length;
    const excludedMatch = preferences.excludedGenres.some(unwanted => genres.some(value => value.includes(unwanted)));
    return { movie, score: titleMatch * 10 + genreMatch * 5 + textMatch + Number(movie.vote_average || 0) / 100 + moviePreferenceScore(movie, feedback), excludedMatch };
  }).filter(item => !item.excludedMatch && (!preferences.titleTerms.length || item.score > 0 || !preferences.genres.length));
  return scored.sort((a, b) => b.score - a.score).slice(0, 6).map(item => item.movie);
}

function localDate(value: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const get = (type: string) => parts.find(part => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function resolveRequestedDate(query: string): string | null {
  const match = query.match(/\bngay\s+(\d{1,2})(?:\s*[/.\-]\s*(\d{1,2})(?:\s*[/.\-]\s*(20\d{2}))?|\s+thang\s+(\d{1,2}))?(?:\s+(?:nam\s+)?(20\d{2}))?\b/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2] || match[4] || 0);
  const year = Number(match[3] || match[5] || 0);
  if (day < 1 || day > 31 || (month && (month < 1 || month > 12))) return null;
  if (year && !month) return null;
  if (year) {
    const candidate = new Date(Date.UTC(year, month - 1, day));
    if (candidate.getUTCFullYear() !== year || candidate.getUTCMonth() + 1 !== month || candidate.getUTCDate() !== day) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  const now = new Date();
  const todayKey = localDate(now.toISOString());
  const start = new Date(`${todayKey}T12:00:00+07:00`);
  for (let offset = 0; offset <= 366; offset += 1) {
    const candidate = new Date(start.getTime() + offset * 86_400_000);
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' }).formatToParts(candidate);
    const candidateDay = Number(parts.find(part => part.type === 'day')?.value);
    const candidateMonth = Number(parts.find(part => part.type === 'month')?.value);
    if (candidateDay === day && (!month || candidateMonth === month)) return localDate(candidate.toISOString());
  }
  return null;
}

function wantedDate(day: ScreeningPreferences['day']) {
  if (!day) return null;
  const now = new Date();
  const offset = day === 'tomorrow' ? 1 : 0;
  const target = new Date(now.getTime() + offset * 86_400_000);
  const today = localDate(now.toISOString());
  const targetKey = localDate(target.toISOString());
  if (day !== 'weekend') return targetKey;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short' }).format(now);
  const daysUntilSaturday = weekday === 'Sat' ? 0 : weekday === 'Sun' ? 6 : 6 - ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekday);
  const saturday = new Date(now.getTime() + daysUntilSaturday * 86_400_000);
  return localDate(saturday.toISOString()) >= today ? localDate(saturday.toISOString()) : targetKey;
}

export function isShowWithinPreferences(show: ShowTime, preferences: ScreeningPreferences) {
  const timestamp = Date.parse(show.showDateTime);
  if (!Number.isFinite(timestamp) || timestamp <= Date.now()) return false;
  const dayKey = preferences.specificDate || wantedDate(preferences.day);
  const showDate = localDate(show.showDateTime);
  if (dayKey && preferences.day !== 'weekend' && showDate !== dayKey) return false;
  if (preferences.day === 'weekend' && !['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short' }).format(new Date(timestamp)))) return false;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(timestamp));
  const hour = Number(parts.find(part => part.type === 'hour')?.value || 0);
  if (preferences.hourFrom !== null && hour < preferences.hourFrom) return false;
  if (preferences.hourTo !== null && hour > preferences.hourTo) return false;
  return preferences.maxPrice === null || show.showPrice <= preferences.maxPrice;
}

export function findSeatGroup(occupiedSeats: string[], count: number, zone: SeatZone): string[] | null {
  const occupied = new Set(occupiedSeats);
  const rows = zone === 'front' ? ['A', 'B', 'C', 'D'] : zone === 'back' ? ['G', 'H', 'I', 'J'] : zone === 'middle' ? ['C', 'D', 'E', 'F', 'G'] : ['E', 'D', 'F', 'C', 'G', 'B', 'H', 'A', 'I', 'J'];
  const starts = zone === 'middle' ? [5, 4, 6, 3, 7, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (const row of rows) for (const start of starts) {
    const group = Array.from({ length: count }, (_, index) => `${row}${start + index}`);
    if (group[group.length - 1].endsWith('10')) continue;
    if (group.every(seat => !occupied.has(seat))) return group;
  }
  return null;
}

export function suggestAlternativeSeats(occupiedSeats: string[], selectedSeats: string[], count: number, zone: SeatZone): string[] | null {
  const blocked = [...new Set([...occupiedSeats, ...selectedSeats])];
  const alternative = findSeatGroup(blocked, count, zone) || (zone === 'any' ? null : findSeatGroup(blocked, count, 'any'));
  return alternative && alternative.some(seat => !selectedSeats.includes(seat)) ? alternative : null;
}

function showTimeWindow(timestamp: number): PersonalizationTimeWindow {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(timestamp));
  const hour = Number(parts.find(part => part.type === 'hour')?.value || 0);
  return hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'late';
}

export function seatZoneForSeats(seats: string[]): PersonalizationSeatZone {
  const row = seats[0]?.[0] || '';
  return ['A', 'B'].includes(row) ? 'front' : ['H', 'I', 'J'].includes(row) ? 'back' : 'middle';
}

function preferredSeatZone(feedback: AssistantFeedback[]): SeatZone {
  const zones: PersonalizationSeatZone[] = ['front', 'middle', 'back'];
  const ranked = zones.map(zone => ({ zone, score: averageSentiment(feedback.filter(item => item.seatZone === zone)) }))
    .sort((a, b) => b.score - a.score);
  return ranked[0]?.score > 0 ? ranked[0].zone : 'any';
}

export function rankScreenings(movies: Movie[], showsByMovie: Map<string, ShowTime[]>, occupiedByShow: Map<string, string[]>, preferences: ScreeningPreferences, feedback: AssistantFeedback[] = []): ScreeningOption[] {
  const options: ScreeningOption[] = [];
  const seatZone = preferences.seatZone === 'any' ? preferredSeatZone(feedback) : preferences.seatZone;
  for (const movie of movies) for (const show of showsByMovie.get(movie._id) || []) {
    if (!isShowWithinPreferences(show, preferences)) continue;
    const timestamp = Date.parse(show.showDateTime);
    const occupied = occupiedByShow.get(show._id) || [];
    let seats = findSeatGroup(occupied, preferences.partySize, seatZone);
    if (!seats && preferences.seatZone === 'any' && seatZone !== 'any') seats = findSeatGroup(occupied, preferences.partySize, 'any');
    if (!seats) continue;
    const actualZone = seatZoneForSeats(seats);
    const effectiveZone = preferences.seatZone === 'any' ? actualZone : preferences.seatZone;
    const reason = [preferences.day ? 'đúng ngày bạn muốn' : '', preferences.hourFrom !== null ? `bắt đầu từ ${preferences.hourFrom}:00` : '', preferences.maxPrice !== null ? 'nằm trong ngân sách' : '', effectiveZone !== 'any' ? `ghế khu ${effectiveZone === 'middle' ? 'giữa' : effectiveZone === 'front' ? 'trước' : 'sau'}${preferences.seatZone === 'any' ? ' theo sở thích đã lưu' : ''}` : '', `${preferences.partySize} ghế liền nhau còn trống`].filter(Boolean).join(' · ') || 'còn nhóm ghế liền nhau';
    const window = showTimeWindow(timestamp);
    const relatedFeedback = feedback.filter(item => item.timeWindow || item.seatZone !== 'any');
    const timePreference = averageSentiment(relatedFeedback.filter(item => item.timeWindow === window));
    const seatPreference = averageSentiment(relatedFeedback.filter(item => item.seatZone === seatZoneForSeats(seats)));
    const genrePreference = moviePreferenceScore(movie, feedback);
    options.push({ movie, show, seats, reason, score: (preferences.genres.some(genre => genreNames(movie).some(name => normalizeAssistantText(name).includes(genre))) ? 20 : 0) + timePreference * 2 + seatPreference * 2 + genrePreference - timestamp / 1e13 - show.showPrice / 1e6 });
  }
  return options.sort((a, b) => b.score - a.score).slice(0, 5);
}
