import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

it('uses the API origin from env and forwards auth and JSON for mutations', async () => {
    vi.stubEnv('VITE_BASE_URL', 'https://new-api.example.test/');
    const fetcher = vi.fn().mockImplementation(async () => Response.json({ success: true }));
    vi.stubGlobal('fetch', fetcher);
    const { default: api } = await import('../services/api');
    await api.post('/api/booking/create', { showId: 'show-one' }, { headers: { Authorization: 'Bearer fixture' } });
    expect(fetcher.mock.calls[0][0]).toBe('https://new-api.example.test/api/booking/create');
    expect(fetcher.mock.calls[0][1].headers.get('Authorization')).toBe('Bearer fixture');
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ showId: 'show-one' });
});

it('uses relative /api requests when the dev API origin is empty', async () => {
    vi.stubEnv('VITE_BASE_URL', '');
    const fetcher = vi.fn().mockImplementation(async () => Response.json({ success: true, shows: [] }));
    vi.stubGlobal('fetch', fetcher);
    const { default: api } = await import('../services/api');
    await api.get('/api/show/all');
    expect(fetcher.mock.calls[0][0]).toBe('/api/show/all');
});
