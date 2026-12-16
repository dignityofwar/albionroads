import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { db, initDb } from '../src/db.js';
import { requireTestDatabaseUrl, resetDatabase, openRoomSocket, waitFor } from './helpers.js';

const databaseUrl = requireTestDatabaseUrl();
const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

// Real catalogue ids: the server rejects zones it doesn't know.
const HOME_ZONE = 'cases-ugumlos'; // roads
const ROADS_ZONE = 'casitos-alieam'; // roads
const PASSWORD = 'integration-pw';
const ADMIN_PASSWORD = 'integration-admin-pw';

let app: FastifyInstance;

// node-pg-migrate prints every statement; keep the test output readable.
async function migrateQuietly() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    await initDb();
  } finally {
    log.mockRestore();
  }
}

beforeAll(async () => {
  await resetDatabase(databaseUrl);
  await migrateQuietly();
  app = await buildApp({ db, disableRateLimit: true, jwtSecret: 'integration-secret' });
  await app.listen({ port: 0, host: '127.0.0.1' });
});

afterAll(async () => {
  await app?.close();
  await db.end();
});

async function createRoom(roomId: string): Promise<string> {
  const created = await app.inject({
    method: 'POST',
    url: '/api/rooms',
    payload: { password: PASSWORD, adminPassword: ADMIN_PASSWORD, homeZoneId: HOME_ZONE, vanityUrl: roomId, server: 'eu' },
  });
  expect(created.statusCode, created.body).toBe(201);

  const auth = await app.inject({ method: 'POST', url: `/api/rooms/${roomId}/auth`, payload: { password: PASSWORD } });
  expect(auth.statusCode, auth.body).toBe(200);
  return auth.json().token as string;
}

describe('migrations', () => {
  it('apply every migration file to an empty database', async () => {
    const files = readdirSync(migrationsDir).filter((f) => f.endsWith('.js'));
    const { rows } = await db.query<{ name: string }>('SELECT name FROM pgmigrations ORDER BY run_on, id');
    expect(rows.map((r) => `${r.name}.js`).sort()).toEqual(files.sort());
  });

  it('are a no-op when run again', async () => {
    await migrateQuietly();
    const { rows } = await db.query<{ count: string }>('SELECT count(*) FROM pgmigrations');
    expect(Number(rows[0].count)).toBe(readdirSync(migrationsDir).filter((f) => f.endsWith('.js')).length);
  });
});

describe('room and connection lifecycle', () => {
  it('creates a room, reports a connection and reads it back', async () => {
    const roomId = 'int-lifecycle';
    const token = await createRoom(roomId);
    const headers = { authorization: `Bearer ${token}` };

    const created = await app.inject({
      method: 'POST',
      url: `/api/rooms/${roomId}/connections`,
      headers,
      payload: { fromZoneId: HOME_ZONE, toZoneId: ROADS_ZONE, secondsRemaining: 3600, slots: 7, targetPosition: { x: 220, y: 0 } },
    });
    expect(created.statusCode, created.body).toBe(201);

    const listed = await app.inject({ method: 'GET', url: `/api/rooms/${roomId}/connections`, headers });
    expect(listed.statusCode).toBe(200);
    const connections = listed.json() as Array<{ fromZoneId: string; toZoneId: string }>;
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({ fromZoneId: HOME_ZONE, toZoneId: ROADS_ZONE });

    const { rows: positions } = await db.query('SELECT zone_id FROM room_node_positions WHERE room_id = $1 ORDER BY zone_id', [roomId]);
    expect(positions.map((p) => p.zone_id)).toEqual([HOME_ZONE, ROADS_ZONE].sort());
  });
});

// Regression for the 2026-08-06 outage: rotate_zone wrote room_node_memory
// through the pool while its own transaction held the room row FOR UPDATE.
// The insert's FK check then waited on that transaction forever, which no
// mocked-pool test could see. It only fired on the FIRST memory row for a
// (room, zone) pair, so the test clears that row before rotating.
describe('rotate_zone transaction', () => {
  it('completes when it creates the first memory row for a zone', async () => {
    const roomId = 'int-rotate';
    const token = await createRoom(roomId);
    await db.query('DELETE FROM room_node_memory WHERE room_id = $1 AND zone_id = $2', [roomId, HOME_ZONE]);

    const ws = await openRoomSocket(app, roomId, token);
    try {
      ws.send({ type: 'rotate_zone', zoneId: HOME_ZONE, rotation: 1 });
      await waitFor(() => ws.messages.some((m) => m.type === 'memory_updated'), 'memory_updated after rotate_zone');
    } finally {
      ws.close();
    }

    const { rows: positions } = await db.query('SELECT rotation FROM room_node_positions WHERE room_id = $1 AND zone_id = $2', [roomId, HOME_ZONE]);
    expect(positions[0].rotation).toBe(1);
    const { rows: memory } = await db.query('SELECT zone_id FROM room_node_memory WHERE room_id = $1 AND zone_id = $2', [roomId, HOME_ZONE]);
    expect(memory).toHaveLength(1);
  });
});
