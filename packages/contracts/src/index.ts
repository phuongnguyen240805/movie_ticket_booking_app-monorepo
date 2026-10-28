import type { Movie } from '@movie/domain';

export interface CatalogResponse {
  success: true;
  movies: Movie[];
  fetchedAt: string;
  source: 'mongo' | 'demo';
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseMovies(value: unknown): Movie[] {
  if (!Array.isArray(value)) throw new Error('Invalid movie list');
  const seen = new Set<string>();
  return value.map(movie => {
    if (!isObject(movie) || typeof movie._id !== 'string' || !movie._id ||
      typeof movie.title !== 'string' || !movie.title) throw new Error('Invalid movie record');
    for (const key of ['genres', 'casts']) {
      if (movie[key] != null && !Array.isArray(movie[key])) throw new Error(`Invalid ${key}`);
    }
    for (const key of ['overview', 'poster_path', 'backdrop_path', 'release_date']) {
      if (movie[key] != null && typeof movie[key] !== 'string') throw new Error(`Invalid ${key}`);
    }
    for (const key of ['runtime', 'vote_average']) {
      if (movie[key] != null && (typeof movie[key] !== 'number' || !Number.isFinite(movie[key]))) {
        throw new Error(`Invalid ${key}`);
      }
    }
    if (seen.has(movie._id)) throw new Error('Duplicate movie ID');
    seen.add(movie._id);
    return movie as Movie;
  });
}

export function parseCatalogResponse(value: unknown): CatalogResponse {
  if (!isObject(value) || value.success !== true || typeof value.fetchedAt !== 'string' ||
    !Number.isFinite(Date.parse(value.fetchedAt)) || !['mongo', 'demo'].includes(String(value.source))) {
    throw new Error('Invalid catalog response');
  }
  return { success: true, movies: parseMovies(value.movies), fetchedAt: value.fetchedAt,
    source: value.source as CatalogResponse['source'] };
}
