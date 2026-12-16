import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Image, ScrollView, StyleSheet, View } from 'react-native';
import { Avatar, Button, Card, Chip, Text } from 'react-native-paper';
import { useAuth } from '@clerk/expo';
import { useHostedAuth } from '@clerk/expo/hosted-auth';
import { makeRedirectUri } from 'expo-auth-session';
import * as WebBrowser from 'expo-web-browser';
import * as SQLite from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { createApiClient, type Booking } from '@movie/api-client';
import type { Movie } from '@movie/domain';
import { parseBookings, parseMovies } from '@movie/contracts';
import { AccountStore } from '../data/local/accountStore';

type Section = 'account' | 'tickets' | 'favorites';
const poster = (path?: string | null) => path ? `https://image.tmdb.org/t/p/w342${path}` : undefined;
export function AccountPanel({ movies, section = 'account', paymentNotice = null, adminAccessMessage = '', onPaymentReturn }: { movies: Movie[]; section?: Section; paymentNotice?: 'success' | 'cancelled' | null; adminAccessMessage?: string; onPaymentReturn(status: 'success' | 'cancelled'): void }) {
  const { userId, isLoaded, getToken, signOut } = useAuth();
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;
  const { startHostedAuth } = useHostedAuth();
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || '';
  const client = useMemo(() => createApiClient(apiUrl, { getToken: () => getTokenRef.current() }), [apiUrl]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [favorites, setFavorites] = useState<Movie[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const store = useRef<AccountStore | null>(null);
  const epoch = useRef(0);
  const active = useRef(true);
  const syncing = useRef(false);
  const previousSection = useRef(section);

  useEffect(() => {
    active.current = true;
    let disposed = false;
    let db: SQLite.SQLiteDatabase | undefined;
    (async () => {
      db = await SQLite.openDatabaseAsync('movie-booking-account.db');
      if (disposed) { await db.closeAsync(); return; }
      const cache = new AccountStore(db);
      await cache.initialize();
      const generation = await cache.switchUser(userId ?? null);
      if (disposed) return;
      store.current = cache; epoch.current = generation;
      if (!userId) { setBookings([]); setFavorites([]); return; }
      let cachedData: { bookings: Booking[]; favorites: Movie[] } = { bookings: [], favorites: [] };
      const saved = await cache.read(userId);
      if (saved && !disposed) {
        cachedData = JSON.parse(saved) as { bookings: Booking[]; favorites: Movie[] };
        cachedData.bookings = parseBookings({ success: true, bookings: cachedData.bookings }).bookings;
        cachedData.favorites = parseMovies(cachedData.favorites);
        setBookings(cachedData.bookings);
        setFavorites(cachedData.favorites);
        setMessage('Đang hiển thị dữ liệu đã lưu; hãy cập nhật để kiểm tra trạng thái mới.');
      }
      const [tickets, liked] = await Promise.all([
        section === 'favorites' ? Promise.resolve(null) : client.getBookings(),
        section === 'tickets' ? Promise.resolve(null) : client.getFavorites(),
      ]);
      if (disposed) return;
      const nextBookings = tickets?.bookings ?? cachedData.bookings;
      const nextFavorites = liked?.movies ?? cachedData.favorites;
      await cache.replace(userId, generation, JSON.stringify({ bookings: nextBookings, favorites: nextFavorites }));
      setBookings(nextBookings); setFavorites(nextFavorites);
      setMessage(paymentNotice === 'success'
        ? nextBookings.some(booking => booking.isPaid) ? 'Thanh toán thành công. Vé đã được xác nhận.' : 'Stripe đã trả về ứng dụng. Đang chờ máy chủ xác nhận; chạm Cập nhật sau ít giây nếu vé chưa đổi trạng thái.'
        : paymentNotice === 'cancelled' ? 'Bạn đã đóng hoặc hủy thanh toán. Vé vẫn ở trạng thái chờ thanh toán.' : 'Đã đồng bộ với máy chủ.');
    })().catch(() => { if (!disposed) setMessage('Chưa đồng bộ được. Kiểm tra đăng nhập và kết nối tới API.'); });
    return () => { disposed = true; active.current = false; store.current = null; if (db) void db.closeAsync(); };
  }, [userId, client, section]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await action(); }
    catch (error) { if (active.current) setMessage(error instanceof Error ? error.message : 'Không thực hiện được.'); }
    finally { if (active.current) setBusy(false); }
  };
  const refresh = useCallback(async (announce = true) => {
    if (!userId || syncing.current) return;
    syncing.current = true;
    try {
      const [tickets, liked] = await Promise.all([
        section === 'favorites' ? Promise.resolve(null) : client.getBookings(),
        section === 'tickets' ? Promise.resolve(null) : client.getFavorites(),
      ]);
      if (!active.current) return;
      const nextBookings = tickets?.bookings ?? bookings;
      const nextFavorites = liked?.movies ?? favorites;
      await store.current?.replace(userId, epoch.current, JSON.stringify({ bookings: nextBookings, favorites: nextFavorites }));
      setBookings(nextBookings); setFavorites(nextFavorites);
      if (announce) setMessage('Đã cập nhật dữ liệu mới nhất.');
    } finally { syncing.current = false; }
  }, [userId, client, section, bookings, favorites]);

  useEffect(() => {
    if (!userId) return;
    const sync = () => { void refresh().catch(error => {
      if (active.current) setMessage(error instanceof Error ? error.message : 'Chưa đồng bộ được với máy chủ.');
    }); };
    if (previousSection.current !== section) {
      previousSection.current = section;
      sync();
    }
    const appState = AppState.addEventListener('change', state => { if (state === 'active') sync(); });
    // Poll only while this account section is mounted and the app is foregrounded.
    const poll = setInterval(() => {
      if (AppState.currentState === 'active') {
        void refresh(false).catch(error => {
          if (active.current) setMessage(error instanceof Error ? error.message : 'Chưa đồng bộ được với máy chủ.');
        });
      }
    }, 60_000);
    return () => { clearInterval(poll); appState.remove(); };
  }, [userId, section, refresh]);
  const removeFavorite = async (movieId: string) => {
    await client.setFavorite(movieId, false);
    await refresh();
  };

  if (!isLoaded) return <View style={styles.center}><Text>Đang tải phiên đăng nhập…</Text></View>;
  if (!userId) return <View style={styles.guest}>
    <Avatar.Icon size={68} icon="account-lock-outline" />
    <Text variant="headlineSmall" style={styles.heading}>Đăng nhập tài khoản</Text>
    <Text style={styles.muted}>Đăng nhập để đồng bộ vé, lưu phim yêu thích và đặt chỗ trên điện thoại.</Text>
    <Button mode="contained" icon="login" loading={busy} disabled={busy} onPress={() => void run(async () => { await startHostedAuth({ mode: 'sign-in' }); })}>Đăng nhập / Đăng ký</Button>
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
  </View>;

  const visibleMovies = section === 'favorites' ? favorites : section === 'tickets' ? [] : favorites;
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.accountHeader}>
      <View><Text variant="headlineSmall" style={styles.heading}>{section === 'tickets' ? 'Vé của tôi' : section === 'favorites' ? 'Phim yêu thích' : 'Tài khoản'}</Text><Text style={styles.muted}>Đã đăng nhập · dữ liệu được đồng bộ theo tài khoản</Text></View>
      <Avatar.Icon size={44} icon="account-circle" />
    </View>
    <View style={styles.actions}>
      <Button mode="contained-tonal" icon="refresh" loading={busy} disabled={busy} onPress={() => void run(refresh)}>Cập nhật</Button>
      {section === 'account' ? <Button icon="logout" disabled={busy} onPress={() => void run(async () => {
        active.current = false;
        await store.current?.switchUser(null);
        setBookings([]); setFavorites([]);
        try { await signOut(); } catch (error) { active.current = true; throw error; }
      })}>Đăng xuất</Button> : null}
    </View>
    {message ? <Text accessibilityRole="alert" style={styles.muted}>{message}</Text> : null}
    {section === 'account' && adminAccessMessage ? <Text accessibilityRole="alert" style={styles.muted}>{adminAccessMessage}</Text> : null}

    {section !== 'favorites' ? <>
      {section === 'account' ? <Text variant="titleLarge" style={styles.sectionTitle}>Vé của tôi</Text> : null}
      {bookings.length ? bookings.map(booking => <Card key={booking._id} style={styles.card}>
        <Card.Content style={styles.cardContent}>
          <Text variant="titleMedium" style={styles.heading}>{booking.show.movie.title}</Text>
          <Text style={styles.muted}>{new Date(booking.show.showDateTime).toLocaleString('vi-VN')}</Text>
          <Text>Ghế: {booking.bookedSeats.join(', ') || '—'}</Text>
          <Chip compact style={styles.status}>{booking.isPaid ? 'Đã thanh toán' : booking.status === 'payment_review' ? 'Đang đối soát' : booking.status === 'expired' ? 'Đã hết hạn' : 'Chờ thanh toán'}</Chip>
          {booking.isPaid ? <Button mode="contained" icon="download" disabled={busy} onPress={() => void run(async () => {
            if (!FileSystem.cacheDirectory) throw new Error('Không tìm thấy vùng lưu tệp trên thiết bị.');
            const { contentBase64 } = await client.getBookingReceiptBase64(booking._id);
            const uri = `${FileSystem.cacheDirectory}receipt-${booking._id}.pdf`;
            await FileSystem.writeAsStringAsync(uri, contentBase64, { encoding: FileSystem.EncodingType.Base64 });
            await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: 'Lưu biên nhận đặt vé', UTI: 'com.adobe.pdf' });
            setMessage('Trong bảng chia sẻ, chọn “Lưu vào Tệp” để lưu biên nhận PDF.');
          })}>Tải biên nhận</Button> : null}
          {booking.status === 'pending' && booking.paymentLink ? <Button mode="contained" icon="credit-card-outline" disabled={busy} onPress={() => void run(async () => {
            const returnUrl = makeRedirectUri({ path: 'payment-return' });
            const result = await WebBrowser.openAuthSessionAsync(booking.paymentLink, returnUrl);
            if (result.type === 'success') onPaymentReturn(new URL(result.url).searchParams.get('checkout') === 'cancelled' ? 'cancelled' : 'success');
            else if (result.type === 'dismiss') setMessage('Đã đóng trang thanh toán. Hãy chạm Cập nhật để kiểm tra trạng thái vé.');
          })}>Tiếp tục thanh toán</Button> : null}
        </Card.Content>
      </Card>) : <Text style={styles.empty}>Chưa có vé nào trong tài khoản.</Text>}
    </> : null}

    {section !== 'tickets' ? <>
      {section === 'account' ? <Text variant="titleLarge" style={styles.sectionTitle}>Phim yêu thích</Text> : null}
      {visibleMovies.length ? visibleMovies.map(movie => <Card key={movie._id} style={styles.card}>
        {poster(movie.poster_path) ? <Card.Cover source={{ uri: poster(movie.poster_path) }} style={styles.poster} /> : null}
        <Card.Content style={styles.cardContent}><Text variant="titleMedium" style={styles.heading}>{movie.title}</Text>
          <Text style={styles.muted}>{movie.release_date || 'Phim điện ảnh'} · ★ {Number(movie.vote_average || 0).toFixed(1)}</Text>
          <Button icon="heart-off-outline" disabled={busy} onPress={() => void run(() => removeFavorite(movie._id))}>Bỏ yêu thích</Button>
        </Card.Content>
      </Card>) : <Text style={styles.empty}>{section === 'favorites' ? 'Bạn chưa lưu phim yêu thích nào.' : 'Danh sách yêu thích đang trống.'}</Text>}
      {section === 'account' && movies.length > 0 ? <Text style={styles.muted}>Mở tab Khám phá để xem danh sách phim và chọn suất chiếu.</Text> : null}
    </> : null}
  </ScrollView>;
}

const styles = StyleSheet.create({ page: { padding: 16, paddingBottom: 28, gap: 12 }, center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }, guest: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 26, gap: 14 }, accountHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }, heading: { fontWeight: '700' }, muted: { opacity: 0.7 }, actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }, sectionTitle: { marginTop: 12, fontWeight: '700' }, card: { overflow: 'hidden', borderRadius: 14, backgroundColor: '#1f2937' }, cardContent: { paddingTop: 12, paddingBottom: 10, gap: 7 }, poster: { height: 165 }, status: { alignSelf: 'flex-start' }, empty: { opacity: 0.7, paddingVertical: 18, textAlign: 'center' } });
