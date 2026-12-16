import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import type { Movie } from '@movie/domain';
import { genreNames } from '@movie/domain';
import { localizeGenre } from './localizeGenre';

const backdrop = (path?: string | null) => path ? `https://image.tmdb.org/t/p/original${path}` : undefined;
const featured = (movies: Movie[]) => movies.filter(movie => movie.backdrop_path || movie.poster_path)
  .slice().sort((a, b) => Number(b.vote_average || 0) - Number(a.vote_average || 0)).slice(0, 8);

export function HomeHero({ movies, onSelect }: { movies: Movie[]; onSelect(movie: Movie): void }) {
  const slides = useMemo(() => featured(movies), [movies]);
  const [index, setIndex] = useState(0);
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (slides.length < 2) return;
    const timer = setInterval(() => setIndex(current => (current + 1) % slides.length), 6500);
    return () => clearInterval(timer);
  }, [slides.length]);

  useEffect(() => {
    fade.setValue(0.35);
    Animated.timing(fade, { toValue: 1, duration: 650, useNativeDriver: true }).start();
  }, [index, fade]);

  const movie = slides[index];
  if (!movie) return null;
  const image = backdrop(movie.backdrop_path || movie.poster_path);
  const year = movie.release_date ? new Date(movie.release_date).getFullYear() : null;
  const genres = genreNames(movie).slice(0, 2).map(localizeGenre).join(' · ');

  return <View style={styles.hero}>
    {image ? <Animated.Image source={{ uri: image }} resizeMode="cover" style={[StyleSheet.absoluteFill, styles.image, { opacity: fade }]} /> : null}
    <View pointerEvents="none" style={styles.shade} />
    <View style={styles.content}>
      <View style={styles.brand}><Text style={styles.featured}>PHIM NỔI BẬT</Text></View>
      <Text numberOfLines={3} style={styles.title}>{movie.title}</Text>
      <Text numberOfLines={1} style={styles.meta}>{[genres, year, movie.runtime ? `${movie.runtime} phút` : null].filter(Boolean).join('  ·  ')}</Text>
      {movie.overview ? <Text numberOfLines={3} style={styles.overview}>{movie.overview}</Text> : null}
      <Button mode="contained" icon="arrow-right" contentStyle={styles.buttonContent} onPress={() => onSelect(movie)}>
        Xem suất chiếu
      </Button>
      <View style={styles.dots} accessibilityLabel="Chọn phim nổi bật">
        {slides.map((item, dotIndex) => <Pressable key={item._id} accessibilityRole="button" accessibilityLabel={`Phim nổi bật ${dotIndex + 1}: ${item.title}`} onPress={() => setIndex(dotIndex)} style={[styles.dot, index === dotIndex && styles.activeDot]} />)}
      </View>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  hero: { height: 450, overflow: 'hidden', justifyContent: 'flex-end', backgroundColor: '#111827' },
  image: { width: '100%', height: '100%' },
  shade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.56)' },
  content: { paddingHorizontal: 20, paddingTop: 105, paddingBottom: 22, gap: 11 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  featured: { color: '#fff', fontSize: 11, fontWeight: '700', letterSpacing: 1.2, backgroundColor: 'rgba(229,9,20,0.82)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 5 },
  title: { color: '#fff', fontSize: 34, fontWeight: '800', lineHeight: 39 },
  meta: { color: '#e5e7eb', fontSize: 13, fontWeight: '600' },
  overview: { color: '#e5e7eb', fontSize: 13, lineHeight: 19 },
  buttonContent: { flexDirection: 'row-reverse', height: 42 },
  dots: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7, paddingTop: 4 },
  dot: { width: 7, height: 7, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.45)' },
  activeDot: { width: 22, backgroundColor: '#ff385c' },
});
