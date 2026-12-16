import { describe, it, expect, vi } from 'vitest';
import { buildApp } from '../src/app.js';

describe('CORS', () => {
  it('includes PATCH and DELETE in Access-Control-Allow-Methods', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      connect: vi.fn(),
    };
    const app = await buildApp({ db: mockDb as any, disableRateLimit: true });
    await app.ready();

    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/rooms/some-room/connections/some-conn',
      headers: {
        'Origin': 'https://albionroads.live',
        'Access-Control-Request-Method': 'PATCH',
      },
    });

    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
    expect(res.headers['access-control-allow-methods']).toContain('DELETE');
    
    await app.close();
  });


  it('allows *.albionroads.live origins', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      connect: vi.fn(),
    };
    const app = await buildApp({ db: mockDb as any, disableRateLimit: true });
    await app.ready();

    const testOrigins = [
      'https://albionroads.live',
      'https://www.albionroads.live',
      'https://app.albionroads.live',
    ];

    for (const origin of testOrigins) {
      const res = await app.inject({
        method: 'OPTIONS',
        url: '/api/rooms',
        headers: {
          'Origin': origin,
          'Access-Control-Request-Method': 'GET',
        },
      });
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    }

    await app.close();
  });

  it('allows Vercel preview origins for the albionroads project, and nothing else on vercel.app', async () => {
    const mockDb = {
      query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
      connect: vi.fn(),
    };
    const app = await buildApp({ db: mockDb as any, disableRateLimit: true });
    await app.ready();

    const preflight = (origin: string) => app.inject({
      method: 'OPTIONS',
      url: '/api/rooms',
      headers: { 'Origin': origin, 'Access-Control-Request-Method': 'GET' },
    });

    for (const origin of [
      'https://albionroads-git-claude-project-th-6b7bca-maelstromeous-projects.vercel.app',
      'https://albionroads-5a3du32nf-maelstromeous-projects.vercel.app',
    ]) {
      expect((await preflight(origin)).headers['access-control-allow-origin']).toBe(origin);
    }

    for (const origin of [
      'https://albionroads-git-x-someone-else.vercel.app',
      'https://evil-albionroads-git-x-maelstromeous-projects.vercel.app',
      'http://albionroads-git-x-maelstromeous-projects.vercel.app',
    ]) {
      expect((await preflight(origin)).headers['access-control-allow-origin']).toBeUndefined();
    }

    await app.close();
  });
});
