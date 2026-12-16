import { parseBookings, parseMovies, parseCatalogResponse, type CatalogResponse } from '@movie/contracts';
export type { Booking } from '@movie/contracts';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export interface ShowTime { _id: string; showDateTime: string; showPrice: number }
export interface NowPlayingMovie {
  id: number; title: string; overview?: string; poster_path?: string | null; backdrop_path?: string | null;
  release_date?: string; vote_average?: number; vote_count?: number;
}
export interface AdminShow {
  _id: string; showDateTime: string; showPrice: number;
  movie: { _id: string; title: string; poster_path?: string | null };
  occupiedSeats: Record<string, string>;
}
export interface AdminBooking {
  _id: string; user: { name?: string; email?: string }; show: AdminShow;
  amount: number; bookedSeats: string[]; isPaid: boolean; status: string;
}
export interface AdminDashboard {
  totalBookings: number; totalRevenue: number; activeShows: AdminShow[]; totalUser: number;
}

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
    getMovieDetails: (movieId: string) => request<{ success: true; movie: import('@movie/domain').Movie; trailer: Array<{ site: string; type: string; key: string; name?: string }> }>(`/api/v2/movies/${encodeURIComponent(movieId)}`),
    getShows: (movieId: string) => request<{ success: true; shows: ShowTime[] }>(`/api/v2/movies/${encodeURIComponent(movieId)}/shows`),
    getOccupiedSeats: (showId: string) => request<{ success: true; occupiedSeats: string[] }>(`/api/booking/seats/${encodeURIComponent(showId)}`),
    getBookings: async () => parseBookings(await request('/api/v2/me/bookings', {}, true)),
    getBookingReceiptBase64: (bookingId: string) => request<{ success: true; filename: string; contentBase64: string }>(`/api/v2/me/bookings/${encodeURIComponent(bookingId)}/receipt/base64`, {}, true),
    getBookingReceipt: async (bookingId: string, tokenOverride?: string | null): Promise<Blob> => {
      const token = tokenOverride ?? await options.getToken?.();
      if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue');
      const response = await fetcher(`${baseUrl.replace(/\/$/, '')}/api/v2/me/bookings/${encodeURIComponent(bookingId)}/receipt`, {
        headers: { Accept: 'application/pdf', Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) {
        let error: { code?: string; message?: string } = {};
        try { error = await response.json(); } catch { /* retain a useful HTTP fallback */ }
        throw new ApiError(response.status, error.code ?? 'API_ERROR', error.message ?? `API HTTP ${response.status}`);
      }
      return response.blob();
    },
    getFavorites: async () => {
      const result = await request<{ movies: unknown }>('/api/v2/me/favorites', {}, true);
      return { success: true as const, movies: parseMovies(result.movies) };
    },
    setFavorite: (movieId: string, favorite: boolean, version?: number) => request<{ success: true; favorite: boolean; version: number }>(`/api/v2/me/favorites/${encodeURIComponent(movieId)}`, { method: 'PUT', body: JSON.stringify({ favorite, version }) }, true),
    createBooking: (showId: string, selectedSeats: string[], requestKey: string, returnUrl?: string) => request<{ success: true; bookingId: string; checkoutUrl: string; holdExpiresAt: string }>('/api/v2/bookings', { method: 'POST', headers: { 'Idempotency-Key': requestKey }, body: JSON.stringify({ showId, selectedSeats, ...(returnUrl ? { returnUrl } : {}) }) }, true),
    isAdmin: () => request<{ success: true; isAdmin: boolean }>('/api/admin/is-admin', {}, true),
    getAdminDashboard: () => request<{ success: true; dashboardData: AdminDashboard }>('/api/admin/dashboard', {}, true),
    getAdminShows: () => request<{ success: true; shows: AdminShow[] }>('/api/admin/all-shows', {}, true),
    getAdminBookings: () => request<{ success: true; bookings: AdminBooking[] }>('/api/admin/all-bookings', {}, true),
    getNowPlaying: () => request<{ success: true; movies: NowPlayingMovie[] }>('/api/show/now-playing', {}, true),
    addShow: (input: { movieId: number; showsInput: { date: string; time: string[] }[]; showPrice: number }) => request<{ success: true; message: string }>('/api/show/add', { method: 'POST', body: JSON.stringify(input) }, true),
  };
}

export function createCatalogClient(baseUrl: string, fetcher: typeof fetch = fetch) {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('API URL must be an HTTP(S) origin without credentials, query or fragment');
  }
  return { getCatalog: createApiClient(baseUrl, { fetcher }).getCatalog };
}
