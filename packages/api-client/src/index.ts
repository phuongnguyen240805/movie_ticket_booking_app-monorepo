import { parseBookings, parseMovies, parseCatalogResponse, type CatalogResponse } from '@movie/contracts';
export type { Booking } from '@movie/contracts';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export interface ShowTime { _id: string; showDateTime: string; showPrice: number }

export function createApiClient(baseUrl: string, options: { getToken?: () => Promise<string | null>; fetcher?: typeof fetch } = {}) {
  if (baseUrl) {
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new Error('API URL must be an HTTP(S) origin without credentials, path, query or fragment');
    }
  }
  const fetcher = options.fetcher ?? fetch;
  async function request<T>(path: string, init: RequestInit = {}, authenticated = false): Promise<T> {
    if (!path.startsWith('/api/') || path.includes('..') || path.includes('\\')) throw new Error('Invalid API path');
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (init.body) headers.set('Content-Type', 'application/json');
    if (authenticated) {
      const token = await options.getToken?.();
      if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue');
      headers.set('Authorization', `Bearer ${token}`);
    }
    const response = await fetcher(`${baseUrl.replace(/\/$/, '')}${path}`, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(15_000) });
    let body: unknown;
    try { body = await response.json(); } catch { throw new ApiError(response.status, 'INVALID_RESPONSE', 'Invalid API response'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(response.status, 'INVALID_RESPONSE', 'Invalid API response');
    const data = body as { success?: boolean; code?: string; message?: string };
    if (!response.ok || data.success === false) throw new ApiError(response.status, data.code ?? 'API_ERROR', data.message ?? `API HTTP ${response.status}`);
    return body as T;
  }
  return {
    request,
    getCatalog: async () => parseCatalogResponse(await request('/api/v2/catalog/snapshot')),
    getShows: (movieId: string) => request<{ success: true; shows: ShowTime[] }>(`/api/v2/movies/${encodeURIComponent(movieId)}/shows`),
    getBookings: async () => parseBookings(await request('/api/v2/me/bookings', {}, true)),
    getFavorites: async () => {
      const result = await request<{ movies: unknown }>('/api/v2/me/favorites', {}, true);
      return { success: true as const, movies: parseMovies(result.movies) };
    },
    setFavorite: (movieId: string, favorite: boolean, version?: number) => request<{ success: true; favorite: boolean; version: number }>(`/api/v2/me/favorites/${encodeURIComponent(movieId)}`, { method: 'PUT', body: JSON.stringify({ favorite, version }) }, true),
    createBooking: (showId: string, selectedSeats: string[], requestKey: string) => request<{ success: true; bookingId: string; checkoutUrl: string; holdExpiresAt: string }>('/api/v2/bookings', { method: 'POST', headers: { 'Idempotency-Key': requestKey }, body: JSON.stringify({ showId, selectedSeats }) }, true),
  };
}

export function createCatalogClient(baseUrl: string, fetcher: typeof fetch = fetch) {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('API URL must be an HTTP(S) origin without credentials, query or fragment');
  }
  return { getCatalog: createApiClient(baseUrl, { fetcher }).getCatalog };
}
