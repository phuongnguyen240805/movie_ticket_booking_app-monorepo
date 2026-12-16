import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, Text } from 'react-native-paper';
import type { createApiClient, AdminBooking, AdminDashboard, AdminShow } from '@movie/api-client';
import { AdminShowsScreen } from './AdminShowsScreen';

type ApiClient = ReturnType<typeof createApiClient>;
type Section = 'dashboard' | 'shows' | 'bookings' | 'add';
const currency = (amount: number) => new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount);
const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN');

export function AdminConsoleScreen({ api, onShowsAdded }: { api: ApiClient | null; onShowsAdded(): Promise<void> }) {
  const [section, setSection] = useState<Section>('dashboard');
  const [dashboard, setDashboard] = useState<AdminDashboard | null>(null);
  const [shows, setShows] = useState<AdminShow[]>([]);
  const [bookings, setBookings] = useState<AdminBooking[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    if (!api || section === 'add') return;
    setLoading(true); setMessage('');
    try {
      if (section === 'dashboard') setDashboard((await api.getAdminDashboard()).dashboardData);
      if (section === 'shows') setShows((await api.getAdminShows()).shows);
      if (section === 'bookings') setBookings((await api.getAdminBookings()).bookings);
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Không tải được dữ liệu quản trị.'); }
    finally { setLoading(false); }
  }, [api, section]);

  useEffect(() => { void load(); }, [load]);
  if (section === 'add') return <AdminShowsScreen api={api} onBack={() => setSection('dashboard')} onShowsAdded={async () => { await onShowsAdded(); setSection('dashboard'); }} />;

  const sections: { key: Section; label: string }[] = [
    { key: 'dashboard', label: 'Tổng quan' }, { key: 'shows', label: 'Suất chiếu' },
    { key: 'bookings', label: 'Đặt vé' }, { key: 'add', label: 'Thêm phim' },
  ];
  return <ScrollView contentContainerStyle={styles.page}>
    <Text variant="headlineSmall" style={styles.heading}>Quản trị rạp phim</Text>
    <Text style={styles.muted}>Dữ liệu dùng chung với website.</Text>
    <View style={styles.tabs}>{sections.map(item => <Button key={item.key} compact mode={section === item.key ? 'contained' : 'outlined'} onPress={() => setSection(item.key)}>{item.label}</Button>)}</View>
    <Button icon="refresh" mode="text" loading={loading} disabled={loading} onPress={() => void load()}>Làm mới</Button>
    {loading ? <ActivityIndicator /> : null}
    {message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null}

    {section === 'dashboard' && dashboard ? <>
      <View style={styles.stats}>
        <Card style={styles.stat}><Card.Content><Text style={styles.muted}>Tổng lượt đặt vé</Text><Text variant="headlineSmall">{dashboard.totalBookings}</Text></Card.Content></Card>
        <Card style={styles.stat}><Card.Content><Text style={styles.muted}>Doanh thu</Text><Text variant="titleLarge">{currency(dashboard.totalRevenue)}</Text></Card.Content></Card>
        <Card style={styles.stat}><Card.Content><Text style={styles.muted}>Người dùng</Text><Text variant="headlineSmall">{dashboard.totalUser}</Text></Card.Content></Card>
      </View>
      <Text variant="titleMedium" style={styles.heading}>Suất chiếu sắp tới ({dashboard.activeShows.length})</Text>
      {dashboard.activeShows.slice(0, 8).map(show => <ShowCard key={show._id} show={show} />)}
    </> : null}

    {section === 'shows' ? shows.length ? shows.map(show => <ShowCard key={show._id} show={show} />) : !loading ? <Text style={styles.empty}>Chưa có suất chiếu sắp tới.</Text> : null : null}
    {section === 'bookings' ? bookings.length ? bookings.map(booking => <Card key={booking._id} style={styles.card}><Card.Content style={styles.content}>
      <Text variant="titleMedium" style={styles.heading}>{booking.show.movie.title}</Text>
      <Text>{booking.user?.name || booking.user?.email || 'Khách hàng'}</Text>
      <Text style={styles.muted}>{dateTime(booking.show.showDateTime)}</Text>
      <Text>Ghế: {booking.bookedSeats.join(', ') || '—'}</Text>
      <View style={styles.tabs}><Text style={styles.heading}>{currency(booking.amount)}</Text><Chip compact>{booking.isPaid ? 'Đã thanh toán' : booking.status === 'payment_review' ? 'Đang đối soát' : booking.status === 'expired' ? 'Đã hết hạn' : 'Chờ thanh toán'}</Chip></View>
    </Card.Content></Card>) : !loading ? <Text style={styles.empty}>Chưa có lượt đặt vé.</Text> : null : null}
  </ScrollView>;
}

function ShowCard({ show }: { show: AdminShow }) {
  const occupied = Object.keys(show.occupiedSeats || {}).length;
  return <Card style={styles.card}><Card.Content style={styles.content}>
    <Text variant="titleMedium" style={styles.heading}>{show.movie.title}</Text>
    <Text style={styles.muted}>{dateTime(show.showDateTime)}</Text>
    <Text>{occupied} vé đã đặt · {currency(occupied * show.showPrice)} doanh thu</Text>
  </Card.Content></Card>;
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 32, gap: 12 }, heading: { fontWeight: '700' }, muted: { opacity: 0.7 },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }, stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: { flexGrow: 1, minWidth: 145, backgroundColor: '#1f2937' }, card: { borderRadius: 14, backgroundColor: '#1f2937' }, content: { gap: 7 }, error: { color: '#ff7187' }, empty: { opacity: 0.7, textAlign: 'center', paddingVertical: 20 },
});
