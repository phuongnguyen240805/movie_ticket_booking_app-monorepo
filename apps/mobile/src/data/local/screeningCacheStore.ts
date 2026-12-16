import type { ShowTime } from '@movie/api-client';
import type { CachedScreening, ScreeningCache, SeatLayout } from '@movie/domain';
import type { SqlDatabase } from './catalogStore';

interface ScreeningRow {
  movie_id: string;
  show_payload: string;
  show_refreshed_at: string;
  occupied_seats: string | null;
  seats_refreshed_at: string | null;
  seat_layout: string;
}

function validateShow(show: ShowTime): void {
  if (!show || typeof show._id !== 'string' || !show._id ||
      typeof show.showDateTime !== 'string' || !Number.isFinite(Date.parse(show.showDateTime)) ||
      typeof show.showPrice !== 'number' || !Number.isFinite(show.showPrice) || show.showPrice < 0) {
    throw new Error('Invalid showtime cache record');
  }
}

function fromRow(row: ScreeningRow): CachedScreening {
  const show = JSON.parse(row.show_payload) as ShowTime;
  validateShow(show);
  const seatLayout = JSON.parse(row.seat_layout) as SeatLayout;
  if (!Array.isArray(seatLayout.rows) || seatLayout.rows.some(value => typeof value !== 'string') ||
      !Number.isInteger(seatLayout.seatsPerRow) || seatLayout.seatsPerRow < 1) {
    throw new Error('Invalid cached seat map');
  }
  const occupiedSeats = row.occupied_seats === null ? null : JSON.parse(row.occupied_seats) as unknown;
  if (occupiedSeats !== null && (!Array.isArray(occupiedSeats) || occupiedSeats.some(value => typeof value !== 'string'))) {
    throw new Error('Invalid cached seat status');
  }
  return {
    movieId: row.movie_id,
    show,
    showRefreshedAt: row.show_refreshed_at,
    occupiedSeats: occupiedSeats as string[] | null,
    seatsRefreshedAt: row.seats_refreshed_at,
    seatLayout,
  };
}

export class ScreeningCacheStore implements ScreeningCache {
  constructor(private readonly db: SqlDatabase) {}

  async initialize(): Promise<void> {
    const [version] = await this.db.getAllAsync<{ user_version: number }>('PRAGMA user_version');
    if (version.user_version > 1) throw new Error('Screening cache database is newer than this app; update the app');
    await this.db.execAsync('PRAGMA journal_mode = WAL');
    if (version.user_version === 0) {
      await this.db.withExclusiveTransactionAsync(async transaction => {
        await transaction.execAsync(`
          CREATE TABLE cached_screenings (
            show_id TEXT PRIMARY KEY,
            movie_id TEXT NOT NULL,
            show_payload TEXT NOT NULL,
            show_refreshed_at TEXT NOT NULL,
            occupied_seats TEXT,
            seats_refreshed_at TEXT,
            seat_layout TEXT NOT NULL
          );
          CREATE INDEX cached_screenings_movie_id ON cached_screenings(movie_id);
          PRAGMA user_version = 1;
        `);
      });
    }
  }

  async replaceMovieShows(movieId: string, shows: ShowTime[], refreshedAt: string, seatLayout: SeatLayout): Promise<void> {
    if (!movieId || !Number.isFinite(Date.parse(refreshedAt))) throw new Error('Invalid screening cache metadata');
    if (!Array.isArray(seatLayout.rows) || !Number.isInteger(seatLayout.seatsPerRow) || seatLayout.seatsPerRow < 1) {
      throw new Error('Invalid seat map');
    }
    shows.forEach(validateShow);
    const layoutPayload = JSON.stringify(seatLayout);
    await this.db.withExclusiveTransactionAsync(async transaction => {
      for (const show of shows) {
        await transaction.runAsync(`INSERT INTO cached_screenings
          (show_id,movie_id,show_payload,show_refreshed_at,seat_layout)
          VALUES (?,?,?,?,?)
          ON CONFLICT(show_id) DO UPDATE SET movie_id=excluded.movie_id,
            show_payload=excluded.show_payload,show_refreshed_at=excluded.show_refreshed_at,
            seat_layout=excluded.seat_layout`,
        show._id, movieId, JSON.stringify(show), refreshedAt, layoutPayload);
      }
      if (shows.length) {
        const placeholders = shows.map(() => '?').join(',');
        await transaction.runAsync(`DELETE FROM cached_screenings WHERE movie_id=? AND show_id NOT IN (${placeholders})`,
          movieId, ...shows.map(show => show._id));
      } else {
        await transaction.runAsync('DELETE FROM cached_screenings WHERE movie_id=?', movieId);
      }
    });
  }

  async saveOccupiedSeats(showId: string, occupiedSeats: string[], refreshedAt: string): Promise<void> {
    if (!showId || !Array.isArray(occupiedSeats) || occupiedSeats.some(seat => typeof seat !== 'string') ||
        !Number.isFinite(Date.parse(refreshedAt))) throw new Error('Invalid occupied seat cache record');
    await this.db.runAsync('UPDATE cached_screenings SET occupied_seats=?,seats_refreshed_at=? WHERE show_id=?',
      JSON.stringify(occupiedSeats), refreshedAt, showId);
  }

  async readForMovies(movieIds: string[]): Promise<CachedScreening[]> {
    if (!movieIds.length) return [];
    const placeholders = movieIds.map(() => '?').join(',');
    const rows = await this.db.getAllAsync<ScreeningRow>(
      `SELECT movie_id,show_payload,show_refreshed_at,occupied_seats,seats_refreshed_at,seat_layout
       FROM cached_screenings WHERE movie_id IN (${placeholders}) ORDER BY show_refreshed_at DESC`, ...movieIds);
    return rows.map(fromRow);
  }

  async readAll(): Promise<CachedScreening[]> {
    const rows = await this.db.getAllAsync<ScreeningRow>(
      'SELECT movie_id,show_payload,show_refreshed_at,occupied_seats,seats_refreshed_at,seat_layout FROM cached_screenings ORDER BY show_refreshed_at DESC');
    return rows.map(fromRow);
  }
}
