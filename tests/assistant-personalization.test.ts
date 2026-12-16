import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { AssistantFeedback, Movie } from '@movie/domain';
import { AssistantFeedbackStoreSqlite } from '../apps/mobile/src/data/local/assistantFeedbackStore';
import type { SqlDatabase, SqlConnection, SqlValue } from '../apps/mobile/src/data/local/catalogStore';
import { parseScreeningPreferences, rankMovies, rankScreenings } from '../apps/mobile/src/presentation/screeningAssistant';

class NodeSqlite implements SqlDatabase {
  readonly connection: DatabaseSync;
  constructor(file: string) { this.connection = new DatabaseSync(file); }
  async execAsync(sql: string) { this.connection.exec(sql); }
  async runAsync(sql: string, ...params: SqlValue[]) { return this.connection.prepare(sql).run(...params); }
  async getAllAsync<T>(sql: string, ...params: SqlValue[]): Promise<T[]> { return this.connection.prepare(sql).all(...params) as T[]; }
  async withExclusiveTransactionAsync(task: (transaction: SqlConnection) => Promise<void>) {
    this.connection.exec('BEGIN IMMEDIATE');
    try { await task(this); this.connection.exec('COMMIT'); }
    catch (error) { this.connection.exec('ROLLBACK'); throw error; }
  }
}

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });

function feedbackStore() {
  const dir = mkdtempSync(path.join(tmpdir(), 'movie-assistant-profile-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const db = new NodeSqlite(path.join(dir, 'profile.sqlite'));
  cleanups.push(() => db.connection.close());
  const store = new AssistantFeedbackStoreSqlite(db);
  return { store, initialize: () => store.initialize() };
}

const feedback = (values: Partial<AssistantFeedback> = {}): AssistantFeedback => ({
  movieId: 'movie-1', genres: ['Comedy'], timeWindow: null, seatZone: 'any', sentiment: 1,
  createdAt: '2026-12-14T10:00:00.000Z', ...values,
});

describe('local assistant personalization', () => {
  it('persists explicit feedback on device and supports deleting it', async () => {
    const { store, initialize } = feedbackStore();
    await initialize();
    await store.add(feedback({ timeWindow: 'evening', seatZone: 'middle' }));
    expect(await store.read()).toEqual([feedback({ timeWindow: 'evening', seatZone: 'middle' })]);
    await store.clear();
    expect(await store.read()).toEqual([]);
  });

  it('moves movies the user liked upward and disliked genres downward', () => {
    const movies: Movie[] = [
      { _id: 'comedy', title: 'A', genres: ['Comedy'], vote_average: 7 },
      { _id: 'drama', title: 'B', genres: ['Drama'], vote_average: 8 },
    ];
    const liked = rankMovies(movies, parseScreeningPreferences('phim'), [feedback()]);
    expect(liked[0]._id).toBe('comedy');
    const disliked = rankMovies(movies, parseScreeningPreferences('phim'), [feedback({ sentiment: -1 })]);
    expect(disliked[0]._id).toBe('drama');
  });

  it('ranks the preferred time window and seat zone, with an available-seat fallback', () => {
    const movie: Movie = { _id: 'movie-1', title: 'Movie', genres: ['Comedy'] };
    const shows = [
      { _id: 'morning', showDateTime: '2027-01-01T01:00:00.000Z', showPrice: 100 },
      { _id: 'evening', showDateTime: '2027-01-01T12:00:00.000Z', showPrice: 100 },
    ];
    const showsByMovie = new Map([[movie._id, shows]]);
    const occupiedByShow = new Map(shows.map(show => [show._id, [] as string[]]));
    const profile = [feedback({ timeWindow: 'evening', seatZone: 'back' })];
    const options = rankScreenings([movie], showsByMovie, occupiedByShow, parseScreeningPreferences('phim'), profile);
    expect(options[0].show._id).toBe('evening');
    expect(options[0].seats[0]?.[0]).toBe('G');

    const noBackSeats = new Map(shows.map(show => [show._id, ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'H1', 'I1', 'J1']]));
    const fallback = rankScreenings([movie], new Map([[movie._id, [shows[1]]]]), noBackSeats, parseScreeningPreferences('phim'), profile);
    expect(fallback[0].seats[0]?.[0]).not.toBe('G');
  });
});
