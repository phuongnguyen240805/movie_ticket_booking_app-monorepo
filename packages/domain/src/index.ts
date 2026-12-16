export interface Movie {
  _id: string;
  title: string;
  overview?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string | null;
  genres?: Array<string | { id?: number; name?: string }> | null;
  casts?: Array<{ id?: number; name?: string; character?: string; profile_path?: string | null }> | null;
  runtime?: number | null;
  vote_average?: number | null;
  [key: string]: unknown;
}

export interface CatalogSnapshot {
  movies: Movie[];
  refreshedAt: string | null;
}

export interface ScreeningTime {
  _id: string;
  showDateTime: string;
  showPrice: number;
}

export interface SeatLayout {
  rows: string[];
  seatsPerRow: number;
}

export interface CachedScreening {
  movieId: string;
  show: ScreeningTime;
  showRefreshedAt: string;
  occupiedSeats: string[] | null;
  seatsRefreshedAt: string | null;
  seatLayout: SeatLayout;
}

export interface ScreeningCache {
  replaceMovieShows(movieId: string, shows: ScreeningTime[], refreshedAt: string, seatLayout: SeatLayout): Promise<void>;
  saveOccupiedSeats(showId: string, occupiedSeats: string[], refreshedAt: string): Promise<void>;
  readForMovies(movieIds: string[]): Promise<CachedScreening[]>;
  readAll(): Promise<CachedScreening[]>;
}

export type PersonalizationTimeWindow = 'morning' | 'afternoon' | 'evening' | 'late';
export type PersonalizationSeatZone = 'front' | 'middle' | 'back' | 'any';
export interface AssistantFeedback {
  movieId: string;
  genres: string[];
  timeWindow: PersonalizationTimeWindow | null;
  seatZone: PersonalizationSeatZone;
  sentiment: 1 | -1;
  createdAt: string;
}
export interface AssistantFeedbackStore {
  read(): Promise<AssistantFeedback[]>;
  add(feedback: AssistantFeedback): Promise<void>;
  clear(): Promise<void>;
}

// Matches the seat grid already used by the mobile booking screen.
export const SCREENING_SEAT_ROWS = 'ABCDEFGHIJ'.split('');
export const SCREENING_SEATS_PER_ROW = 9;
export const SCREENING_SEAT_LAYOUT: SeatLayout = {
  rows: SCREENING_SEAT_ROWS,
  seatsPerRow: SCREENING_SEATS_PER_ROW,
};
export const SCREENING_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const SEAT_STATUS_MAX_AGE_MS = 5 * 60 * 1000;

export function isCacheFresh(refreshedAt: string | null, maxAgeMs: number, now = Date.now()): boolean {
  if (!refreshedAt) return false;
  const timestamp = Date.parse(refreshedAt);
  return Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= maxAgeMs;
}

export function formatCacheAge(refreshedAt: string | null, now = Date.now()): string {
  if (!refreshedAt) return 'chưa đồng bộ';
  const timestamp = Date.parse(refreshedAt);
  if (!Number.isFinite(timestamp) || timestamp > now) return 'thời điểm không hợp lệ';
  const elapsed = now - timestamp;
  if (elapsed < 60_000) return 'vừa cập nhật';
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} phút trước`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)} giờ trước`;
  return `${Math.floor(elapsed / 86_400_000)} ngày trước`;
}
export interface MovieRepository {
  readCached(): Promise<CatalogSnapshot>;
  refresh(force?: boolean): Promise<CatalogSnapshot>;
}

export class GetMovies {
  constructor(private readonly repository: MovieRepository) {}
  execute(): Promise<CatalogSnapshot> { return this.repository.readCached(); }
}

export class RefreshMovies {
  constructor(private readonly repository: MovieRepository) {}
  execute(force = false): Promise<CatalogSnapshot> { return this.repository.refresh(force); }
}

export const genreNames = (movie: Movie): string[] => (movie.genres || [])
  .map(genre => typeof genre === 'string' ? genre : genre?.name)
  .filter((name): name is string => Boolean(name));

export const releaseMonth = (movie: Movie): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(movie.release_date || '') ? movie.release_date!.slice(0, 7) : '';

export function filterMovies<T extends Movie>(movies: T[], {
  search = '', genre = '', month = '', sort = 'newest',
}: { search?: string; genre?: string; month?: string; sort?: string } = {}): T[] {
  const query = search.trim().toLocaleLowerCase();
  return movies.filter(movie =>
    (!query || `${movie.title} ${movie.overview || ''}`.toLocaleLowerCase().includes(query)) &&
    (!genre || genreNames(movie).includes(genre)) && (!month || releaseMonth(movie) === month)
  ).sort((a, b) => sort === 'rating' ? (b.vote_average || 0) - (a.vote_average || 0)
    : (sort === 'oldest' ? 1 : -1) * (a.release_date || '').localeCompare(b.release_date || ''));
}
