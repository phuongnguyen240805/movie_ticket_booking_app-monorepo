import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, BackHandler, Image, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, Divider, IconButton, Searchbar, Text, useTheme } from 'react-native-paper';
import { WebView } from 'react-native-webview';
import * as Application from 'expo-application';
import * as Crypto from 'expo-crypto';
import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import type { Movie } from '@movie/domain';
import type { createApiClient, ShowTime } from '@movie/api-client';
import { genreNames, SCREENING_SEAT_ROWS, SCREENING_SEATS_PER_ROW, type CatalogSnapshot } from '@movie/domain';
import { localizeGenre } from './localizeGenre';
import { HomeHero } from './HomeHero';

type ApiClient = ReturnType<typeof createApiClient>;
interface Props {
  snapshot: CatalogSnapshot;
  busy: boolean;
  error: string;
  api: ApiClient | null;
  userId: string | null;
  requestedMovieId: string | null;
  onRequestedMovieHandled(): void;
  onRefresh(): void;
  onSignIn(): void;
  onPaymentReturn(status: 'success' | 'cancelled'): void;
  homeSection: 'home' | 'movies' | 'releases' | 'hub';
  globalSearch: string;
  onGlobalSearchChange(value: string): void;
  onOpenReleases(): void;
}

const image = (path?: string | null, size = 'w500') => path ? `https://image.tmdb.org/t/p/${size}${path}` : undefined;
const isApiError = (reason: unknown): reason is Error & { status: number; code: string } =>
  reason instanceof Error && 'status' in reason && typeof reason.status === 'number' && 'code' in reason && typeof reason.code === 'string';
const appId = Application.applicationId?.replace(/[^A-Za-z0-9.-]/g, '') || 'com.moviebooking.capstone';
const youtubeReferrer = `https://${appId}/`;
const youtubeEmbedHtml = (videoId: string) => `<!doctype html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#000}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}</style>
</head><body><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&controls=1&rel=0&iv_load_policy=3" title="Movie trailer" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></body></html>`;
const normalizeSearch = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').toLocaleLowerCase();
const searchStopWords = new Set(['phim', 'movie', 'movies', 'film', 'tim', 'kiem', 'hay', 'tot', 'danh', 'gia', 'cao', 'nhat', 'moi', 'xem', 'muon', 'toi', 'cho', 'va', 'the', 'a', 'an']);
const genreSearchAliases: Record<string, string[]> = {
  action: ['hanh dong', 'chien dau'], adventure: ['phieu luu'], comedy: ['hai', 'hai huoc'],
  romance: ['lang man', 'tinh cam'], horror: ['kinh di', 'ma'], animation: ['hoat hinh'],
  family: ['gia dinh', 'tre em'], thriller: ['giat gan'], drama: ['tam ly', 'chinh kich'],
  documentary: ['tai lieu'], sciencefiction: ['khoa hoc vien tuong', 'sci fi'],
};

function movieSearchText(movie: Movie) {
  const genres = genreNames(movie);
  const normalizedGenres = genres.map(normalizeSearch);
  const aliases = Object.entries(genreSearchAliases).flatMap(([genre, words]) =>
    normalizedGenres.some(name => name.replace(/\s+/g, '') === genre) ? words : []);
  return normalizeSearch(`${movie.title} ${movie.overview || ''} ${genres.join(' ')} ${aliases.join(' ')}`);
}

