import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ScreeningCacheStore } from '../apps/mobile/src/data/local/screeningCacheStore';
import { isCacheFresh, formatCacheAge, SCREENING_MAX_AGE_MS, SEAT_STATUS_MAX_AGE_MS, SCREENING_SEAT_LAYOUT } from '@movie/domain';
import type { SqlDatabase, SqlConnection, SqlValue } from '../apps/mobile/src/data/local/catalogStore';

class NodeSqlite implements SqlDatabase {
  readonly connection: DatabaseSync;
  constructor(file: string) { this.connection = new DatabaseSync(file); }
  async execAsync(sql: string) { this.connection.exec(sql); }
  async runAsync(sql: string, ...params: SqlValue[]) { return this.connection.prepare(sql).run(...params); }
  async getAllAsync<T>(sql: string, ...params: SqlValue[]): Promise<T[]> {
    return this.connection.prepare(sql).all(...params) as T[];
  }
  async withExclusiveTransactionAsync(task: (transaction: SqlConnection) => Promise<void>) {
    this.connection.exec('BEGIN IMMEDIATE');
    try { await task(this); this.connection.exec('COMMIT'); }
    catch (error) { this.connection.exec('ROLLBACK'); throw error; }
  }
}

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

function store() {
  const dir = mkdtempSync(path.join(tmpdir(), 'movie-screening-cache-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new NodeSqlite(path.join(dir, 'screenings.sqlite'));
  cleanups.push(() => db.connection.close());
  const cache = new ScreeningCacheStore(db);
  return { cache, initialize: () => cache.initialize() };
}

describe('offline screening cache', () => {
  it('persists show, price, seat map and occupied status in SQLite', async () => {
    const { cache, initialize } = store();
    await initialize();
    const show = { _id: 'show-1', showDateTime: '2026-12-20T12:00:00.000Z', showPrice: 150 };
    const fetchedAt = '2026-12-13T10:00:00.000Z';
    await cache.replaceMovieShows('movie-1', [show], fetchedAt, SCREENING_SEAT_LAYOUT);
    await cache.saveOccupiedSeats(show._id, ['A1', 'B4'], fetchedAt);
    expect(await cache.readForMovies(['movie-1'])).toEqual([{
      movieId: 'movie-1', show, showRefreshedAt: fetchedAt,
      occupiedSeats: ['A1', 'B4'], seatsRefreshedAt: fetchedAt, seatLayout: SCREENING_SEAT_LAYOUT,
    }]);
  });

  it('refreshes a show without erasing its saved seat status', async () => {
    const { cache, initialize } = store();
    await initialize();
    const show = { _id: 'show-1', showDateTime: '2026-12-20T12:00:00.000Z', showPrice: 150 };
    await cache.replaceMovieShows('movie-1', [show], '2026-12-13T10:00:00.000Z', SCREENING_SEAT_LAYOUT);
    await cache.saveOccupiedSeats(show._id, ['A1'], '2026-12-13T10:01:00.000Z');
    await cache.replaceMovieShows('movie-1', [{ ...show, showPrice: 175 }], '2026-12-13T10:02:00.000Z', SCREENING_SEAT_LAYOUT);
    const [cached] = await cache.readForMovies(['movie-1']);
    expect(cached.show.showPrice).toBe(175);
    expect(cached.occupiedSeats).toEqual(['A1']);
    expect(cached.seatsRefreshedAt).toBe('2026-12-13T10:01:00.000Z');
  });

  it('applies the 5 minute seat and 24 hour schedule freshness limits', () => {
    const now = Date.parse('2026-12-13T10:00:00.000Z');
    expect(isCacheFresh(new Date(now - SEAT_STATUS_MAX_AGE_MS).toISOString(), SEAT_STATUS_MAX_AGE_MS, now)).toBe(true);
    expect(isCacheFresh(new Date(now - SEAT_STATUS_MAX_AGE_MS - 1).toISOString(), SEAT_STATUS_MAX_AGE_MS, now)).toBe(false);
    expect(isCacheFresh(new Date(now - SCREENING_MAX_AGE_MS - 1).toISOString(), SCREENING_MAX_AGE_MS, now)).toBe(false);
    expect(isCacheFresh(new Date(now + 1).toISOString(), SCREENING_MAX_AGE_MS, now)).toBe(false);
    expect(formatCacheAge(new Date(now - 6 * 60_000).toISOString(), now)).toBe('6 phút trước');
  });

  it('removes screenings after an empty refreshed schedule', async () => {
    const { cache, initialize } = store();
    await initialize();
    await cache.replaceMovieShows('movie-1', [{ _id: 'show-1', showDateTime: '2026-12-20T12:00:00.000Z', showPrice: 150 }], '2026-12-13T10:00:00.000Z', SCREENING_SEAT_LAYOUT);
    await cache.replaceMovieShows('movie-1', [], '2026-12-13T10:01:00.000Z', SCREENING_SEAT_LAYOUT);
    expect(await cache.readForMovies(['movie-1'])).toEqual([]);
  });
});
