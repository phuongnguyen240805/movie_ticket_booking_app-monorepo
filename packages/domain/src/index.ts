export interface Movie {
  _id: string;
  title: string;
  overview?: string | null;
  poster_path?: string | null;
  backdrop_path?: string | null;
  release_date?: string | null;
  genres?: Array<string | { id?: number; name?: string }> | null;
  casts?: Array<{ id?: number; name?: string; character?: string }> | null;
  runtime?: number | null;
  vote_average?: number | null;
  [key: string]: unknown;
}

export interface CatalogSnapshot {
  movies: Movie[];
  refreshedAt: string | null;
}

export interface MovieRepository {
  readCached(): Promise<CatalogSnapshot>;
  refresh(): Promise<CatalogSnapshot>;
}

export class GetMovies {
  constructor(private readonly repository: MovieRepository) {}
  execute(): Promise<CatalogSnapshot> { return this.repository.readCached(); }
}

export class RefreshMovies {
  constructor(private readonly repository: MovieRepository) {}
  execute(): Promise<CatalogSnapshot> { return this.repository.refresh(); }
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
