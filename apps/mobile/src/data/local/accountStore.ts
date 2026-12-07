import type { SqlDatabase } from './catalogStore';

export class AccountStore {
  private static generation = 0;
  constructor(private readonly db: SqlDatabase) {}
  async initialize() {
    await this.db.execAsync('CREATE TABLE IF NOT EXISTS account_cache (user_id TEXT PRIMARY KEY, payload TEXT NOT NULL)');
  }
  async switchUser(userId: string | null) {
    const generation = ++AccountStore.generation;
    await this.db.withExclusiveTransactionAsync(async sql => {
      if (userId) await sql.runAsync('DELETE FROM account_cache WHERE user_id <> ?', userId);
      else await sql.runAsync('DELETE FROM account_cache');
    });
    return generation;
  }
  async read(userId: string): Promise<string | null> {
    const rows = await this.db.getAllAsync<{ payload: string }>('SELECT payload FROM account_cache WHERE user_id = ?', userId);
    return rows[0]?.payload ?? null;
  }
  async replace(userId: string, generation: number, payload: string) {
    await this.db.withExclusiveTransactionAsync(async sql => {
      // A response from a previous session cannot repopulate cache after logout/account switch.
      if (generation !== AccountStore.generation) return;
      await sql.runAsync('INSERT OR REPLACE INTO account_cache(user_id,payload) VALUES (?,?)', userId, payload);
    });
  }
}
