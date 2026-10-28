import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CatalogResponse } from '@movie/contracts';
import { GetMovies, RefreshMovies } from '@movie/domain';
import { CatalogStore, type SqlDatabase, type SqlConnection, type SqlValue } from '../apps/mobile/src/data/local/catalogStore';
import { OfflineMovieRepository } from '../apps/mobile/src/data/repositories/OfflineMovieRepository';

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
const snapshot: CatalogResponse = { success: true, source: 'mongo', fetchedAt: '2026-10-24T01:02:03Z',
  movies: [{ _id: '001', title: 'Phim Việt', genres: [{ id: 1, name: 'Drama' }],
    casts: [{ name: 'Actor', character: 'Hero' }], overview: null, extra: [2, 1] }] };

function database(file?: string) {
  if (!file) {
    const dir = mkdtempSync(path.join(tmpdir(), 'movie-offline-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    file = path.join(dir, 'cache.sqlite');
  }
  const db = new NodeSqlite(file);
  let closed = false;
  const close = () => { if (!closed) { db.connection.close(); closed = true; } };
  cleanups.push(close);
  return { db, file, close };
}

describe('mobile offline repository against real file-backed SQLite', () => {
  it('persists the full movie JSON across connection close/reopen and network failure', async () => {
    const first = database();
    const store = new CatalogStore(first.db);
    await store.initialize();
    const repository = new OfflineMovieRepository(store, { getCatalog: async () => snapshot });
    await new RefreshMovies(repository).execute();
    first.close();
    const second = database(first.file);
    const reopened = new CatalogStore(second.db);
    await reopened.initialize();
    const offline = new OfflineMovieRepository(reopened, { getCatalog: async () => { throw new Error('offline'); } });
    expect(await new GetMovies(offline).execute()).toEqual({ movies: snapshot.movies, refreshedAt: snapshot.fetchedAt });
    await expect(offline.refresh()).rejects.toThrow('offline');
    expect((await offline.readCached()).movies).toEqual(snapshot.movies);
  });

  it('rolls back rows and refresh metadata together when a write fails', async () => {
    const { db } = database();
    const store = new CatalogStore(db);
    await store.initialize();
    await store.replace(snapshot.movies, snapshot.fetchedAt);
    await db.execAsync("CREATE TRIGGER reject_bad BEFORE INSERT ON catalog WHEN NEW.id = 'bad' BEGIN SELECT RAISE(ABORT, 'write failed'); END;");
    await expect(store.replace([{ _id: 'ok', title: 'OK' }, { _id: 'bad', title: 'Bad' }], '2026-10-25T00:00:00Z')).rejects.toThrow();
    expect(await store.read()).toEqual({ movies: snapshot.movies, refreshedAt: snapshot.fetchedAt });
  });

  it('retains cache after invalid duplicate IDs and deduplicates concurrent refreshes', async () => {
    const { db } = database();
    const store = new CatalogStore(db);
    await store.initialize();
    const remote = { getCatalog: vi.fn().mockResolvedValue(snapshot) };
    const repository = new OfflineMovieRepository(store, remote);
    await Promise.all([repository.refresh(), repository.refresh(), repository.refresh()]);
    expect(remote.getCatalog).toHaveBeenCalledTimes(1);
    await expect(store.replace([snapshot.movies[0], snapshot.movies[0]], snapshot.fetchedAt)).rejects.toThrow('Duplicate');
    expect((await store.read()).movies).toEqual(snapshot.movies);
    await store.replace([], '2026-10-25T00:00:00Z');
    expect((await store.read()).movies).toEqual([]);
  });

  it('starts empty and refuses to downgrade a newer database schema', async () => {
    const { db } = database();
    const store = new CatalogStore(db);
    await store.initialize();
    expect(await store.read()).toEqual({ movies: [], refreshedAt: null });
    await db.execAsync('PRAGMA user_version = 2');
    await expect(store.initialize()).rejects.toThrow('newer');
  });
});
