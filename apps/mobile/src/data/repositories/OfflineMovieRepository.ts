import type { CatalogSnapshot, MovieRepository } from '@movie/domain';
import type { CatalogResponse } from '@movie/contracts';
import type { CatalogStore } from '../local/catalogStore';

export class OfflineMovieRepository implements MovieRepository {
  private pending: Promise<CatalogSnapshot> | null = null;
  constructor(private readonly store: CatalogStore, private readonly remote: { getCatalog(): Promise<CatalogResponse> }) {}
  readCached(): Promise<CatalogSnapshot> { return this.store.read(); }
  refresh(): Promise<CatalogSnapshot> {
    if (this.pending) return this.pending;
    this.pending = (async () => {
      const response = await this.remote.getCatalog();
      await this.store.replace(response.movies, response.fetchedAt);
      return this.store.read();
    })().finally(() => { this.pending = null; });
    return this.pending;
  }
}
