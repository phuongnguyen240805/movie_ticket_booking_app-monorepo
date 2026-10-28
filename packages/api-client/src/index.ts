import { parseCatalogResponse, type CatalogResponse } from '@movie/contracts';

export function createCatalogClient(baseUrl: string, fetcher: typeof fetch = fetch) {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('API URL must be an HTTP(S) origin without credentials, query or fragment');
  }
  return {
    async getCatalog(): Promise<CatalogResponse> {
      const response = await fetcher(`${baseUrl.replace(/\/$/, '')}/api/v2/catalog/snapshot`, {
        signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw new Error(`Catalog HTTP ${response.status}`);
      return parseCatalogResponse(await response.json());
    },
  };
}
