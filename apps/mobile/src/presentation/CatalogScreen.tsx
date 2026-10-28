import { useEffect, useMemo, useState } from 'react';
import { BackHandler, FlatList, Image, StyleSheet, View } from 'react-native';
import { ActivityIndicator, Button, Card, Chip, Searchbar, Text, useTheme } from 'react-native-paper';
import { filterMovies, genreNames, type CatalogSnapshot, type Movie } from '@movie/domain';

interface Props {
  snapshot: CatalogSnapshot;
  busy: boolean;
  error: string;
  onRefresh(): void;
}

export function CatalogScreen({ snapshot, busy, error, onRefresh }: Props) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Movie | null>(null);
  useEffect(() => {
    if (!selected) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { setSelected(null); return true; });
    return () => listener.remove();
  }, [selected]);
  const theme = useTheme();
  const movies = useMemo(() => filterMovies(snapshot.movies, { search }), [snapshot.movies, search]);
  const poster = (movie: Movie) => movie.poster_path
    ? <Image accessibilityLabel={`Poster ${movie.title}`} style={styles.poster}
      source={{ uri: `https://image.tmdb.org/t/p/w500${movie.poster_path}` }} /> : null;

  if (selected) return <FlatList data={[]} renderItem={() => null} contentContainerStyle={styles.content}
    ListHeaderComponent={<View style={styles.details}>
      <Button onPress={() => setSelected(null)} accessibilityLabel="Quay lại danh sách">Quay lại</Button>
      {poster(selected)}
      <Text variant="headlineMedium">{selected.title}</Text>
      <Text>{genreNames(selected).join(' · ')}</Text>
      <Text>{selected.runtime ? `${selected.runtime} phút` : ''} · {selected.release_date || ''}</Text>
      <Text>{selected.overview || 'Chưa có mô tả.'}</Text>
      <Text variant="bodySmall">Thông tin đã tải từ danh sách phim. Đặt vé và thanh toán sẽ được bổ sung theo kế hoạch.</Text>
    </View>} />;

  return <View style={styles.container}>
    <Searchbar placeholder="Tìm phim" accessibilityLabel="Tìm phim" value={search} onChangeText={setSearch} style={styles.search} />
    <View style={styles.status}>
      <Text variant="bodySmall">{snapshot.refreshedAt
        ? `Dữ liệu đã lưu · ${new Date(snapshot.refreshedAt).toLocaleString('vi-VN')}`
        : 'Chưa có dữ liệu trên thiết bị'}</Text>
      {snapshot.movies.some(movie => movie._id.startsWith('demo-')) && <Chip>Dữ liệu demo</Chip>}
      {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text> : null}
      {busy && <ActivityIndicator accessibilityLabel="Đang cập nhật" size="small" />}
    </View>
    <FlatList data={movies} keyExtractor={movie => movie._id} refreshing={busy} onRefresh={onRefresh}
      contentContainerStyle={styles.content} initialNumToRender={6}
      ListEmptyComponent={<Text>{busy ? 'Đang tải phim…' : snapshot.movies.length ? 'Không tìm thấy phim.' : 'Kết nối mạng và chọn Cập nhật để tải phim lần đầu.'}</Text>}
      renderItem={({ item }) => <Card onPress={() => setSelected(item)} style={styles.card} accessibilityLabel={`Xem ${item.title}`}>
        {poster(item)}
        <Card.Content style={styles.cardContent}>
          <Text variant="titleLarge">{item.title}</Text>
          <Text>{genreNames(item).join(' · ')}</Text>
          <Text numberOfLines={3}>{item.overview}</Text>
        </Card.Content>
      </Card>} />
    <Button mode="contained" onPress={onRefresh} disabled={busy} style={styles.refresh}>Cập nhật</Button>
  </View>;
}

const styles = StyleSheet.create({
  container: { flex: 1 }, search: { marginHorizontal: 16, marginTop: 8 },
  status: { padding: 16, gap: 8 }, content: { padding: 16, paddingBottom: 24, flexGrow: 1 },
  card: { marginBottom: 16, overflow: 'hidden' }, cardContent: { paddingVertical: 16, gap: 8 },
  poster: { width: '100%', height: 240, resizeMode: 'cover' },
  details: { gap: 16 }, refresh: { margin: 16, minHeight: 48, justifyContent: 'center' },
});
