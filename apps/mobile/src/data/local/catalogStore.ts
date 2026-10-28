import { parseMovies } from '@movie/contracts';
import type { CatalogSnapshot, Movie } from '@movie/domain';

export type SqlValue = string | number | null;
export interface SqlConnection {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, ...params: SqlValue[]): Promise<unknown>;
  getAllAsync<T>(sql: string, ...params: SqlValue[]): Promise<T[]>;
}
export interface SqlDatabase extends SqlConnection {
  withExclusiveTransactionAsync(task: (transaction: SqlConnection) => Promise<void>): Promise<void>;
}

export class CatalogStore {
  constructor(private readonly db: SqlDatabase) {}

  async initialize(): Promise<void> {
    const [version] = await this.db.getAllAsync<{ user_version: number }>('PRAGMA user_version');
    if (version.user_version > 1) throw new Error('Database is newer than this app; update the app');
    await this.db.execAsync('PRAGMA journal_mode = WAL');
    if (version.user_version === 0) {
      await this.db.withExclusiveTransactionAsync(async transaction => {
        await transaction.execAsync(`
          CREATE TABLE catalog (id TEXT PRIMARY KEY, payload TEXT NOT NULL, ordinal INTEGER NOT NULL);
          CREATE TABLE catalog_metadata (id INTEGER PRIMARY KEY CHECK (id = 1), refreshed_at TEXT NOT NULL);
          PRAGMA user_version = 1;
        `);
      });
    }
  }

  async read(): Promise<CatalogSnapshot> {
    const rows = await this.db.getAllAsync<{ payload: string }>('SELECT payload FROM catalog ORDER BY ordinal');
    const [metadata] = await this.db.getAllAsync<{ refreshed_at: string }>('SELECT refreshed_at FROM catalog_metadata WHERE id = 1');
    return { movies: parseMovies(rows.map(row => JSON.parse(row.payload))), refreshedAt: metadata?.refreshed_at ?? null };
  }

  async replace(movies: Movie[], refreshedAt: string): Promise<void> {
    const validated = parseMovies(movies);
    if (!Number.isFinite(Date.parse(refreshedAt))) throw new Error('Invalid refresh timestamp');
    await this.db.withExclusiveTransactionAsync(async transaction => {
      await transaction.runAsync('DELETE FROM catalog');
      for (const [index, movie] of validated.entries()) {
        await transaction.runAsync('INSERT INTO catalog (id, payload, ordinal) VALUES (?, ?, ?)',
          movie._id, JSON.stringify(movie), index);
      }
      await transaction.runAsync('INSERT OR REPLACE INTO catalog_metadata (id, refreshed_at) VALUES (1, ?)', refreshedAt);
    });
  }
}
