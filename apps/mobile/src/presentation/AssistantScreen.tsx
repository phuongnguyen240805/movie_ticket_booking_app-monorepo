import { useEffect, useRef, useState } from 'react';
import { Alert, Image, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, Searchbar, Text } from 'react-native-paper';
import * as Crypto from 'expo-crypto';
import * as Network from 'expo-network';
import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import type { AssistantFeedback, AssistantFeedbackStore, CachedScreening, Movie, ScreeningCache } from '@movie/domain';
import { formatCacheAge, genreNames, isCacheFresh, SCREENING_MAX_AGE_MS, SCREENING_SEAT_LAYOUT, SEAT_STATUS_MAX_AGE_MS } from '@movie/domain';
import { localizeGenre } from './localizeGenre';
import { inferAssistantLanguage } from './screeningLanguageModel';
import type { createApiClient, ShowTime } from '@movie/api-client';
import { answerLocalQuestion, isShowWithinPreferences, parseScreeningPreferences, rankMovies, rankScreenings, seatZoneForSeats, suggestAlternativeSeats, type ScreeningOption, type ScreeningPreferences } from './screeningAssistant';
const poster = (path?: string | null) => path ? `https://image.tmdb.org/t/p/w500${path}` : undefined;
const formatPrice = (amount: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount);

type ApiClient = ReturnType<typeof createApiClient>;
type ScreeningSuggestion = ScreeningOption & { showRefreshedAt: string; seatsRefreshedAt: string | null };
const onlineState = (state: Network.NetworkState) => state.isConnected === true && state.isInternetReachable === true;

async function withConcurrency<T>(items: T[], concurrency: number, task: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++];
      await task(current);
    }
  }));
}

