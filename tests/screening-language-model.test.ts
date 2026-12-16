import { describe, expect, it, vi } from 'vitest';
import { answerLocalQuestion, isShowWithinPreferences, parseScreeningPreferences, rankMovies } from '../apps/mobile/src/presentation/screeningAssistant';
import { inferAssistantLanguage, inferIntentFromArtifact, isGenreToken, type IntentArtifact } from '../apps/mobile/src/presentation/screeningLanguageModel';

// Synthetic development checks only. These are not human utterances and do not
// count toward the separate 150-utterance held-out evaluation in phase 5.
describe('on-device screening language model', () => {
  it('recognizes Vietnamese intent and slots with or without diacritics', () => {
    const accented = inferAssistantLanguage('Tối nay tìm hai ghế giữa cho phim hài');
    const plain = inferAssistantLanguage('Toi nay tim hai ghe giua cho phim hai');
    expect(accented.intent).toBe('find_screening');
    expect(accented.seatZone).toBe('middle');
    expect(accented.genres).toContain('comedy');
    expect(plain.intent).toBe(accented.intent);
    expect(plain.genres).toContain('comedy');
  });

  it('tolerates a small genre typo and honors genre negation', () => {
    expect(isGenreToken('comdey')).toBe(true);
    const preferences = parseScreeningPreferences('phim comdey nhưng không kinh dị');
    expect(preferences.genres).toContain('comedy');
    expect(preferences.excludedGenres).toContain('horror');
    expect(preferences.titleTerms).not.toContain('comdey');
  });

  it('does not confuse the number hai or man hinh with comedy or horror genres', () => {
    const seats = inferAssistantLanguage('Tìm suất chiếu hôm nay chọn ghế gần màn hình cho hai vé');
    expect(seats.genres).not.toContain('comedy');
    expect(seats.genres).not.toContain('horror');
    expect(parseScreeningPreferences('Kinh dị không phải gu của mình, giới thiệu phim hài nhé').excludedGenres).toContain('horror');
    expect(parseScreeningPreferences('Kinh dị không phải gu của mình, giới thiệu phim hài nhé').genres).toContain('comedy');
  });

  it('parses common Vietnamese number words as party size', () => {
    expect(parseScreeningPreferences('Tối nay hai vé').partySize).toBe(2);
    expect(parseScreeningPreferences('Tìm ba ghế liền nhau').partySize).toBe(3);
  });

  it('infers a time window from an explicit clock suffix', () => {
    expect(inferAssistantLanguage('Phim nào chiếu hôm nay lúc 9 giờ sáng').timeWindow).toBe('morning');
  });

  it('recognizes recommendation language while keeping schedule requests higher priority', () => {
    expect(inferAssistantLanguage('Giới thiệu phim hài nhé').intent).toBe('recommend_movie');
    expect(inferAssistantLanguage('Phim nào chiếu hôm nay lúc 9 giờ sáng').intent).toBe('find_screening');
  });

  it('clearly marks the current runtime as a prototype until a human trained artifact is installed', () => {
    expect(inferAssistantLanguage('Xin chào').inferenceMode).toBe('prototype');
  });

  it('runs a valid human-trained linear artifact and rejects synthetic artifacts', () => {
    const model: IntentArtifact = { schemaVersion: 1, status: 'trained', trainingSource: 'human', classes: ['find_screening', 'recommend_movie', 'find_seats', 'unknown'],
      ngrams: ['ph'], idf: [1], coefficients: [[-8], [8], [-8], [-8]], intercepts: [0, 0, 0, 0], confidenceThreshold: 0.5,
      normalizationVersion: 'nfd-strip-marks-v1', ngramRange: [2, 5] };
    expect(inferIntentFromArtifact('phim', model)?.intent).toBe('recommend_movie');
    expect(inferIntentFromArtifact('phim', { ...model, trainingSource: 'synthetic' })).toBeNull();
  });

  it('answers movie fact questions only from fields present in the local catalog', () => {
    const movies = [{ _id: 'dune', title: 'Dune: Part Three', overview: 'A story from the desert.', runtime: 110, vote_average: 8.1, genres: ['Adventure'] }];
    expect(answerLocalQuestion('Thời lượng Dune bao lâu?', movies)).toContain('110 phút');
    expect(answerLocalQuestion('Nội dung Dune là gì?', movies)).toContain('A story from the desert.');
    expect(answerLocalQuestion('Điểm đánh giá Dune?', movies)).toContain('8.1/10');
    expect(answerLocalQuestion('Thời lượng phim chưa biết?', movies)).toContain('Bạn muốn hỏi thông tin phim nào');
    expect(answerLocalQuestion('Hướng dẫn đặt vé cho tôi', movies)).toContain('cần đăng nhập và có kết nối mạng');
  });

  it('filters all suggested screenings to the requested calendar day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T12:00:00+07:00'));
    try {
      const preferences = parseScreeningPreferences('Tìm 2 ghế sát nhau ngày 22');
      expect(preferences.specificDate).toBe('2026-12-22');
      expect(parseScreeningPreferences('Phim ngày 5').specificDate).toBe('2027-01-05');
      expect(parseScreeningPreferences('Lịch ngày 22 tháng 12 năm 2026').specificDate).toBe('2026-12-22');
      expect(parseScreeningPreferences('Lịch ngày 22/12/2026').specificDate).toBe('2026-12-22');
      const show = (day: number) => ({ _id: String(day), showDateTime: `2026-12-${day}T19:00:00+07:00`, showPrice: 100000 });
      expect([19, 21, 22, 24].filter(day => isShowWithinPreferences(show(day), preferences))).toEqual([22]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps exact date, time and ticket rules while understanding time windows', () => {
    const preferences = parseScreeningPreferences('ngày mai sau 19 giờ, 3 vé, buổi tối');
    expect(preferences.day).toBe('tomorrow');
    expect(preferences.hourFrom).toBe(19);
    expect(preferences.partySize).toBe(3);
    expect(preferences.timeWindow).toBe('evening');
    expect(preferences.hourTo).toBeNull(); // Explicit hour wins over a broad time-window slot.
    const evening = parseScreeningPreferences('phim buổi tối');
    expect(evening.hourFrom).toBe(17);
    expect(evening.hourTo).toBe(23);
  });

  it('filters explicitly excluded genres from movie suggestions', () => {
    const preferences = parseScreeningPreferences('phim hài, không kinh dị');
    const movies = [
      { _id: 'comedy', title: 'Funny Day', genres: ['Comedy'] },
      { _id: 'horror', title: 'Funny Night', genres: ['Comedy', 'Horror'] },
    ];
    expect(rankMovies(movies, preferences).map(movie => movie._id)).toEqual(['comedy']);
  });
});
