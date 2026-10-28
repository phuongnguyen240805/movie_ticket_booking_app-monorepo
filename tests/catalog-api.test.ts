import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createCatalogClient } from '@movie/api-client';
import { parseCatalogResponse } from '@movie/contracts';
// Existing API is JavaScript; exercise it over HTTP rather than mocking Express.
// @ts-expect-error legacy JavaScript module has no declarations
import { createApp } from '../apps/api/src/app.js';
// @ts-expect-error legacy JavaScript module has no declarations
import { demoMovies, demoRoutes } from '../apps/api/src/data/demo.js';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
    server.closeAllConnections();
  })));
});

async function listen(options = {}) {
  const app = createApp(options);
  const server: Server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No HTTP address');
  return `http://127.0.0.1:${address.port}`;
}

describe('API contracts and shared HTTP client', () => {
  it('serves V1 movie JSON unchanged and V2 via the real shared client', async () => {
    const url = await listen({ getCatalog: async () => demoMovies, source: 'demo', legacyRoutes: demoRoutes });
    const legacy = await (await fetch(`${url}/api/show/all`)).json();
    expect(legacy).toEqual({ success: true, shows: demoMovies });
    const result = await createCatalogClient(url).getCatalog();
    expect(result.movies).toEqual(legacy.shows);
    expect(result.source).toBe('demo');
    expect(await (await fetch(`${url}/api/health`)).json()).toMatchObject({ success: true });
  });

  it('demo mode cannot accept reservations or pretend payments succeeded', async () => {
    const url = await listen({ source: 'demo', legacyRoutes: demoRoutes });
    const response = await fetch(`${url}/api/booking/create`, { method: 'POST' });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ success: false });
  });

  it('preserves nested fields, unknown metadata and nulls', () => {
    const movies = [{ _id: '123', title: 'Phim tiếng Việt', poster_path: null,
      casts: [{ id: 2, name: 'A', character: 'B' }], genres: [{ id: 1, name: 'Drama' }], extra: { nested: [2, 1] } }];
    expect(parseCatalogResponse({ success: true, movies, source: 'mongo', fetchedAt: new Date().toISOString() }).movies).toEqual(movies);
  });

  it('rejects HTTP errors and invalid payload before cache can be replaced', async () => {
    const failed = createCatalogClient('http://localhost', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })));
    await expect(failed.getCatalog()).rejects.toThrow('503');
    const broken = createCatalogClient('http://localhost', vi.fn().mockResolvedValue(Response.json({ success: true, movies: [] })));
    await expect(broken.getCatalog()).rejects.toThrow('Invalid catalog');
  });

  it('does not return provider secrets to a client on API failure', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const url = await listen({ getCatalog: async () => { throw new Error('private connection string'); } });
      const response = await fetch(`${url}/api/v2/catalog/snapshot`);
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain('private connection');
    } finally { spy.mockRestore(); }
  });
});