export function AssistantScreen({ movies, api, userId, screeningCache, assistantFeedback, catalogRefreshedAt, onSignIn, onPaymentReturn }: { movies: Movie[]; api: ApiClient | null; userId: string | null; screeningCache: ScreeningCache | null; assistantFeedback: AssistantFeedbackStore | null; catalogRefreshedAt: string | null; onSignIn(): void; onPaymentReturn(status: 'success' | 'cancelled'): void }) {
  const [prompt, setPrompt] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [results, setResults] = useState<ScreeningSuggestion[]>([]);
  const [cachedScreenings, setCachedScreenings] = useState<CachedScreening[]>([]);
  const [preferences, setPreferences] = useState<ScreeningPreferences | null>(null);
  const [loading, setLoading] = useState(false);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [hasInternet, setHasInternet] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState('');
  const [analysisSummary, setAnalysisSummary] = useState('');
  const [feedbackRows, setFeedbackRows] = useState<AssistantFeedback[]>([]);
  const [confirmationRequired, setConfirmationRequired] = useState<string[]>([]);
  const bookingRequest = useRef<{ payload: string; key: string } | null>(null);

  useEffect(() => {
    let active = true;
    const update = (state: Network.NetworkState) => { if (active) setHasInternet(onlineState(state)); };
    void Network.getNetworkStateAsync().then(update).catch(() => { if (active) setHasInternet(false); });
    const subscription = Network.addNetworkStateListener(update);
    const freshnessClock = setInterval(() => { if (active) setNow(Date.now()); }, 30_000);
    void screeningCache?.readAll().then(rows => { if (active) setCachedScreenings(rows); }).catch(() => undefined);
    void assistantFeedback?.read().then(rows => { if (active) setFeedbackRows(rows); }).catch(() => undefined);
    return () => { active = false; clearInterval(freshnessClock); subscription.remove(); };
  }, [screeningCache, assistantFeedback]);

  const saveFeedback = async (movie: Movie, sentiment: 1 | -1, option?: ScreeningOption) => {
    if (!assistantFeedback) { setMessage('Chưa khởi tạo được bộ nhớ sở thích trên thiết bị.'); return; }
    const hour = option ? Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(option.show.showDateTime)).find(part => part.type === 'hour')?.value || 0) : null;
    const timeWindow = hour === null ? null : hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : hour < 21 ? 'evening' : 'late';
    const row = option?.seats[0]?.[0] || '';
    const seatZone = !option ? 'any' : ['A', 'B'].includes(row) ? 'front' : ['H', 'I', 'J'].includes(row) ? 'back' : 'middle';
    try {
      await assistantFeedback.add({ movieId: movie._id, genres: genreNames(movie), timeWindow, seatZone, sentiment, createdAt: new Date().toISOString() });
      setFeedbackRows(await assistantFeedback.read());
      setMessage(sentiment > 0 ? 'Đã lưu phản hồi trên thiết bị. Gợi ý tiếp theo sẽ học từ lựa chọn này.' : 'Đã lưu phản hồi trên thiết bị. Gợi ý tiếp theo sẽ giảm ưu tiên lựa chọn tương tự.');
    } catch (error) { setMessage(error instanceof Error ? `Không lưu được sở thích trên thiết bị: ${error.message}` : 'Không lưu được sở thích trên thiết bị.'); }
  };

  const clearFeedback = () => Alert.alert('Xóa sở thích đã lưu?', 'Thao tác này chỉ xóa hồ sơ gợi ý trên thiết bị.', [
    { text: 'Hủy', style: 'cancel' },
    { text: 'Xóa', style: 'destructive', onPress: () => { void assistantFeedback?.clear().then(() => { setFeedbackRows([]); setMessage('Đã xóa hồ sơ sở thích trên thiết bị.'); }).catch(() => setMessage('Không xóa được hồ sơ sở thích.')); } },
  ]);

  const syncOfflineData = async () => {
    if (!hasInternet || !api || !screeningCache || syncing) {
      setMessage('Cần kết nối Internet để đồng bộ dữ liệu dùng khi ngoại tuyến.');
      return;
    }
    setSyncing(true); setMessage(''); setSyncProgress('Đang tải lịch chiếu…');
    let failedSchedules = 0;
    let failedSeats = 0;
    let completedSeats = 0;
    try {
      await withConcurrency(movies, 3, async movie => {
        try {
          const response = await api.getShows(movie._id);
          await screeningCache.replaceMovieShows(movie._id, response.shows, new Date().toISOString(), SCREENING_SEAT_LAYOUT);
        } catch { failedSchedules += 1; }
      });
      let rows = await screeningCache.readForMovies(movies.map(movie => movie._id));
      const upcoming = rows.filter(row => Date.parse(row.show.showDateTime) > Date.now());
      setSyncProgress(`Đang cập nhật trạng thái ghế (0/${upcoming.length})…`);
      await withConcurrency(upcoming, 3, async row => {
        try {
          const response = await api.getOccupiedSeats(row.show._id);
          await screeningCache.saveOccupiedSeats(row.show._id, response.occupiedSeats, new Date().toISOString());
        } catch { failedSeats += 1; }
        completedSeats += 1;
        setSyncProgress(`Đang cập nhật trạng thái ghế (${completedSeats}/${upcoming.length})…`);
      });
      rows = await screeningCache.readForMovies(movies.map(movie => movie._id));
      setCachedScreenings(rows);
      const latestSchedules = new Set(rows.map(row => row.movieId)).size;
      const latestSeatStatuses = rows.filter(row => row.seatsRefreshedAt && isCacheFresh(row.seatsRefreshedAt, SEAT_STATUS_MAX_AGE_MS)).length;
      setMessage(`Đã lưu dữ liệu ${latestSchedules}/${movies.length} phim, ${latestSeatStatuses}/${upcoming.length} trạng thái ghế${failedSchedules || failedSeats ? `. Lỗi tải: ${failedSchedules} lịch, ${failedSeats} trạng thái ghế.` : '.'}`);
    } catch (error) {
      setMessage(error instanceof Error ? `Không đồng bộ được dữ liệu offline: ${error.message}` : 'Không đồng bộ được dữ liệu offline.');
    } finally { setSyncing(false); setSyncProgress(''); }
  };

  const ask = async (value = prompt) => {
    const text = value.trim();
    if (!text || loading) return;
    setPrompt(value); setSubmitted(text); setMessage(''); setResults([]); setConfirmationRequired([]); setLoading(true);
    try {
      const clock = () => globalThis.performance?.now?.() ?? Date.now();
      const modelStarted = clock();
      const modelResult = inferAssistantLanguage(text);
      const modelMs = clock() - modelStarted;
      const combinedStarted = clock();
      const criteria = parseScreeningPreferences(text);
      const combinedMs = clock() - combinedStarted;
      setPreferences(criteria);
      const localAnswer = answerLocalQuestion(text, movies);
      if (localAnswer) {
        setAnalysisSummary('Trả lời cục bộ · dùng thông tin có sẵn trong danh mục phim trên thiết bị');
        setMessage(localAnswer);
        return;
      }
      if (!screeningCache) throw new Error('Chưa khởi tạo được bộ nhớ lịch chiếu trên thiết bị.');
      const intentLabels = { find_screening: 'tìm suất chiếu', recommend_movie: 'gợi ý phim', find_seats: 'tìm ghế', unknown: 'chưa rõ ý định' };
      const modelLabels = { 'trained-model': 'mô hình đã huấn luyện', prototype: 'bản prototype', rules: 'quy tắc' };
      const dateLabel = criteria.specificDate ? ` · ngày ${criteria.specificDate.split('-').reverse().join('/')}` : '';
      setAnalysisSummary(`Phân tích trên thiết bị (${modelLabels[modelResult.inferenceMode]}) · ${intentLabels[modelResult.intent]}${dateLabel} · tin cậy ${Math.round(modelResult.confidence * 100)}% · model ${modelMs.toFixed(1)} ms · kết hợp ${combinedMs.toFixed(1)} ms`);
      if (criteria.budgetNeedsClarification) throw new Error('Hãy nhập ngân sách theo cùng đơn vị với giá vé trên ứng dụng, ví dụ “dưới 150”, để trợ lý lọc chính xác.');
      const candidates = rankMovies(movies, criteria, feedbackRows);
      if (!candidates.length) {
        setMessage(criteria.intent === 'unknown' || criteria.confidence < 0.24
          ? 'Mình chưa hiểu rõ yêu cầu. Bạn muốn tìm phim, chọn suất chiếu hay tìm ghế? Có thể ghi tên phim, thể loại, ngày/giờ hoặc số ghế.'
          : 'Chưa tìm được phim phù hợp trong danh sách. Hãy thử ghi tên phim hoặc thể loại.');
        return;
      }
      if (hasInternet && api) {
        await Promise.all(candidates.map(async movie => {
          try {
            const response = await api.getShows(movie._id);
            await screeningCache.replaceMovieShows(movie._id, response.shows, new Date().toISOString(), SCREENING_SEAT_LAYOUT);
          } catch { /* Read the last saved schedule when this request is unavailable. */ }
        }));
      }
      let rows = await screeningCache.readForMovies(candidates.map(movie => movie._id));
      let candidateRows = rows.filter(row => isShowWithinPreferences(row.show, criteria))
        .sort((a, b) => Date.parse(a.show.showDateTime) - Date.parse(b.show.showDateTime)).slice(0, 14);
      if (hasInternet && api && candidateRows.length) {
        await Promise.all(candidateRows.map(async row => {
          try {
            const response = await api.getOccupiedSeats(row.show._id);
            await screeningCache.saveOccupiedSeats(row.show._id, response.occupiedSeats, new Date().toISOString());
          } catch { /* A saved seat snapshot may still support a clearly marked suggestion. */ }
        }));
        rows = await screeningCache.readForMovies(candidates.map(movie => movie._id));
        candidateRows = rows.filter(row => row.occupiedSeats !== null && isShowWithinPreferences(row.show, criteria))
          .sort((a, b) => Date.parse(a.show.showDateTime) - Date.parse(b.show.showDateTime)).slice(0, 14);
      }
      setCachedScreenings(rows);
      const showsByMovie = new Map<string, ShowTime[]>(candidates.map(movie => [movie._id, []]));
      const occupiedByShow = new Map<string, string[]>();
      const rowByShow = new Map<string, CachedScreening>();
      for (const row of candidateRows) {
        showsByMovie.get(row.movieId)?.push(row.show);
        occupiedByShow.set(row.show._id, row.occupiedSeats ?? []);
        rowByShow.set(row.show._id, row);
      }
      if (!candidateRows.length) {
        const hasSchedule = rows.some(row => isShowWithinPreferences(row.show, criteria));
        setMessage(hasSchedule
          ? 'Chưa có trạng thái ghế đã lưu cho các suất này. Kết nối mạng rồi tìm lại để tải ghế.'
          : (hasInternet ? 'Chưa có suất chiếu sắp tới cho phim phù hợp.' : 'Chưa có lịch chiếu phù hợp trong dữ liệu đã lưu. Kết nối mạng để đồng bộ lịch.'));
        return;
      }
      const options = rankScreenings(candidates, showsByMovie, occupiedByShow, criteria, feedbackRows).map(option => {
        const row = rowByShow.get(option.show._id)!;
        return { ...option, showRefreshedAt: row.showRefreshedAt, seatsRefreshedAt: row.seatsRefreshedAt };
      });
      setResults(options);
      if (!options.length) setMessage('Không tìm thấy nhóm ghế phù hợp theo trạng thái đã lưu. Thử đổi giờ, số vé hoặc vị trí ghế.');
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Chưa lấy được lịch chiếu và ghế.'); }
    finally { setLoading(false); }
  };
  const book = async (option: ScreeningSuggestion) => {
    if (!hasInternet) { setMessage('Đang ngoại tuyến. Gợi ý chỉ để tham khảo; cần kết nối mạng để xác minh ghế và thanh toán.'); return; }
    if (!userId) { onSignIn(); return; }
    if (!api || !preferences || bookingId) return;
    setBookingId(option.show._id); setMessage('');
    try {
      const network = await Network.getNetworkStateAsync();
      if (!onlineState(network)) { setHasInternet(false); setMessage('Mạng vừa ngắt. Chưa tạo đặt vé; hãy kết nối lại rồi thử lại.'); return; }
      const refreshedAt = new Date().toISOString();
      const latestSchedule = await api.getShows(option.movie._id);
      await screeningCache?.replaceMovieShows(option.movie._id, latestSchedule.shows, refreshedAt, SCREENING_SEAT_LAYOUT);
      const latestShow = latestSchedule.shows.find(show => show._id === option.show._id);
      if (!latestShow || Date.parse(latestShow.showDateTime) <= Date.now()) {
        setResults(current => current.filter(item => item.show._id !== option.show._id));
        setMessage('Suất này không còn trong lịch chiếu sắp tới. Hãy tìm lại để xem các lựa chọn mới nhất.');
        return;
      }
      if (Date.parse(latestShow.showDateTime) !== Date.parse(option.show.showDateTime) || latestShow.showPrice !== option.show.showPrice) {
        setResults(current => current.map(item => item.show._id === option.show._id ? { ...item, show: latestShow, showRefreshedAt: refreshedAt, seatsRefreshedAt: null } : item));
        setConfirmationRequired(current => current.includes(option.show._id) ? current : [...current, option.show._id]);
        setMessage('Lịch hoặc giá suất chiếu vừa thay đổi. Đã cập nhật thông tin; vui lòng kiểm tra rồi xác nhận lại.');
        return;
      }
      const occupied = (await api.getOccupiedSeats(option.show._id)).occupiedSeats;
      await screeningCache?.saveOccupiedSeats(option.show._id, occupied, refreshedAt);
      const unavailable = option.seats.some(seat => occupied.includes(seat));
      if (unavailable) {
        const requestedZone = preferences.seatZone === 'any' ? seatZoneForSeats(option.seats) : preferences.seatZone;
        const alternative = suggestAlternativeSeats(occupied, option.seats, preferences.partySize, requestedZone);
        if (alternative) {
          setResults(current => current.map(item => item.show._id === option.show._id ? { ...item, seats: alternative, seatsRefreshedAt: refreshedAt } : item));
          setConfirmationRequired(current => current.includes(option.show._id) ? current : [...current, option.show._id]);
          setMessage(`Ghế ${option.seats.join(', ')} vừa được chọn. Ghế thay thế ${alternative.join(', ')} đã kiểm tra; xem lại rồi nhấn xác nhận một lần nữa.`);
        } else {
          setResults(current => current.filter(item => item.show._id !== option.show._id));
          setConfirmationRequired(current => current.filter(id => id !== option.show._id));
          setMessage('Các ghế vừa chọn đã bán và không còn nhóm ghế liền nhau phù hợp trong khu vực này. Hãy tìm suất khác.');
        }
        return;
      }
      const returnUrl = makeRedirectUri({ path: 'payment-return' });
      const payload = JSON.stringify([option.show._id, option.seats]);
      if (bookingRequest.current?.payload !== payload) bookingRequest.current = { payload, key: Crypto.randomUUID() };
      const result = await api.createBooking(option.show._id, option.seats, bookingRequest.current.key, returnUrl);
      setConfirmationRequired(current => current.filter(id => id !== option.show._id));
      const checkoutNetwork = await Network.getNetworkStateAsync();
      if (!onlineState(checkoutNetwork)) {
        setHasInternet(false);
        setMessage('Mạng vừa ngắt nên chưa mở trang thanh toán. Kết nối lại để kiểm tra vé trong tab Vé của tôi.');
        return;
      }
      const browser = await WebBrowser.openAuthSessionAsync(result.checkoutUrl, returnUrl);
      if (browser.type === 'success') {
        const status = new URL(browser.url).searchParams.get('checkout');
        onPaymentReturn(status === 'cancelled' ? 'cancelled' : 'success');
      } else if (browser.type === 'dismiss') setMessage('Đã đóng thanh toán. Bạn có thể kiểm tra trạng thái tại tab Vé của tôi.');
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (code === 'SEAT_TAKEN' && api) {
        bookingRequest.current = null;
        try {
          const occupied = (await api.getOccupiedSeats(option.show._id)).occupiedSeats;
          const refreshedAt = new Date().toISOString();
          await screeningCache?.saveOccupiedSeats(option.show._id, occupied, refreshedAt);
          const requestedZone = preferences.seatZone === 'any' ? seatZoneForSeats(option.seats) : preferences.seatZone;
          const alternative = suggestAlternativeSeats(occupied, option.seats, preferences.partySize, requestedZone);
          if (alternative) {
            setResults(current => current.map(item => item.show._id === option.show._id ? { ...item, seats: alternative, seatsRefreshedAt: refreshedAt } : item));
            setConfirmationRequired(current => current.includes(option.show._id) ? current : [...current, option.show._id]);
            setMessage(`Máy chủ vừa báo ghế đã bán. Ghế thay thế ${alternative.join(', ')} đã tải lại; kiểm tra rồi xác nhận lại nếu bạn muốn.`);
          } else {
            setResults(current => current.filter(item => item.show._id !== option.show._id));
            setConfirmationRequired(current => current.filter(id => id !== option.show._id));
            setMessage('Ghế đã bán và hiện không còn nhóm ghế thay thế phù hợp. Hãy tìm suất khác.');
          }
          return;
        } catch { /* Fall through to the request error below if the seat refresh also failed. */ }
      }
      setMessage(error instanceof Error ? `${error.message} Chưa mở thanh toán; hãy tải lại gợi ý rồi thử lại.` : 'Không tạo được lượt đặt vé. Chưa mở thanh toán; hãy tải lại gợi ý.');
    }
    finally { setBookingId(null); }
  };
  const newestSchedule = cachedScreenings.reduce<string | null>((latest, row) => !latest || Date.parse(row.showRefreshedAt) > Date.parse(latest) ? row.showRefreshedAt : latest, null);
  const newestSeats = cachedScreenings.reduce<string | null>((latest, row) => row.seatsRefreshedAt && (!latest || Date.parse(row.seatsRefreshedAt) > Date.parse(latest)) ? row.seatsRefreshedAt : latest, null);
  return <ScrollView contentContainerStyle={styles.page}>
    <Text variant="headlineMedium" style={styles.title}>Trợ lý chọn suất và ghế</Text>
    <Text style={styles.subhead}>Mô tả phim/thể loại, ngày giờ, ngân sách, số vé và vị trí ghế. Phân tích chạy trên điện thoại; lịch và trạng thái ghế được đồng bộ từ máy chủ rồi lưu cục bộ.</Text>
    <Card style={styles.statusCard}><Card.Content style={styles.profileContent}>
      <View style={styles.profileCopy}><Text variant="titleSmall">Sở thích trên thiết bị</Text><Text style={styles.subhead}>{feedbackRows.length ? `${feedbackRows.length} phản hồi đã lưu cục bộ; dùng để xếp hạng gợi ý.` : 'Chưa có dữ liệu cá nhân hóa. Hãy đánh giá phim hoặc suất được gợi ý.'}</Text></View>
      <Button compact mode="text" disabled={!feedbackRows.length} onPress={clearFeedback}>Xóa dữ liệu</Button>
    </Card.Content></Card>
    <Card style={styles.statusCard}><Card.Content style={styles.statusContent}>
      <Text>{hasInternet ? '● Đang trực tuyến' : '○ Đang ngoại tuyến'}</Text>
      <Text style={styles.subhead}>Phim: {formatCacheAge(catalogRefreshedAt, now)}{catalogRefreshedAt && !isCacheFresh(catalogRefreshedAt, SCREENING_MAX_AGE_MS, now) ? ' · catalog đã cũ hơn 24 giờ' : ''}</Text>
      <Text style={styles.subhead}>Lịch: {formatCacheAge(newestSchedule, now)}{newestSchedule && !isCacheFresh(newestSchedule, SCREENING_MAX_AGE_MS, now) ? ' · đã cũ hơn 24 giờ' : ''}</Text>
      <Text style={styles.subhead}>Ghế: {formatCacheAge(newestSeats, now)}{newestSeats && !isCacheFresh(newestSeats, SEAT_STATUS_MAX_AGE_MS, now) ? ' · chưa xác minh (>5 phút)' : !hasInternet && newestSeats ? ' · chỉ cache, chưa xác minh trực tiếp' : ''}</Text>
    </Card.Content></Card>
    <Button icon="download" mode="outlined" loading={syncing} disabled={syncing || !hasInternet || !movies.length} onPress={() => void syncOfflineData()}>
      {syncing ? syncProgress || 'Đang đồng bộ…' : 'Đồng bộ dữ liệu offline'}
    </Button>
    <Searchbar value={prompt} onChangeText={setPrompt} placeholder="Ví dụ: phim hài tối nay sau 7 giờ, 2 ghế giữa" accessibilityLabel="Mô tả suất chiếu và ghế muốn chọn" onSubmitEditing={() => void ask()} />
    <Button mode="contained" icon="creation" loading={loading} disabled={!prompt.trim() || loading} onPress={() => void ask()}>Tìm suất và ghế</Button>
    <Text variant="titleMedium">Thử nhanh</Text>
    <View style={styles.chips}>{['Tối nay, 2 ghế giữa', 'Ngày mai sau 19 giờ', 'Phim hài cuối tuần', '2 ghế phía sau'].map(value => <Chip key={value} onPress={() => void ask(value)}>{value}</Chip>)}</View>
    {loading ? <View style={styles.loading}><ActivityIndicator /><Text>Đang lấy suất chiếu và kiểm tra ghế trống…</Text></View> : null}
    {submitted ? <><Text style={styles.subhead}>{analysisSummary}</Text><Text style={styles.subhead}>{results.length ? `Đề xuất cho: “${submitted}”` : message || 'Đang tìm lựa chọn phù hợp…'}</Text></> : <Text style={styles.subhead}>Trợ lý lọc lịch chiếu và tìm nhóm ghế liền nhau còn trống. Bạn xác nhận trước khi thanh toán.</Text>}
    {results.map(option => <Card key={`${option.show._id}-${option.seats.join('-')}`} style={styles.card}>
      {poster(option.movie.backdrop_path || option.movie.poster_path) ? <Card.Cover source={{ uri: poster(option.movie.backdrop_path || option.movie.poster_path) }} style={styles.poster} /> : null}
      <Card.Content style={styles.cardContent}><Text variant="titleMedium">{option.movie.title}</Text>
        <Text style={styles.subhead}>{genreNames(option.movie).map(localizeGenre).join(' · ') || 'Phim điện ảnh'}</Text>
        <Text>{new Date(option.show.showDateTime).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'long', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit' })}</Text>
        <Text>Ghế đề xuất: {option.seats.join(', ')} · {formatPrice(option.show.showPrice)} / ghế</Text>
        <Text style={styles.subhead}>Lịch đồng bộ {formatCacheAge(option.showRefreshedAt, now)}{!isCacheFresh(option.showRefreshedAt, SCREENING_MAX_AGE_MS, now) ? ' · lịch đã cũ hơn 24 giờ' : ''}</Text>
        <Text style={hasInternet && isCacheFresh(option.seatsRefreshedAt, SEAT_STATUS_MAX_AGE_MS, now) ? styles.fresh : styles.stale}>{hasInternet && isCacheFresh(option.seatsRefreshedAt, SEAT_STATUS_MAX_AGE_MS, now) ? `Ghế vừa kiểm tra ${formatCacheAge(option.seatsRefreshedAt, now)}` : `Ghế chưa xác minh · ${formatCacheAge(option.seatsRefreshedAt, now)}${hasInternet ? '' : ' · gợi ý từ cache'}`}</Text>
        <Text style={styles.subhead}>{option.reason}</Text>
        <View style={styles.feedbackRow}>
          <Button compact icon="thumb-up-outline" onPress={() => void saveFeedback(option.movie, 1)}>Hợp phim</Button>
          <Button compact icon="thumb-down-outline" onPress={() => void saveFeedback(option.movie, -1)}>Không hợp</Button>
        </View>
        <View style={styles.feedbackRow}>
          <Button compact icon="star-outline" onPress={() => void saveFeedback(option.movie, 1, option)}>Hợp suất và ghế</Button>
          <Button compact icon="star-off-outline" onPress={() => void saveFeedback(option.movie, -1, option)}>Không hợp</Button>
        </View>
        <Button icon="ticket-confirmation" mode="contained" loading={bookingId === option.show._id} disabled={Boolean(bookingId) || !hasInternet} onPress={() => void book(option)}>{!hasInternet ? 'Cần mạng để xác minh và đặt vé' : userId ? confirmationRequired.includes(option.show._id) ? 'Xác nhận ghế và tiếp tục' : 'Chọn ghế và thanh toán' : 'Đăng nhập để đặt vé'}</Button>
      </Card.Content>
    </Card>)}
    {message && !loading ? <Text accessibilityRole="alert" style={styles.note}>{message}</Text> : null}
    <Text style={styles.note}>Khi ngoại tuyến, gợi ý ghế chỉ dựa trên dữ liệu đã lưu và không đảm bảo còn trống. Ghế và giá luôn được máy chủ xác nhận trước khi đặt; app không mở thanh toán khi mất mạng.</Text>
  </ScrollView>;
}

const styles = StyleSheet.create({ page: { padding: 16, paddingBottom: 28, gap: 14 }, title: { fontWeight: '800' }, subhead: { opacity: 0.72 }, chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, statusCard: { backgroundColor: '#171821' }, statusContent: { gap: 5 }, profileContent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }, profileCopy: { flex: 1, gap: 4 }, feedbackRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 2 }, fresh: { color: '#67d391', fontSize: 12 }, stale: { color: '#ffc267', fontSize: 12 }, card: { overflow: 'hidden', borderRadius: 14, backgroundColor: '#1f2937' }, poster: { height: 170 }, cardContent: { paddingTop: 10, paddingBottom: 8, gap: 8 }, loading: { flexDirection: 'row', alignItems: 'center', gap: 10 }, note: { fontSize: 11, opacity: 0.7, textAlign: 'center' } });
