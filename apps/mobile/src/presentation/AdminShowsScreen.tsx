import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, Text, TextInput } from 'react-native-paper';
import type { createApiClient, NowPlayingMovie } from '@movie/api-client';
import { SchedulePicker } from './SchedulePicker';
import { isFutureVietnamShow, vietnamDateKey } from './showScheduleTime';

type ApiClient = ReturnType<typeof createApiClient>;
type Schedule = Record<string, string[]>;
export function AdminShowsScreen({ api, onBack, onShowsAdded }: { api: ApiClient | null; onBack(): void; onShowsAdded(): Promise<void> }) {
  const [movies, setMovies] = useState<NowPlayingMovie[]>([]);
  const [selectedMovie, setSelectedMovie] = useState<NowPlayingMovie | null>(null);
  const [price, setPrice] = useState('');
  const [date, setDate] = useState(vietnamDateKey);
  const [time, setTime] = useState('');
  const [schedule, setSchedule] = useState<Schedule>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    if (!api) { setLoading(false); setMessage('Không có kết nối API.'); return; }
    api.getNowPlaying().then(result => { if (active) setMovies(result.movies); })
      .catch(error => { if (active) setMessage(error instanceof Error ? error.message : 'Không tải được danh sách phim đang chiếu.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api]);

  const scheduledCount = useMemo(() => Object.values(schedule).reduce((sum, times) => sum + times.length, 0), [schedule]);
  const addTime = () => {
    if (!date || !time) {
      setMessage('Chọn ngày và giờ chiếu trước khi thêm suất.'); return;
    }
    if (!isFutureVietnamShow(date, time)) { setMessage('Ngày hoặc giờ không hợp lệ, hoặc suất chiếu đã qua. Hãy chọn lại theo giờ Việt Nam.'); return; }
    if (schedule[date]?.includes(time)) { setMessage('Suất chiếu này đã có trong lịch.'); return; }
    setSchedule(previous => previous[date]?.includes(time) ? previous : { ...previous, [date]: [...(previous[date] || []), time].sort() });
    setMessage(''); setTime('');
  };
  const removeTime = (day: string, slot: string) => setSchedule(previous => {
    const remaining = (previous[day] || []).filter(value => value !== slot);
    if (!remaining.length) { const { [day]: _removed, ...rest } = previous; return rest; }
    return { ...previous, [day]: remaining };
  });
  const submit = async () => {
    const amount = Number(price);
    if (!selectedMovie || !scheduledCount || !Number.isFinite(amount) || amount <= 0) {
      setMessage('Chọn phim, nhập giá vé lớn hơn 0 và thêm ít nhất một suất chiếu.'); return;
    }
    const invalidShow = Object.entries(schedule).some(([day, times]) => times.some(slot => !isFutureVietnamShow(day, slot)));
    if (invalidShow) {
      setMessage('Lịch đang có suất đã qua hoặc không hợp lệ. Xóa suất đó hoặc chọn lại ngày giờ tương lai theo giờ Việt Nam.'); return;
    }
    setSaving(true); setMessage('');
    try {
      const result = await api!.addShow({ movieId: selectedMovie.id, showPrice: amount,
        showsInput: Object.entries(schedule).map(([day, times]) => ({ date: day, time: times })) });
      setMessage(result.message || 'Đã thêm lịch chiếu.');
      setSelectedMovie(null); setSchedule({}); setPrice('');
      try { await onShowsAdded(); }
      catch { setMessage('Đã lưu suất chiếu. Catalog chưa tải lại được; hãy kéo làm mới sau.'); }
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Không thêm được lịch chiếu.'); }
    finally { setSaving(false); }
  };

  return <ScrollView contentContainerStyle={styles.page}>
    <Button icon="arrow-left" onPress={onBack}>Quay lại</Button>
    <Text variant="headlineSmall" style={styles.heading}>Quản lý suất chiếu</Text>
    <Text style={styles.muted}>Chỉ tài khoản có quyền admin mới thêm được phim và lịch chiếu. Lịch chiếu được lưu vào database dùng chung với web.</Text>
    {loading ? <ActivityIndicator /> : null}
    {message ? <Text accessibilityRole="alert">{message}</Text> : null}
    <Text variant="titleMedium" style={styles.heading}>Chọn phim đang chiếu</Text>
    <View style={styles.grid}>{movies.slice(0, 20).map(movie => <Card key={movie.id} onPress={() => setSelectedMovie(movie)} style={[styles.movie, selectedMovie?.id === movie.id && styles.selected]}>
      {movie.poster_path ? <Card.Cover source={{ uri: `https://image.tmdb.org/t/p/w342${movie.poster_path}` }} style={styles.poster} /> : <View style={styles.posterPlaceholder}><Text>Không có poster</Text></View>}
      <Card.Content style={styles.movieInfo}><Text variant="titleSmall" numberOfLines={2}>{movie.title}</Text><Text style={styles.muted}>{movie.release_date || ''} · ★ {Number(movie.vote_average || 0).toFixed(1)}</Text></Card.Content>
    </Card>)}</View>
    {selectedMovie ? <Text>Đang chọn: <Text style={styles.heading}>{selectedMovie.title}</Text></Text> : null}
    <TextInput label="Giá vé (VND)" value={price} onChangeText={setPrice} keyboardType="decimal-pad" mode="outlined" />
    <Text variant="titleMedium" style={styles.heading}>Ngày và giờ chiếu</Text>
    <SchedulePicker date={date} time={time} onDateChange={setDate} onTimeChange={setTime} />
    <Button mode="outlined" icon="plus" onPress={addTime}>Thêm giờ chiếu</Button>
    {Object.entries(schedule).map(([day, times]) => <View key={day} style={styles.day}>
      <Text style={styles.heading}>{day}</Text><View style={styles.row}>{times.map(slot => <Chip key={slot} onClose={() => removeTime(day, slot)}>{slot}</Chip>)}</View>
    </View>)}
    <Button mode="contained" icon="movie-plus" loading={saving} disabled={saving || loading} onPress={() => void submit()}>Lưu phim và suất chiếu</Button>
  </ScrollView>;
}

const styles = StyleSheet.create({ page: { padding: 16, paddingBottom: 32, gap: 14 }, heading: { fontWeight: '700' }, muted: { opacity: 0.68 }, grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }, movie: { width: '48%', overflow: 'hidden' }, selected: { borderWidth: 2, borderColor: '#f43f5e' }, poster: { height: 195 }, posterPlaceholder: { height: 195, alignItems: 'center', justifyContent: 'center' }, movieInfo: { padding: 8, gap: 4 }, row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }, day: { gap: 6 } });
