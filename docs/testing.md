# Testing

All four packages use **Vitest**. Run everything from the repo root:

```bash
pnpm test                          # all packages (pnpm --recursive test)
pnpm --filter server test          # one package
pnpm --filter server exec vitest run test/ws.test.ts   # one file
pnpm lint                          # eslint, all packages
```

Lint uses one flat config at the repo root (`eslint.config.mjs`): the recommended JS, typescript-eslint and `eslint-plugin-vue` essential rules, with `no-explicit-any` off. Formatting is left to Prettier. CI runs `pnpm lint` before the suites.

## server (`web/server/test/`)

- **Config:** `web/server/vitest.config.ts` — node env, **`pool: 'forks'` with `singleFork: true`** (tests run serially in one process). This matters: the broadcast registry and marco/polo heartbeat use module-level global state, so parallel workers would interfere. Keep new tests compatible with serial execution and clean up sockets/intervals.
- **No real Postgres.** Every test injects a mocked `pg.Pool` — `{ query: vi.fn().mockResolvedValue({ rows, rowCount }), connect: vi.fn() }` — into `buildApp({ db: mockDb, disableRateLimit: true, jwtSecret })`. Migrations never run in tests. Assertions either inspect `mockDb.query.mock.calls` or stack `mockResolvedValueOnce` return values in query order (brittle if you reorder queries in a handler — update the mocks too).
- **Shared helper:** `test/testApp.ts` → `setupTestApp()` builds the app, awaits `app.ready()`, signs a test JWT (`{ roomId }`, secret `test-secret`). Used by most suites; others build their own inline `mockDb` and often `vi.mock('../src/broadcast.js')`.
- **Room-guard dispatch:** the `authenticate` preHandler and WS write gate issue `ROOM_GUARD_SQL` (`src/utils/roomGuard.ts`) on every authenticated mutating request. `setupTestApp()` (and `wrapDbWithGuardDispatch()` for suites with their own `mockDb`) routes that exact SQL to a separate mock so it never consumes the per-test `mockResolvedValueOnce` stack. Default guard result = room row absent → unlocked/version-check skipped; set `context.guardRows = [{ password_version, locked }]` to simulate lock/rotation state (see `test/room_lock.test.ts`).
- **HTTP tests** use Fastify's `app.inject()` (no live port). **WS tests** (`ws.test.ts`, `create_connection_ws.test.ts`) call `app.listen({ port: 0 })` and connect a real `ws` client, exercising the actual handshake/timeout/broadcast paths against the mocked DB.

## server integration (`web/server/integration/`)

The unit suite mocks `pg.Pool`, so it cannot see migrations, SQL errors, constraints, locks or transactions. A small integration suite runs the real app against a real PostgreSQL 16 database:

```bash
DATABASE_URL=postgres://user:pw@localhost:5432/albionroads_test pnpm --filter server test:integration
```

