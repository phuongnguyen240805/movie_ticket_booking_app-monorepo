import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';
import { Button, Chip, Text, TextInput } from 'react-native-paper';
import { useAuth } from '@clerk/expo';
import { useHostedAuth } from '@clerk/expo/hosted-auth';
import * as SQLite from 'expo-sqlite';
import * as Crypto from 'expo-crypto';
import { createApiClient, type Booking, type ShowTime } from '@movie/api-client';
import type { Movie } from '@movie/domain';
import { parseBookings, parseMovies } from '@movie/contracts';
import { AccountStore } from '../data/local/accountStore';

export function AccountPanel({ movies }: { movies: Movie[] }) {
  const { userId, isLoaded, getToken, signOut } = useAuth();
  const { startHostedAuth } = useHostedAuth();
  const client = useMemo(() => createApiClient(process.env.EXPO_PUBLIC_API_URL || '', { getToken }), [getToken]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [favorites, setFavorites] = useState<Movie[]>([]);
  const [shows, setShows] = useState<ShowTime[]>([]);
  const [selectedShow, setSelectedShow] = useState<string | null>(null);
  const [seats, setSeats] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const store = useRef<AccountStore | null>(null);
  const epoch = useRef(0);
  const active = useRef(true);
  const requestKey = useRef<{ payload: string; key: string } | null>(null);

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
      if (!userId) return;
      const saved = await cache.read(userId);
      if (saved && !disposed) {
        const data = JSON.parse(saved) as { bookings: Booking[]; favorites: Movie[] };
        setBookings(parseBookings({ success: true, bookings: data.bookings }).bookings); setFavorites(parseMovies(data.favorites));
        setMessage('Dữ liệu đã lưu; cập nhật online để kiểm tra thanh toán.');
      }
      const [tickets, liked] = await Promise.all([client.getBookings(), client.getFavorites()]);
      if (disposed) return;
      await cache.replace(userId, generation, JSON.stringify({ bookings: tickets.bookings, favorites: liked.movies }));
      setBookings(tickets.bookings); setFavorites(liked.movies); setMessage('Đã cập nhật dữ liệu tài khoản.');
    })().catch(() => { if (!disposed) setMessage('Chưa cập nhật được; đang hiển thị dữ liệu đã lưu nếu có.'); });
    return () => { disposed = true; active.current = false; store.current = null; if (db) void db.closeAsync(); };
  }, [userId, client]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setMessage('');
    try { await action(); } catch (error) { if (active.current) setMessage(error instanceof Error ? error.message : 'Không thực hiện được.'); }
    finally { if (active.current) setBusy(false); }
  };
  const refresh = async () => {
    const [tickets, liked] = await Promise.all([client.getBookings(), client.getFavorites()]);
    if (!active.current || !userId) return;
    await store.current?.replace(userId, epoch.current, JSON.stringify({ bookings: tickets.bookings, favorites: liked.movies }));
    setBookings(tickets.bookings); setFavorites(liked.movies);
  };
  if (!isLoaded) return <Text>Đang tải phiên đăng nhập…</Text>;
  if (!userId) return <View style={{ padding: 16 }}>
    <Text>Đăng nhập để đồng bộ vé và phim yêu thích với web.</Text>
    <Button loading={busy} disabled={busy} onPress={() => void run(async () => { await startHostedAuth({ mode: 'sign-in' }); })}>Đăng nhập / đăng ký</Button>
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
  </View>;
  return <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
    <Button disabled={busy} onPress={() => void run(refresh)}>Cập nhật vé và yêu thích</Button>
    <Button disabled={busy} onPress={() => void run(async () => {
      active.current = false;
      await store.current?.switchUser(null);
      setBookings([]); setFavorites([]); setShows([]);
      try { await signOut(); } catch (error) { active.current = true; throw error; }
    })}>Đăng xuất</Button>
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
    <Text variant="titleLarge">Vé của tôi</Text>
    {bookings.map(booking => <View key={booking._id} style={{ gap: 4 }}>
      <Text>{booking.show.movie.title} · {booking.bookedSeats.join(', ')}</Text>
      <Text>{new Date(booking.show.showDateTime).toLocaleString('vi-VN')} · {booking.isPaid ? 'Đã thanh toán' : booking.status === 'payment_review' ? 'Đang đối soát thanh toán' : 'Chờ thanh toán'}</Text>
      {booking.status === 'pending' && booking.paymentLink ? <Button disabled={busy} onPress={() => void run(async () => { await Linking.openURL(booking.paymentLink); })}>Thanh toán</Button> : null}
    </View>)}
    <Text variant="titleLarge">Phim và suất chiếu</Text>
    {movies.map(movie => <View key={movie._id}>
      <Text>{movie.title}</Text>
      <View style={{ flexDirection: 'row' }}>
        <Button disabled={busy} onPress={() => void run(async () => {
          await client.setFavorite(movie._id, !favorites.some(f => f._id === movie._id)); await refresh();
        })}>{favorites.some(f => f._id === movie._id) ? 'Bỏ yêu thích' : 'Yêu thích'}</Button>
        <Button disabled={busy} onPress={() => void run(async () => { setShows((await client.getShows(movie._id)).shows); setSelectedShow(null); })}>Lịch chiếu</Button>
      </View>
    </View>)}
    {shows.map(show => <Chip key={show._id} selected={selectedShow === show._id} onPress={() => setSelectedShow(show._id)}>{new Date(show.showDateTime).toLocaleString('vi-VN')} · ${show.showPrice}</Chip>)}
    {selectedShow ? <>
      <TextInput label="Ghế, cách nhau bằng dấu phẩy (A1,A2)" value={seats} onChangeText={setSeats} autoCapitalize="characters" />
      <Text>Đặt vé cần có mạng. Thanh toán mở trong trình duyệt; quay lại app và cập nhật vé sau thanh toán.</Text>
      <Button disabled={busy} loading={busy} mode="contained" onPress={() => void run(async () => {
        const selectedSeats = seats.split(',').map(s => s.trim().toUpperCase()).filter(Boolean).sort();
        const payload = JSON.stringify([selectedShow, selectedSeats]);
        if (requestKey.current?.payload !== payload) requestKey.current = { payload, key: Crypto.randomUUID() };
        const booking = await client.createBooking(selectedShow, selectedSeats, requestKey.current.key);
        await refresh(); await Linking.openURL(booking.checkoutUrl);
      })}>Giữ ghế và thanh toán</Button>
    </> : null}
  </ScrollView>;
}
