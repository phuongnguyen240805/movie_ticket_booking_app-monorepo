import type { Movie } from '@movie/domain';

export interface CatalogResponse {
  success: true;
  movies: Movie[];
  fetchedAt: string;
  source: 'mongo' | 'postgres' | 'demo';
}

export interface Booking {
  _id: string; user: string; show: { _id: string; movie: { _id: string; title: string }; showDateTime: string };
  amount: number; bookedSeats: string[]; isPaid: boolean; status: string; paymentLink: string; holdExpiresAt: string;
}

export function parseBookings(value: unknown): { success: true; bookings: Booking[] } {
  if (!isObject(value) || value.success !== true || !Array.isArray(value.bookings)) throw new Error('Invalid bookings response');
  for (const b of value.bookings) {
    if (!isObject(b) || typeof b._id !== 'string' || typeof b.user !== 'string' || typeof b.isPaid !== 'boolean' ||
        typeof b.amount !== 'number' || !Number.isFinite(b.amount) || b.amount < 0 || typeof b.paymentLink !== 'string' ||
        !['pending', 'paid', 'expired', 'payment_review'].includes(String(b.status)) ||
        !Array.isArray(b.bookedSeats) || b.bookedSeats.some(s => typeof s !== 'string') ||
        typeof b.holdExpiresAt !== 'string' || !Number.isFinite(Date.parse(b.holdExpiresAt)) ||
        !isObject(b.show) || typeof b.show._id !== 'string' || typeof b.show.showDateTime !== 'string' || !Number.isFinite(Date.parse(b.show.showDateTime)) ||
        !isObject(b.show.movie) || typeof b.show.movie._id !== 'string' || typeof b.show.movie.title !== 'string') throw new Error('Invalid booking record');
  }
  return { success: true, bookings: value.bookings as Booking[] };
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
    !Number.isFinite(Date.parse(value.fetchedAt)) || !['mongo', 'postgres', 'demo'].includes(String(value.source))) {
    throw new Error('Invalid catalog response');
  }
  return { success: true, movies: parseMovies(value.movies), fetchedAt: value.fetchedAt,
    source: value.source as CatalogResponse['source'] };
}