- **It wipes the database** (drops and recreates `public`) and refuses to run unless the database name contains `test`. Point it at a throwaway database, never the dev one.
- Config: `web/server/vitest.integration.config.ts`; files are `integration/**/*.int.test.ts`; helpers in `integration/helpers.ts` (`openRoomSocket`, `waitFor`).
- Covers: every migration applies to an empty database and re-running is a no-op; create room → auth → report connection → read back; and `rotate_zone` creating the first `room_node_memory` row, the 2026-08-06 deadlock (it times out if that insert goes through the pool inside the transaction).
- CI runs it as the *Integration tests (PostgreSQL)* job in `test.yml`, against a `postgres:16-alpine` service container, pulled through `mirror.gcr.io` (Google's Docker Hub cache) so Docker Hub's anonymous rate limit cannot fail the job.
- Keep it small: add a test here only for behaviour that depends on the real database. Everything else belongs in the fast mocked suite.

## client (`web/client/test/`)

- **Config:** `web/client/vitest.config.ts` — jsdom, globals, `setupFiles: ['./test/setup.ts']`, same `@`/`shared` aliases as Vite, stubs for `__VERCEL_ENV__`/`__APP_VERSION__`/`__APP_COMMIT_SHA__`.
- **Setup** (`test/setup.ts`): `@testing-library/jest-dom`, auto-`cleanup()`, stubs `scrollIntoView` (jsdom gap), in-memory `localStorage` mock, no-op `provide`s for RoomView's `showToast` / `showPingToast` / `goToNode`.
- **Vue warnings fail tests.** `test/vueWarnings.ts` records every Vue warning and fails the test that emitted it, so fix the cause (pass the prop, mount with `createTestRouter()` from `test/testRouter.ts`, etc.). A test that expects a warning drains it with `takeVueWarnings()`.
- **Patterns:** `@vue/test-utils` `mount` and/or `@testing-library/vue`; Pinia via `setActivePinia(createPinia())`; common `vi.mock`s for `@vercel/analytics`, `vue-router`, `../src/utils/api`, and stubbed `global.fetch`.
- **Coverage** (~50 files): store reducers (`test/stores/useRoomStore.test.ts`, sync/reset/ping), plot-route BFS (`PlotRoute.test.ts`), components (`RoomView`, `ReportForm`, `ZoneCombobox`, `RoomAuthView`, …), a large body of connection/handle/geometry tests (`ConnectionEdge`, `ConnectionPath*`, `ZoneNodeHandles`, `rotation`, `DisabledHandles`, …), and pure utils (`connectionStyle`, `treeQuery`, `formatters`).

## browser smoke test (`web/client/e2e/`)

One Playwright test drives the real client against the real server and a real PostgreSQL database: create a room through the UI, join it from a second browser context with the password, report a connection as the first user, and check it appears live for the second.

```bash
DATABASE_URL=postgres://user:pw@localhost:5432/albionroads_e2e_test pnpm --filter client test:e2e
```

- `web/client/playwright.config.ts` starts the API server (`tsx src/index.ts`, which migrates the database on boot) and Vite on :5173, or reuses ones already running locally. Build `shared` first.
- First run locally: `pnpm --filter client exec playwright install chromium`, or set `PLAYWRIGHT_CHROMIUM_PATH` to an existing Chromium.
- Files are `e2e/*.e2e.ts`, so Vitest never picks them up. Failure traces land in `web/client/test-results/`; CI uploads them as an artifact.
- CI runs it as the *Browser smoke test* job in `test.yml`.
- Keep it to a happy path or two. A browser test is slow and brittle compared with a component test, so only add one for something that needs every layer at once.

## shared (`web/shared/test/`)

- Node env. Suites: `zonesAdapter.test.ts` (GameMap→Zone mapping), `zoneCategorization.test.ts` (exhaustive `getZoneCategory` coverage), `connections.test.ts` (cycle/loop detection), `rotation.test.ts` (rotation math + handle canonicalization).

## map-parser (`map-parser/test/`)

- `syncMaps.test.ts` — unit tests over the pure helpers **plus integration tests that shell out via `npx tsx` to the real `syncMaps.ts`**, using `--source` fixtures in a temp dir and `--output` to a temp file (network-free). Covers the classification truth table, exclusions, slugging, `--strict`, duplicate-id abort, and byte-identical deterministic output.
- `ZoneNameParser.test.ts` — shape/content/socket parsing.

## Conventions when adding tests

- Server: prefer `setupTestApp()`; mock query results in the exact order the handler issues them; if you touch broadcast behaviour, assert on the (mocked or real-WS) messages rather than internals.
- Client: drive components through props/user events, not internal state; remember countdowns depend on the injected `globalNow` ref.
- Anything touching zone data should use real ids from the catalogue (`ZONE_BY_ID`) so server-side zone validation passes.
- Analytics tests must compute "today" with `londonDateString()` (from `src/analytics.ts`), never `toISOString().slice(0, 10)` — the analytics buckets are Europe/London, and UTC dates diverge around midnight during BST.
- The README's per-package test counts drift out of date quickly — trust `pnpm test` output, not the README.
- map-parser's types are checked by `pnpm --filter map-parser typecheck` (also run in CI), since `tsx` strips types without checking them.
