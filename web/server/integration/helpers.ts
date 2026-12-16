import pkg from 'pg';
import WebSocket from 'ws';
import type { FastifyInstance } from 'fastify';

const { Client } = pkg;

/**
 * The suite wipes the database it is pointed at, so refuse anything that does
 * not look like a throwaway test database.
 */
export function requireTestDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL must be set to run the integration tests (see docs/testing.md).');
  }
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!/test/i.test(dbName)) {
    throw new Error(`Refusing to run integration tests against "${dbName}": the database name must contain "test".`);
  }
  return url;
}

/** Drops and recreates the public schema so every run starts from nothing. */
export async function resetDatabase(url: string): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE');
    await client.query('CREATE SCHEMA public');
  } finally {
    await client.end();
  }
}

/** Opens an authenticated room socket and collects every message it receives. */
export async function openRoomSocket(app: FastifyInstance, roomId: string, token: string) {
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/rooms/${roomId}`);
  const messages: Array<{ type: string; [key: string]: unknown }> = [];
  socket.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  await new Promise<void>((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  socket.send(JSON.stringify({ type: 'auth', token }));
  await waitFor(() => messages.some((m) => m.type === 'memory_sync'), 'initial sync');

  return {
    socket,
    messages,
    send: (msg: unknown) => socket.send(JSON.stringify(msg)),
    close: () => socket.close(),
  };
}

export async function waitFor(check: () => boolean, what: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs}ms waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}