export function CatalogScreen({ snapshot, busy, error, api, userId, requestedMovieId, onRequestedMovieHandled, onRefresh, onSignIn, onPaymentReturn, homeSection, globalSearch, onGlobalSearchChange, onOpenReleases }: Props) {
  const [selected, setSelected] = useState<Movie | null>(null);
  const [genre, setGenre] = useState('');
  const [sortMode, setSortMode] = useState<'newest' | 'oldest' | 'rating'>('newest');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [calendarVisible, setCalendarVisible] = useState(false);
  const [expandedMovieId, setExpandedMovieId] = useState<string | null>(null);
  const [hubDetails, setHubDetails] = useState<{ movieId: string; movie: Movie; shows: ShowTime[]; loading: boolean; error: string } | null>(null);
  const [trailerLoadingId, setTrailerLoadingId] = useState<string | null>(null);
  const [activeTrailer, setActiveTrailer] = useState<{ key: string; title: string } | null>(null);
  const [trailerError, setTrailerError] = useState('');
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [shows, setShows] = useState<ShowTime[]>([]);
  const [selectedShow, setSelectedShow] = useState<ShowTime | null>(null);
  const [occupied, setOccupied] = useState<string[]>([]);
  const [seats, setSeats] = useState<string[]>([]);
  const [loadingShows, setLoadingShows] = useState(false);
  const [loadingSeats, setLoadingSeats] = useState(false);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const requestKey = useRef<{ payload: string; key: string } | null>(null);
  const theme = useTheme();

  useEffect(() => {
    let active = true;
    if (!userId || !api) { setFavoriteIds([]); return () => { active = false; }; }
    let syncing = false;
    const sync = async () => {
      if (syncing) return;
      syncing = true;
      try {
        const result = await api.getFavorites();
        if (active) setFavoriteIds(result.movies.map(movie => movie._id));
      } catch { /* Keep the last known favorite state during a temporary API failure. */ }
      finally { syncing = false; }
    };
    void sync();
    const appState = AppState.addEventListener('change', state => { if (state === 'active') void sync(); });
    const poll = setInterval(() => { if (AppState.currentState === 'active') void sync(); }, 60_000);
    return () => { active = false; clearInterval(poll); appState.remove(); };
  }, [api, userId]);

  useEffect(() => {
    if (!selected) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { setSelected(null); return true; });
    return () => listener.remove();
  }, [selected]);

  const genres = useMemo(() => [...new Set(snapshot.movies.flatMap(genreNames))].sort(), [snapshot.movies]);
  const releaseMonths = useMemo(() => [...new Set(snapshot.movies.map(movie => movie.release_date?.slice(0, 7)).filter((month): month is string => Boolean(month && /^\d{4}-\d{2}$/.test(month))))].sort().reverse(), [snapshot.movies]);
  const activeMonth = releaseMonths.includes(selectedMonth) ? selectedMonth : releaseMonths[0] || '';
  const movies = useMemo(() => {
    const query = normalizeSearch(globalSearch.trim());
    const qualitySearch = /\b(hay|tot|cao|popular|best|rated)\b/.test(query);
    const terms = query.split(/[^a-z0-9]+/).filter(term => term.length > 1 && !searchStopWords.has(term));
    return snapshot.movies.filter(movie => {
      const text = movieSearchText(movie);
      const matchesSearch = !terms.length || terms.every(term => text.includes(term));
      return matchesSearch && (!genre || genreNames(movie).includes(genre)) && (homeSection !== 'releases' || Boolean(activeMonth && (movie.release_date || '').startsWith(activeMonth)));
    }).sort((a, b) => qualitySearch || sortMode === 'rating'
      ? (b.vote_average || 0) - (a.vote_average || 0)
      : (sortMode === 'oldest' ? 1 : -1) * (a.release_date || '').localeCompare(b.release_date || ''));
  }, [snapshot.movies, globalSearch, genre, sortMode, homeSection, activeMonth]);
  const latestReleases = useMemo(() => snapshot.movies.filter(movie => movie.release_date).slice().sort((a, b) => (b.release_date || '').localeCompare(a.release_date || '')).slice(0, 5), [snapshot.movies]);
  const highestRated = useMemo(() => snapshot.movies.slice().sort((a, b) => Number(b.vote_average || 0) - Number(a.vote_average || 0)).slice(0, 3), [snapshot.movies]);
  const monthParts = activeMonth.split('-').map(Number);
  const calendarOffset = activeMonth ? new Date(Date.UTC(monthParts[0], monthParts[1] - 1, 1)).getUTCDay() : 0;
  const calendarLength = activeMonth ? new Date(Date.UTC(monthParts[0], monthParts[1], 0)).getUTCDate() : 0;
  const releaseDays = new Set(movies.map(movie => Number(movie.release_date?.slice(8, 10))).filter(Boolean));

  const openMovie = useCallback(async (movie: Movie) => {
    setSelected(movie); setShows([]); setSelectedShow(null); setSeats([]); setMessage('');
    if (!api) { setMessage('Chưa cấu hình địa chỉ API trên điện thoại.'); return; }
    setLoadingShows(true);
    try { setShows((await api.getShows(movie._id)).shows); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Không tải được suất chiếu.'); }
    finally { setLoadingShows(false); }
  }, [api]);

  useEffect(() => {
    if (!requestedMovieId) return;
    const movie = snapshot.movies.find(item => item._id === requestedMovieId);
    if (movie) { void openMovie(movie); onRequestedMovieHandled(); }
  }, [requestedMovieId, snapshot.movies, openMovie, onRequestedMovieHandled]);

  const toggleHubDetails = async (movie: Movie) => {
    if (expandedMovieId === movie._id) { setExpandedMovieId(null); return; }
    setExpandedMovieId(movie._id);
    setHubDetails({ movieId: movie._id, movie, shows: [], loading: true, error: '' });
    if (!api) { setHubDetails({ movieId: movie._id, movie, shows: [], loading: false, error: 'Chưa kết nối được máy chủ.' }); return; }
    try {
      const [details, showList] = await Promise.all([api.getMovieDetails(movie._id), api.getShows(movie._id)]);
      setHubDetails({ movieId: movie._id, movie: details.movie, shows: showList.shows, loading: false, error: '' });
    } catch (reason) {
      setHubDetails({ movieId: movie._id, movie, shows: [], loading: false, error: reason instanceof Error ? reason.message : 'Không tải được thông tin phim.' });
    }
  };

  const playTrailer = async (movie: Movie) => {
    if (!api || trailerLoadingId) return;
    setTrailerLoadingId(movie._id);
    try {
      const details = await api.getMovieDetails(movie._id);
      const trailer = details.trailer.find(item => item.site === 'YouTube' && item.type === 'Trailer');
      if (!trailer?.key || !/^[A-Za-z0-9_-]{11}$/.test(trailer.key)) { setMessage('Phim này chưa có trailer YouTube có thể phát.'); return; }
      setTrailerError('');
      setActiveTrailer({ key: trailer.key, title: movie.title });
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Không tải được trailer.'); }
    finally { setTrailerLoadingId(null); }
  };

  const toggleFavorite = async (movie: Movie) => {
    if (!userId) { onSignIn(); return; }
    if (!api) return;
    setMessage('');
    const next = !favoriteIds.includes(movie._id);
    try {
      const result = await api.setFavorite(movie._id, next);
      setFavoriteIds(ids => result.favorite ? [...new Set([...ids, movie._id])] : ids.filter(id => id !== movie._id));
      setMessage(next ? 'Đã thêm vào yêu thích.' : 'Đã bỏ khỏi yêu thích.');
    } catch (reason) {
      setMessage(isApiError(reason)
        ? `Không cập nhật được yêu thích (${reason.status}/${reason.code}): ${reason.message}`
        : reason instanceof Error ? `Không cập nhật được yêu thích: ${reason.message}` : 'Không cập nhật được yêu thích.');
    }
  };

  const chooseShow = async (show: ShowTime) => {
    setSelectedShow(show); setSeats([]); setMessage(''); setLoadingSeats(true);
    try { setOccupied((await api!.getOccupiedSeats(show._id)).occupiedSeats); }
    catch (reason) { setOccupied([]); setMessage(reason instanceof Error ? reason.message : 'Không tải được trạng thái ghế.'); }
    finally { setLoadingSeats(false); }
  };

  const toggleSeat = (seat: string) => {
    if (occupied.includes(seat)) return;
    setSeats(current => current.includes(seat) ? current.filter(value => value !== seat) : current.length >= 5 ? current : [...current, seat]);
  };

  const book = async () => {
    if (!userId) { onSignIn(); return; }
    if (!api || !selectedShow || !seats.length) { setMessage('Chọn suất chiếu và ít nhất một ghế trước.'); return; }
    setSending(true); setMessage('');
    try {
      const normalizedSeats = [...seats].sort();
      const payload = JSON.stringify([selectedShow._id, normalizedSeats]);
      if (requestKey.current?.payload !== payload) requestKey.current = { payload, key: Crypto.randomUUID() };
      const returnUrl = makeRedirectUri({ path: 'payment-return' });
      const result = await api.createBooking(selectedShow._id, normalizedSeats, requestKey.current.key, returnUrl);
      const browserResult = await WebBrowser.openAuthSessionAsync(result.checkoutUrl, returnUrl);
      if (browserResult.type === 'success') {
        const status = new URL(browserResult.url).searchParams.get('checkout');
        onPaymentReturn(status === 'cancelled' ? 'cancelled' : 'success');
      } else if (browserResult.type === 'dismiss') {
        setMessage('Đã đóng trang thanh toán. Bạn có thể kiểm tra trạng thái tại tab Vé của tôi.');
      }
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : 'Không tạo được lượt đặt vé. Hãy tải lại sơ đồ ghế.'); }
    finally { setSending(false); }
  };

  if (selected) return <ScrollView contentContainerStyle={styles.detailPage}>
    <Button icon="arrow-left" onPress={() => { setSelected(null); setSelectedShow(null); }}>Quay lại danh sách</Button>
    {image(selected.backdrop_path || selected.poster_path, 'w780') ? <Image source={{ uri: image(selected.backdrop_path || selected.poster_path, 'w780') }} style={styles.hero} /> : null}
    <View style={styles.titleRow}><Text variant="headlineSmall" style={styles.title}>{selected.title}</Text>
      <Button compact icon={favoriteIds.includes(selected._id) ? 'heart' : 'heart-outline'} onPress={() => void toggleFavorite(selected)}>{favoriteIds.includes(selected._id) ? 'Đã thích' : 'Yêu thích'}</Button>
    </View>
    <Text style={styles.muted}>{genreNames(selected).join(' · ') || 'Chưa phân loại'}  ·  {selected.runtime ? `${selected.runtime} phút` : 'Chưa rõ thời lượng'}  ·  ★ {Number(selected.vote_average || 0).toFixed(1)}</Text>
    <Text>{selected.overview || 'Chưa có mô tả cho phim này.'}</Text>
    <Divider style={styles.divider} />
    <Text variant="titleLarge">Chọn suất chiếu</Text>
    {loadingShows ? <ActivityIndicator /> : shows.length ? <View style={styles.chips}>{shows.map(show => <Chip key={show._id} selected={selectedShow?._id === show._id} onPress={() => void chooseShow(show)}>
      {new Date(show.showDateTime).toLocaleString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · {show.showPrice.toLocaleString('vi-VN')}₫
    </Chip>)}</View> : <Text style={styles.muted}>Chưa có suất chiếu sắp tới. Hãy thử cập nhật danh sách phim sau.</Text>}
    {selectedShow ? <>
      <Text variant="titleMedium">Chọn ghế (tối đa 5 ghế)</Text>
      {loadingSeats ? <ActivityIndicator /> : <>
        <View style={styles.screen}><Text style={styles.screenText}>MÀN HÌNH</Text></View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}><View style={styles.seatMap}>{SCREENING_SEAT_ROWS.map(row => <View key={row} style={styles.seatRow}>
          <Text style={styles.rowLabel}>{row}</Text>{Array.from({ length: SCREENING_SEATS_PER_ROW }, (_, index) => `${row}${index + 1}`).map(seat => <Chip key={seat} compact disabled={occupied.includes(seat)} selected={seats.includes(seat)} onPress={() => toggleSeat(seat)} style={[styles.seat, occupied.includes(seat) && styles.occupiedSeat]} textStyle={styles.seatText}>{seat.slice(1)}</Chip>)}
        </View>)}</View></ScrollView>
        <Text style={styles.muted}>Ghế trống · Đã chọn · Đã đặt: {occupied.length} ghế</Text>
        <Text>Ghế: {seats.join(', ') || 'chưa chọn'}  ·  Tổng: {(seats.length * selectedShow.showPrice).toLocaleString('vi-VN')}₫</Text>
        <Button mode="contained" icon="ticket-confirmation" loading={sending} disabled={sending || !seats.length} onPress={() => void book()}>
          {userId ? 'Đặt vé và thanh toán' : 'Đăng nhập để đặt vé'}
        </Button>
      </>}</> : null}
    {message ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{message}</Text> : null}
  </ScrollView>;

  return <View style={styles.container}>
    <ScrollView contentContainerStyle={styles.content}>
      {homeSection === 'hub' ? <>
        <Text variant="headlineMedium" style={styles.heading}>MovieHub</Text>
        <Text style={styles.muted}>Sổ tay điện ảnh: câu chuyện, diễn viên, đánh giá khán giả và lịch chiếu. Chọn phim để khám phá.</Text>
        <Searchbar placeholder="Tìm phim..." accessibilityLabel="Tìm phim trong MovieHub" value={globalSearch} onChangeText={onGlobalSearchChange} style={styles.search} />
        <Text variant="titleMedium" style={styles.sectionHeading}>Thể loại</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip selected={!genre} onPress={() => setGenre('')}>Tất cả</Chip>{genres.map(name => <Chip key={name} selected={genre === name} onPress={() => setGenre(genre === name ? '' : name)}>{localizeGenre(name)}</Chip>)}
        </ScrollView>
        <View style={styles.sortRow}>{([
          ['newest', 'Mới ra mắt'], ['oldest', 'Cũ nhất'], ['rating', 'Điểm cao'],
        ] as const).map(([value, label]) => <Chip key={value} compact selected={sortMode === value} onPress={() => setSortMode(value)}>{label}</Chip>)}</View>
        <Card style={styles.featuredPanel}><Card.Content style={styles.featuredContent}>
          <Text variant="titleMedium" style={styles.sectionHeading}>Phim được đánh giá cao</Text>
          {highestRated.map(movie => <Pressable key={movie._id} onPress={() => void toggleHubDetails(movie)} style={styles.ratedMovie}>
            <Text numberOfLines={1} style={styles.ratedTitle}>{movie.title}</Text><Text style={styles.rating}>★ {Number(movie.vote_average || 0).toFixed(1)}</Text>
          </Pressable>)}
        </Card.Content></Card>
        <Button compact icon="calendar-month-outline" onPress={onOpenReleases} style={styles.calendarLink}>Xem lịch chiếu →</Button>
        <Text style={styles.muted}>{movies.length} phim</Text>
        {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text> : null}
        {message ? <Text accessibilityRole="alert">{message}</Text> : null}
        {busy ? <ActivityIndicator style={styles.loader} /> : null}
        {!movies.length && !busy ? <Text style={styles.empty}>Không tìm thấy phim phù hợp.</Text> : null}
        {movies.map(movie => <View key={movie._id}>
          <View style={styles.hubCard}>
            {image(movie.poster_path) ? <Image source={{ uri: image(movie.poster_path, 'w342') }} style={styles.hubPoster} /> : <View style={[styles.hubPoster, styles.posterPlaceholder]} />}
            <View style={styles.hubContent}>
              <Text numberOfLines={2} variant="titleSmall" style={styles.movieTitle}>{movie.title}</Text>
              <Text style={styles.smallMuted}>{movie.release_date || 'Chưa có ngày khởi chiếu'} · {Number(movie.vote_average || 0).toFixed(1)}/10</Text>
              <Text numberOfLines={1} style={styles.smallMuted}>{genreNames(movie).map(localizeGenre).join(' · ')}</Text>
              <Text numberOfLines={2} style={styles.hubOverview}>{movie.overview || 'Chưa có tóm tắt nội dung.'}</Text>
              <View style={styles.hubActions}>
                <Button compact icon="play-circle-outline" loading={trailerLoadingId === movie._id} disabled={Boolean(trailerLoadingId)} onPress={() => void playTrailer(movie)}>Trailer</Button>
                <IconButton accessibilityLabel={favoriteIds.includes(movie._id) ? `Bỏ yêu thích ${movie.title}` : `Yêu thích ${movie.title}`} icon={favoriteIds.includes(movie._id) ? 'heart' : 'heart-outline'} iconColor={favoriteIds.includes(movie._id) ? '#ff385c' : undefined} size={20} onPress={() => void toggleFavorite(movie)} />
                <Button compact textColor="#ff385c" onPress={() => void toggleHubDetails(movie)}>{expandedMovieId === movie._id ? 'Thu gọn' : 'Khám phá'}</Button>
              </View>
            </View>
          </View>
          {expandedMovieId === movie._id ? <Card style={styles.movieDetails}>
            {hubDetails?.movieId === movie._id && hubDetails.loading ? <ActivityIndicator /> : null}
            {hubDetails?.movieId === movie._id && hubDetails.error ? <Text style={{ color: theme.colors.error }}>{hubDetails.error}</Text> : null}
            {hubDetails?.movieId === movie._id && !hubDetails.loading ? <>
              <View style={styles.detailSummary}><View style={styles.detailCopy}><Text variant="titleSmall" style={styles.sectionHeading}>Thông tin phim</Text><Text style={styles.muted}>{hubDetails.movie.overview || 'Chưa có tóm tắt nội dung.'}</Text><Text style={styles.smallMuted}>{[hubDetails.movie.runtime ? `${hubDetails.movie.runtime} phút` : '', hubDetails.movie.original_language ? String(hubDetails.movie.original_language).toUpperCase() : '', hubDetails.movie.release_date || ''].filter(Boolean).join(' · ')}</Text></View>
                <View style={styles.ratingBox}><Text style={styles.smallMuted}>Đánh giá</Text><Text style={styles.ratingLarge}>{Number(hubDetails.movie.vote_average || 0).toFixed(1)}<Text style={styles.smallMuted}> / 10</Text></Text></View>
              </View>
              <Text variant="titleSmall" style={styles.sectionHeading}>Diễn viên</Text>
              {hubDetails.movie.casts?.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.castList}>{hubDetails.movie.casts.slice(0, 8).map((cast, castIndex) => <View key={cast.id || castIndex} style={styles.castItem}>
                {image(cast.profile_path, 'w185') ? <Image source={{ uri: image(cast.profile_path, 'w185') }} style={styles.castPhoto} /> : <View style={[styles.castPhoto, styles.posterPlaceholder]} />}
                <View style={styles.castCopy}><Text numberOfLines={1} style={styles.smallMuted}>{cast.name}</Text><Text numberOfLines={2} style={styles.castRole}>{cast.character}</Text></View>
              </View>)}</ScrollView> : <Text style={styles.smallMuted}>Chưa có thông tin diễn viên.</Text>}
              <Text variant="titleSmall" style={styles.sectionHeading}>Suất chiếu</Text>
              {hubDetails.shows.length ? hubDetails.shows.map(show => <View key={show._id} style={styles.showLine}><Text style={styles.smallMuted}>{new Date(show.showDateTime).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</Text><Text style={styles.smallMuted}>{show.showPrice.toLocaleString('vi-VN')}₫</Text><Button compact onPress={() => void openMovie(movie)}>Đặt vé</Button></View>) : <Text style={styles.smallMuted}>Hiện chưa có suất chiếu.</Text>}
            </> : null}
          </Card> : null}
        </View>)}
      </> : homeSection === 'releases' ? <>
        <Text variant="headlineMedium" style={styles.heading}>Phim mới & lịch khởi chiếu</Text>
        <Text style={styles.muted}>Ngày ra mắt phim trong danh sách rạp. Chọn tháng hoặc thể loại để xem lịch.</Text>
        <Text variant="titleMedium" style={styles.sectionHeading}>Phim mới ra mắt</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.latestList}>{latestReleases.map(movie => <Pressable key={movie._id} onPress={() => void openMovie(movie)} style={styles.latestCard}>
          {image(movie.backdrop_path || movie.poster_path) ? <Image source={{ uri: image(movie.backdrop_path || movie.poster_path) }} style={styles.latestPoster} /> : <View style={[styles.latestPoster, styles.posterPlaceholder]} />}
          <Text numberOfLines={1} style={styles.movieTitle}>{movie.title}</Text><Text style={styles.smallMuted}>{movie.release_date} · ★ {Number(movie.vote_average || 0).toFixed(1)}</Text>
        </Pressable>)}</ScrollView>
        <Text variant="titleMedium" style={styles.sectionHeading}>Tháng khởi chiếu</Text>
        {releaseMonths.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>{releaseMonths.map(month => <Chip key={month} selected={month === activeMonth} onPress={() => setSelectedMonth(month)}>{new Date(`${month}-01T12:00:00`).toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' })}</Chip>)}</ScrollView> : <Text style={styles.muted}>Chưa có ngày khởi chiếu.</Text>}
        <Text variant="titleSmall" style={styles.sectionHeading}>Thể loại</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}><Chip selected={!genre} onPress={() => setGenre('')}>Tất cả</Chip>{genres.map(name => <Chip key={name} selected={genre === name} onPress={() => setGenre(genre === name ? '' : name)}>{localizeGenre(name)}</Chip>)}</ScrollView>
        <Button mode="outlined" icon="calendar-month-outline" onPress={() => setCalendarVisible(value => !value)} disabled={!activeMonth}>{calendarVisible ? 'Ẩn lịch' : 'Xem lịch khởi chiếu'}</Button>
        {calendarVisible && activeMonth ? <Card style={styles.calendarCard}><Card.Content style={styles.calendarContent}>
          <Text variant="titleMedium" style={styles.sectionHeading}>{new Date(`${activeMonth}-01T12:00:00`).toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' })}</Text>
          <View style={styles.calendarGrid}>{['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'].map(day => <Text key={day} style={styles.calendarWeekday}>{day}</Text>)}
            {Array.from({ length: calendarOffset }, (_, index) => <View key={`empty-${index}`} style={styles.calendarDay} />)}
            {Array.from({ length: calendarLength }, (_, index) => { const day = index + 1; const hasRelease = releaseDays.has(day); return <View key={day} style={[styles.calendarDay, hasRelease && styles.releaseDay]}><Text style={hasRelease ? styles.releaseDayText : undefined}>{day}</Text></View>; })}
          </View><Text style={styles.smallMuted}>Ngày tô hồng có phim khởi chiếu theo bộ lọc đã chọn.</Text>
        </Card.Content></Card> : null}
        <Text variant="titleMedium" style={styles.sectionHeading}>Phim theo ngày khởi chiếu · {movies.length}</Text>
        {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text> : null}
        {busy ? <ActivityIndicator style={styles.loader} /> : null}
        {!movies.length ? <Text style={styles.empty}>{snapshot.movies.length ? 'Không có phim phù hợp với bộ lọc.' : 'Chưa có phim có lịch khởi chiếu.'}</Text> : movies.map(movie => <Card key={movie._id} style={styles.card}>
          {image(movie.backdrop_path || movie.poster_path) ? <Card.Cover source={{ uri: image(movie.backdrop_path || movie.poster_path) }} style={styles.releaseMoviePoster} /> : null}
          <Card.Content style={styles.cardBody}><Text variant="titleMedium" style={styles.movieTitle}>{movie.title}</Text><Text style={styles.muted}>{movie.release_date} · ★ {Number(movie.vote_average || 0).toFixed(1)}/10</Text><Text style={styles.smallMuted}>{genreNames(movie).map(localizeGenre).join(' · ')}</Text><View style={styles.hubActions}><Button compact icon="play-circle-outline" loading={trailerLoadingId === movie._id} disabled={Boolean(trailerLoadingId)} onPress={() => void playTrailer(movie)}>Trailer</Button><IconButton icon={favoriteIds.includes(movie._id) ? 'heart' : 'heart-outline'} iconColor={favoriteIds.includes(movie._id) ? '#ff385c' : undefined} size={20} onPress={() => void toggleFavorite(movie)} /><Button compact textColor="#ff385c" onPress={() => void openMovie(movie)}>Chi tiết & đặt vé</Button></View></Card.Content>
        </Card>)}
      </> : <>
        {homeSection === 'home' ? <HomeHero movies={snapshot.movies} onSelect={movie => void openMovie(movie)} /> : null}
        <Text variant="headlineMedium" style={styles.heading}>{homeSection === 'movies' ? 'Khám phá phim' : 'Phim đang chiếu'}</Text>
        <Text style={styles.muted}>Tìm phim, xem suất chiếu và đặt ghế ngay trên điện thoại.</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip selected={!genre} onPress={() => setGenre('')}>Tất cả</Chip>{genres.map(name => <Chip key={name} selected={genre === name} onPress={() => setGenre(genre === name ? '' : name)}>{localizeGenre(name)}</Chip>)}
        </ScrollView>
        <View style={styles.sortRow}>{([
          ['newest', 'Mới nhất'], ['oldest', 'Cũ nhất'], ['rating', 'Điểm cao'],
        ] as const).map(([value, label]) => <Chip key={value} compact selected={sortMode === value} onPress={() => setSortMode(value)}>{label}</Chip>)}</View>
        <View style={styles.listHeading}><Text variant="titleLarge">{movies.length} phim</Text></View>
        {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text> : null}
        {message ? <Text accessibilityRole="alert">{message}</Text> : null}
        {busy ? <ActivityIndicator style={styles.loader} /> : null}
        {!movies.length && !busy ? <Text style={styles.empty}>{snapshot.movies.length ? 'Không tìm thấy phim phù hợp.' : 'Chưa có dữ liệu phim. Kiểm tra kết nối rồi chạm Cập nhật.'}</Text> : null}
        {movies.map(movie => <Card key={movie._id} mode="elevated" style={styles.card}>
          {image(movie.backdrop_path || movie.poster_path) ? <Card.Cover source={{ uri: image(movie.backdrop_path || movie.poster_path) }} style={styles.poster} /> : null}
          <Card.Content style={styles.cardBody}><View style={styles.titleRow}><Text variant="titleMedium" style={styles.title}>{movie.title}</Text>
            <IconButton accessibilityLabel={favoriteIds.includes(movie._id) ? `Bỏ thích ${movie.title}` : `Yêu thích ${movie.title}`} icon={favoriteIds.includes(movie._id) ? 'heart' : 'heart-outline'} iconColor={favoriteIds.includes(movie._id) ? '#ff385c' : undefined} onPress={() => void toggleFavorite(movie)} />
          </View><Text style={styles.muted}>{genreNames(movie).slice(0, 3).map(localizeGenre).join(' · ') || 'Phim điện ảnh'}  ·  ★ {Number(movie.vote_average || 0).toFixed(1)}</Text>
            <Text numberOfLines={2} style={styles.overview}>{movie.overview || 'Chưa có giới thiệu.'}</Text>
            <Button mode="contained" icon="ticket-outline" onPress={() => void openMovie(movie)}>Chọn suất chiếu</Button>
          </Card.Content>
        </Card>)}
      </>}
    </ScrollView>
    <Button icon="refresh" mode="contained" onPress={onRefresh} loading={busy} disabled={busy} style={styles.refresh}>Cập nhật dữ liệu</Button>
    <Text style={styles.timestamp}>{snapshot.refreshedAt ? `Cập nhật ${new Date(snapshot.refreshedAt).toLocaleString('vi-VN')}` : 'Catalog được lưu cục bộ sau khi tải'}</Text>
    <Modal visible={Boolean(activeTrailer)} transparent animationType="fade" statusBarTranslucent onRequestClose={() => setActiveTrailer(null)}>
      <View style={styles.trailerOverlay}>
        <Pressable accessibilityLabel="Đóng trailer" style={StyleSheet.absoluteFill} onPress={() => setActiveTrailer(null)} />
        <View style={styles.trailerDialog}>
          <View style={styles.trailerHeader}>
            <Text variant="titleMedium" style={styles.trailerTitle}>Trailer</Text>
            <IconButton accessibilityLabel="Đóng trailer" icon="close" onPress={() => setActiveTrailer(null)} />
          </View>
          <View style={styles.trailerFrame}>
            {activeTrailer && !trailerError ? <WebView
              key={activeTrailer.key}
              source={{ html: youtubeEmbedHtml(activeTrailer.key), baseUrl: youtubeReferrer }}
              style={styles.trailerWebView}
              javaScriptEnabled
              domStorageEnabled
              allowsFullscreenVideo
              allowsInlineMediaPlayback
              mediaPlaybackRequiresUserAction={false}
              setSupportMultipleWindows={false}
              startInLoadingState
              renderLoading={() => <ActivityIndicator color="#ff385c" style={styles.trailerLoading} />}
              onError={({ nativeEvent }) => setTrailerError(nativeEvent.description || 'Không phát được trailer. Vui lòng thử lại.')}
              onHttpError={({ nativeEvent }) => {
                if (nativeEvent.statusCode >= 400) setTrailerError('YouTube không thể tải trailer này trên thiết bị.');
              }}
            /> : <Text style={styles.trailerError}>{trailerError}</Text>}
          </View>
        </View>
      </View>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1 }, content: { padding: 16, paddingBottom: 12, gap: 12 }, detailPage: { padding: 16, paddingBottom: 30, gap: 16 },
  heading: { fontWeight: '800' }, title: { flex: 1, fontWeight: '700' }, muted: { opacity: 0.72 }, search: { marginVertical: 4, borderRadius: 14 }, chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 4 },
  listHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }, card: { marginBottom: 8, overflow: 'hidden', borderRadius: 14, backgroundColor: '#1f2937' }, poster: { height: 210 }, cardBody: { paddingTop: 10, paddingBottom: 14, gap: 7 }, titleRow: { flexDirection: 'row', alignItems: 'center', gap: 4 }, overview: { opacity: 0.86, marginBottom: 4 }, empty: { textAlign: 'center', paddingVertical: 38 }, loader: { padding: 20 },
  sectionHeading: { fontWeight: '700' }, searchHint: { color: '#9ca3af', fontSize: 12 }, sortRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  featuredPanel: { backgroundColor: '#10121c', borderRadius: 14 }, featuredContent: { gap: 5 }, ratedMovie: { minHeight: 36, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }, ratedTitle: { flex: 1, fontWeight: '600' }, rating: { color: '#ff7187', fontWeight: '700' }, calendarLink: { alignSelf: 'flex-start' },
  hubCard: { minHeight: 168, flexDirection: 'row', overflow: 'hidden', borderRadius: 14, backgroundColor: '#10121c', marginBottom: 12 }, hubPoster: { width: 102, minHeight: 168, backgroundColor: '#293142' }, hubContent: { flex: 1, minWidth: 0, padding: 11, gap: 5, justifyContent: 'center' }, movieTitle: { fontWeight: '700' }, smallMuted: { color: '#9ca3af', fontSize: 11 }, hubOverview: { color: '#e5e7eb', fontSize: 11, lineHeight: 15 }, hubActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 0, marginLeft: -8 },
  trailerOverlay: { flex: 1, justifyContent: 'center', paddingHorizontal: 8, backgroundColor: 'rgba(0,0,0,0.82)' }, trailerDialog: { overflow: 'hidden', borderRadius: 20, backgroundColor: '#1f2937', padding: 12, elevation: 18, shadowColor: '#000', shadowOpacity: 0.38, shadowRadius: 24, shadowOffset: { width: 0, height: 12 } }, trailerHeader: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 4, marginBottom: 4 }, trailerTitle: { fontWeight: '700', fontSize: 21 }, trailerFrame: { width: '100%', aspectRatio: 16 / 9, backgroundColor: '#000', justifyContent: 'center', overflow: 'hidden', borderRadius: 13 }, trailerWebView: { flex: 1, backgroundColor: '#000' }, trailerLoading: { position: 'absolute', alignSelf: 'center' }, trailerError: { color: '#fff', padding: 18, textAlign: 'center' },
  movieDetails: { marginTop: -5, marginBottom: 14, padding: 14, gap: 12, borderRadius: 14, backgroundColor: '#111827', borderWidth: 1, borderColor: 'rgba(255,56,92,0.24)' }, detailSummary: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' }, detailCopy: { flex: 1, gap: 5 }, ratingBox: { minWidth: 82, padding: 10, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.06)' }, ratingLarge: { color: '#ff7187', fontSize: 20, fontWeight: '700' }, castList: { gap: 10 }, castItem: { width: 150, flexDirection: 'row', alignItems: 'center', gap: 7 }, castPhoto: { width: 38, height: 48, borderRadius: 6, backgroundColor: '#293142' }, castCopy: { flex: 1 }, castRole: { color: '#6b7280', fontSize: 10 }, showLine: { minHeight: 42, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6, paddingVertical: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#34343e' },
  latestList: { gap: 10 }, latestCard: { width: 148, gap: 4 }, latestPoster: { width: 148, height: 92, borderRadius: 10, backgroundColor: '#293142' }, releaseMoviePoster: { height: 150 }, calendarCard: { backgroundColor: '#10121c', borderRadius: 14 }, calendarContent: { gap: 10 }, calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' }, calendarWeekday: { width: '14.2857%', paddingVertical: 7, textAlign: 'center', color: '#9ca3af', fontSize: 11 }, calendarDay: { width: '14.2857%', aspectRatio: 1, alignItems: 'center', justifyContent: 'center' }, releaseDay: { borderRadius: 30, backgroundColor: '#ff385c' }, releaseDayText: { color: '#fff', fontWeight: '800' }, posterPlaceholder: { backgroundColor: '#293142' },
  refresh: { marginHorizontal: 16, marginTop: 4 }, timestamp: { textAlign: 'center', paddingHorizontal: 16, paddingBottom: 4, opacity: 0.65, fontSize: 11 }, hero: { width: '100%', height: 225, borderRadius: 18 }, divider: { marginVertical: 4 }, screen: { alignSelf: 'center', width: '78%', borderTopWidth: 2, borderColor: '#e0a35a', padding: 8, alignItems: 'center' }, screenText: { fontSize: 10, letterSpacing: 4, opacity: 0.65 }, seatMap: { gap: 8, paddingVertical: 8 }, seatRow: { flexDirection: 'row', alignItems: 'center', gap: 5 }, rowLabel: { width: 18, fontWeight: '700' }, seat: { minWidth: 31, height: 34, justifyContent: 'center', paddingHorizontal: 0 }, occupiedSeat: { opacity: 0.35 }, seatText: { fontSize: 10, marginHorizontal: 2 },
});
