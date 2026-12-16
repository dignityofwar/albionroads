import { defineConfig } from 'vitest/config';

// Integration tests run the server against a real PostgreSQL database, which the
// unit suite (mocked pg.Pool) cannot: migrations, SQL, constraints, locks and
// transactions. They need DATABASE_URL pointing at a disposable database — the
// suite DROPS AND RECREATES its public schema. See docs/testing.md.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['integration/**/*.int.test.ts'],
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});
