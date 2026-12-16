import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {BulkDeleteConnectionsBodySchema, CreateConnectionBodySchema, getDefaultHandles, inferRotationFromHandles, isAllowedHandleForZone, isCityPortalToPortal, UpdateConnectionBodySchema, ZONE_BY_ID} from 'shared';
import type { Connection, RoomMemoryEntry } from 'shared';
import { broadcast } from '../broadcast.js';
import { getInitialFeatures } from '../utils/nodeFeatures.js';
import { trackRoomModified, trackZoneAdded } from './rooms_analytics.js';

const THREE_HOURS_MS = 3 * 60 * 60 * 1000;

interface DbConnection {
  id: string;
  room_id: string;
  from_zone_id: string;
  to_zone_id: string;
  from_handle_id: string | null;
  to_handle_id: string | null;
  expires_at: string;
  reported_at: string;
  reported_by: string | null;
  chain_id: string | null;
  permanent: boolean | null;
}

function dbRowToConnection(row: DbConnection): Connection {
  return {
    id: row.id,
    roomId: row.room_id,
    fromZoneId: row.from_zone_id,
    toZoneId: row.to_zone_id,
    fromHandleId: row.from_handle_id ?? undefined,
    toHandleId: row.to_handle_id ?? undefined,
    expiresAt: row.expires_at,
    reportedAt: row.reported_at,
    reportedBy: row.reported_by ?? undefined,
    chainId: row.chain_id ?? undefined,
    permanent: row.permanent ?? undefined,
  };
}

export async function connectionRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/rooms/:id/connections — list non-expired connections
  app.get<{ Params: { id: string } }>('/api/rooms/:id/connections', {
    preHandler: [app.authenticate],
  }, async (request, reply) => {
    const { id } = request.params;
    const jwtPayload = request.user as { roomId: string };
    if (jwtPayload.roomId !== id) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { rows: rooms } = await app.db.query('SELECT id FROM rooms WHERE id = $1', [id]);
    if (rooms.length === 0) {
      return reply.status(404).send({ error: 'Room not found' });
    }

    const { rows } = await app.db.query<DbConnection>(
      'SELECT * FROM connections WHERE room_id = $1',
      [id]
    );

    const now = new Date();
    const EXPIRE_GRACE_MS = 6 * 60 * 60 * 1000;
    const connections = rows
      .map(dbRowToConnection)
      .filter((c) => {
        const expiresAt = new Date(c.expiresAt).getTime();
        return now.getTime() - expiresAt < EXPIRE_GRACE_MS;
      });

    return reply.send(connections);
  });

  // POST /api/rooms/:id/connections — create a connection
  app.post<{ Params: { id: string } }>('/api/rooms/:id/connections', {
    preHandler: [app.authenticate],
  }, async (request, reply) => {
    const { id } = request.params;
    const jwtPayload = request.user as { roomId: string };

    if (jwtPayload.roomId !== id) {
      return reply.status(403).send({ error: 'Forbidden' });
    }

    const { rows: rooms } = await app.db.query('SELECT id FROM rooms WHERE id = $1', [id]);
    if (rooms.length === 0) {
      return reply.status(404).send({ error: 'Room not found' });
    }

    const parsed = CreateConnectionBodySchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid body' });
    }

    const { fromZoneId, toZoneId, fromHandleId, toHandleId, reportedBy, targetPosition, secondsRemaining, slots } = parsed.data;
    const permanent = parsed.data.permanent === true;

    if (fromZoneId === toZoneId) {
      return reply.status(400).send({ error: 'You cannot have same-zone connections' });
    }

    if (!ZONE_BY_ID.has(fromZoneId)) {
      return reply.status(400).send({ error: 'fromZoneId not found in zone catalogue' });
    }

    if (!ZONE_BY_ID.has(toZoneId)) {
      return reply.status(400).send({ error: 'toZoneId not found in zone catalogue' });
    }

    if (isCityPortalToPortal(fromZoneId, toZoneId)) {
      return reply.status(400).send({ error: 'City portal zones cannot connect to each other' });
    }

    if (!isAllowedHandleForZone(fromZoneId, fromHandleId) || !isAllowedHandleForZone(toZoneId, toHandleId)) {
      return reply.status(400).send({ error: 'That exit is closed on this portal zone' });
    }

    // Resolve chain membership for fromZoneId; it must already be on the map and tagged with a chain.
    const { rows: fromChainRows } = await app.db.query<{ chain_id: string | null }>(
      'SELECT chain_id FROM room_node_positions WHERE room_id = $1 AND zone_id = $2',
      [id, fromZoneId]
    );
    if (fromChainRows.length === 0 || !fromChainRows[0].chain_id) {
      return reply.status(400).send({ error: 'Source zone is not part of any chain in this room' });
    }
    const sourceChainId = fromChainRows[0].chain_id;

    // Reject cross-chain bridges: if toZoneId already exists on the map under a different chain.
    const { rows: toChainRows } = await app.db.query<{ chain_id: string | null }>(
      'SELECT chain_id FROM room_node_positions WHERE room_id = $1 AND zone_id = $2',
      [id, toZoneId]
    );
    if (toChainRows[0] && toChainRows[0].chain_id && toChainRows[0].chain_id !== sourceChainId) {
      return reply.status(400).send({ error: 'Connections may not bridge two different chains' });
    }

    const { rows: dbConnections } = await app.db.query<DbConnection>(
      'SELECT * FROM connections WHERE room_id = $1',
      [id]
    );
    const connections = dbConnections.map(dbRowToConnection);

    // Validate that the source handle is not already occupied by another connection
    const normalizedFromHandle = fromHandleId || 'center';
    const sourceHandleOccupied = connections.find(c =>
      !c.isExpired && (
        (c.fromZoneId === fromZoneId && (c.fromHandleId === normalizedFromHandle || (!c.fromHandleId && normalizedFromHandle === 'center'))) ||
        (c.toZoneId === fromZoneId && (c.toHandleId === normalizedFromHandle || (!c.toHandleId && normalizedFromHandle === 'center')))
      )
    );
    if (sourceHandleOccupied) {
      return reply.status(400).send({ error: 'A connection already exists on this source handle' });
    }

    // Validate that neither handle is disabled
    if (fromHandleId) {
      const { rows: fromPos } = await app.db.query<{ custom_handles: any }>(
        'SELECT custom_handles FROM room_node_positions WHERE room_id = $1 AND zone_id = $2',
        [id, fromZoneId]
      );
      const fromHandles: { id: string; disabled?: boolean }[] = fromPos[0]?.custom_handles ?? [];
      const fromHandle = fromHandles.find(h => h.id === fromHandleId);
      if (fromHandle?.disabled) {
        return reply.status(400).send({ error: 'The source handle is disabled and cannot be used for connections' });
      }
    }

    if (toHandleId) {
      const { rows: toPos } = await app.db.query<{ custom_handles: any }>(
        'SELECT custom_handles FROM room_node_positions WHERE room_id = $1 AND zone_id = $2',
        [id, toZoneId]
      );
      const toHandles: { id: string; disabled?: boolean }[] = toPos[0]?.custom_handles ?? [];
      const toHandle = toHandles.find(h => h.id === toHandleId);
      if (toHandle?.disabled) {
        return reply.status(400).send({ error: 'The destination handle is disabled and cannot be used for connections' });
      }
    }

    const now = new Date();
    const lastUpdateMs = now.getTime();

    // If target position is provided, save it (new node); otherwise just update slots on existing node
    if (targetPosition) {
      const toZone = ZONE_BY_ID.get(toZoneId);
      const isRoads = toZone?.type === 'roads' || toZone?.type === 'roadsHideout';

      // Check if there's an existing memory entry for this zone and apply its features/handles
      let memoryEntry = null;
      if (isRoads) {
        const { rows: memoryCheck } = await app.db.query<{ features: any; custom_handles: any; rotation: number }>(
          'SELECT features, custom_handles, rotation FROM room_node_memory WHERE room_id = $1 AND zone_id = $2',
          [id, toZoneId]
        );
        memoryEntry = memoryCheck[0];
      }
      const baseFeatures = memoryEntry?.features ?? getInitialFeatures(toZoneId);
      const initialFeatures = { ...baseFeatures, slots, lastUpdatedAt: lastUpdateMs };
      let initialHandles = memoryEntry?.custom_handles ?? null;
      let initialRotation = memoryEntry?.rotation ?? 0;
      // If the zone has a shape, validate that the memory handles are consistent with the stored rotation.
      // If inferRotationFromHandles returns a non-null value, the handles are a valid rotated form of the
      // default shape and must be kept as-is (they represent intentional rotation by the user).
      // Only replace with fresh defaults when the handles are truly inconsistent (e.g. corrupted/mismatched).
      if (initialHandles && toZone?.mapShape && toZone.type !== 'roadsHideout') {
        const expectedHandles = getDefaultHandles(toZone.type, toZone.mapShape);
        const inferredRotation = inferRotationFromHandles(initialHandles, expectedHandles);
        if (inferredRotation === null) {
          // Handles are inconsistent with any rotation — replace with fresh defaults at the stored rotation
          initialHandles = expectedHandles.map((expected: { id: string; top: string; left: string }) => {
            const stale = initialHandles.find((h: { id: string; disabled?: boolean }) => h.id === expected.id);
            return stale?.disabled ? { ...expected, disabled: true } : expected;
          });
          initialRotation = 0;
        }
        // else: handles are a valid rotation of the shape — keep them and the stored rotation unchanged
      }
      // For non-roads zones, check whether this is a brand-new position (to count it as a discovered zone)
      let isNewNonRoadsZone = false;
      if (!isRoads) {
        const { rows: existingPos } = await app.db.query<{ zone_id: string }>(
          'SELECT zone_id FROM room_node_positions WHERE room_id = $1 AND zone_id = $2',
          [id, toZoneId]
        );
        isNewNonRoadsZone = existingPos.length === 0;
      }

      await app.db.query(`
        INSERT INTO room_node_positions (room_id, zone_id, x, y, features, custom_handles, explored, rotation, chain_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT (room_id, zone_id) DO UPDATE SET x = EXCLUDED.x, y = EXCLUDED.y, features = EXCLUDED.features, custom_handles = EXCLUDED.custom_handles, rotation = EXCLUDED.rotation, chain_id = COALESCE(room_node_positions.chain_id, EXCLUDED.chain_id)
      `, [id, toZoneId, targetPosition.x, targetPosition.y, JSON.stringify(initialFeatures), JSON.stringify(initialHandles), false, initialRotation, sourceChainId]);

      if (isNewNonRoadsZone) {
        trackZoneAdded(app.db, id, false); // non-roads zone newly discovered
      }

      // Record room memory for the newly added node (with 3-hour dedup guard)
      // Only for roads zones
      const { rows: memRows } = await app.db.query<{ times_added: string[] }>(
        'SELECT times_added FROM room_node_memory WHERE room_id = $1 AND zone_id = $2',
        [id, toZoneId]
      );
      const existing = memRows[0];
      const shouldAppend = isRoads && (!existing ||
        existing.times_added.length === 0 ||
        (now.getTime() - new Date(existing.times_added[existing.times_added.length - 1]).getTime()) > THREE_HOURS_MS);
      // Also update memory (without appending a new timestamp) if handles were corrected
      const handlesWereCorrected = isRoads && existing && memoryEntry?.custom_handles !== initialHandles;

      if (shouldAppend) {
        await app.db.query(`
          INSERT INTO room_node_memory (room_id, zone_id, times_added, features, custom_handles, last_updated)
          VALUES ($1, $2, ARRAY[$3::timestamptz], $4, $5, $3::timestamptz)
          ON CONFLICT (room_id, zone_id) DO UPDATE
            SET times_added = room_node_memory.times_added || ARRAY[$3::timestamptz],
                features = EXCLUDED.features,
                custom_handles = EXCLUDED.custom_handles,
                last_updated = EXCLUDED.last_updated
        `, [id, toZoneId, now.toISOString(), JSON.stringify(initialFeatures), JSON.stringify(initialHandles)]);
        trackZoneAdded(app.db, id, true); // roads zone (only roads zones use memory/shouldAppend)
      } else if (handlesWereCorrected) {
        // Handles were stale and corrected — update memory in-place without adding a new timestamp
        await app.db.query(`
          UPDATE room_node_memory
          SET custom_handles = $1, features = $2, last_updated = $3
          WHERE room_id = $4 AND zone_id = $5
        `, [JSON.stringify(initialHandles), JSON.stringify(initialFeatures), now.toISOString(), id, toZoneId]);
      }

      if (shouldAppend || handlesWereCorrected) {
        const { rows: updatedMem } = await app.db.query<{ zone_id: string; times_added: string[]; features: any; custom_handles: any; rotation: number; last_updated: string }>(
          'SELECT zone_id, times_added, features, custom_handles, rotation, last_updated FROM room_node_memory WHERE room_id = $1 AND zone_id = $2',
          [id, toZoneId]
        );
        if (updatedMem[0]) {
          const entry: RoomMemoryEntry = {
            zoneId: updatedMem[0].zone_id,
            timesAdded: updatedMem[0].times_added,
            features: updatedMem[0].features ?? undefined,
            customHandles: updatedMem[0].custom_handles ?? undefined,
            rotation: updatedMem[0].rotation ?? 0,
            lastUpdated: updatedMem[0].last_updated,
          };
          broadcast(id, { type: 'memory_updated', entry });
        }
      }
    } else {
      // No target position provided (connecting two existing nodes) — update slots and lastUpdatedAt on the target node
      if (!permanent && slots !== undefined) {
        await app.db.query(`
          UPDATE room_node_positions
          SET features = jsonb_set(
            jsonb_set(COALESCE(features, '{}'), '{slots}', $1::jsonb),
            '{lastUpdatedAt}', $2::jsonb
          )
          WHERE room_id = $3 AND zone_id = $4
        `, [JSON.stringify(slots), JSON.stringify(lastUpdateMs), id, toZoneId]);
      } else {
        await app.db.query(`
          UPDATE room_node_positions
          SET features = jsonb_set(COALESCE(features, '{}'), '{lastUpdatedAt}', $1::jsonb)
          WHERE room_id = $2 AND zone_id = $3
        `, [JSON.stringify(lastUpdateMs), id, toZoneId]);
      }
    }

    // Update lastUpdatedAt for the source zone (fromZoneId)
    await app.db.query(`
      UPDATE room_node_positions
      SET features = jsonb_set(COALESCE(features, '{}'), '{lastUpdatedAt}', $1::jsonb)
      WHERE room_id = $2 AND zone_id = $3
    `, [JSON.stringify(lastUpdateMs), id, fromZoneId]);

    const { rows: positions } = await app.db.query<{ zone_id: string; x: number; y: number; features: any; custom_handles: any; rotation: number; chain_id: string | null }>(
      'SELECT zone_id, x, y, features, custom_handles, rotation, chain_id FROM room_node_positions WHERE room_id = $1',
      [id]
    );
    const nodePositions = positions.map(p => ({
      zoneId: p.zone_id,
      x: p.x,
      y: p.y,
      features: p.features,
      customHandles: p.custom_handles,
      rotation: p.rotation,
      chainId: p.chain_id ?? undefined,
    }));

    broadcast(id, { type: 'node_positions_updated', nodePositions });
    trackRoomModified(app.db, id);

    const connId = randomUUID();
    const reportedAt = now.toISOString();
    // Permanent connections use a far-future expiry (100 years from now)
    const expiresAt = permanent
      ? new Date(now.getTime() + 100 * 365.25 * 24 * 60 * 60 * 1000).toISOString()
      : new Date(now.getTime() + (secondsRemaining ?? 3600) * 1000).toISOString();

    await app.db.query(`
      INSERT INTO connections (id, room_id, from_zone_id, to_zone_id, from_handle_id, to_handle_id, expires_at, reported_at, reported_by, chain_id, permanent)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
    `, [connId, id, fromZoneId, toZoneId, fromHandleId ?? null, toHandleId ?? null, expiresAt, reportedAt, reportedBy ?? null, sourceChainId, permanent]);

    const connection: Connection = {
      id: connId,
      roomId: id,
      fromZoneId,
      toZoneId,
      fromHandleId: fromHandleId ?? undefined,
      toHandleId: toHandleId ?? undefined,
      expiresAt,
      reportedAt,
      reportedBy: reportedBy ?? undefined,
      chainId: sourceChainId,
      permanent: permanent || undefined,
    };

    broadcast(id, { type: 'connection_added', connection });
    return reply.status(201).send(connection);
  });


  // DELETE /api/rooms/:id/connections/:connId — delete a connection
  app.delete<{ Params: { id: string; connId: string } }>(
    '/api/rooms/:id/connections/:connId',
    {
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const { id, connId } = request.params;
      const jwtPayload = request.user as { roomId: string };

      if (jwtPayload.roomId !== id) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const { rows } = await app.db.query<{ from_zone_id: string; to_zone_id: string }>(
        'SELECT from_zone_id, to_zone_id FROM connections WHERE id = $1 AND room_id = $2',
        [connId, id]
      );
      const conn = rows[0];

      if (!conn) {
        return reply.status(404).send({ error: 'Connection not found' });
      }

      // Delete the connection first.
      await app.db.query('DELETE FROM connections WHERE id = $1 AND room_id = $2', [connId, id]);

      // Determine which of the connection's endpoint zones are now orphaned —
      // i.e. have no remaining connections and are NOT a chain source / home
      // zone. We compute this in a single set-based query (no per-zone loop)
      // and delete all orphan positions in batch, then broadcast ONE
      // `connection_removed` message containing both the connectionId and the
      // list of removed zoneIds so the client can update in a single step.
      // Map history (room_node_memory) is deliberately left intact — history
      // is only ever deleted when the user explicitly asks for it.
      const { rows: orphanRows } = await app.db.query<{ zone_id: string }>(
        `SELECT z.zone_id
         FROM unnest($2::text[]) AS z(zone_id)
         WHERE NOT EXISTS (
           SELECT 1 FROM connections c
            WHERE c.room_id = $1
              AND (c.from_zone_id = z.zone_id OR c.to_zone_id = z.zone_id)
         )
         AND NOT EXISTS (
           SELECT 1 FROM room_chains rc
            WHERE rc.room_id = $1 AND rc.source_zone_id = z.zone_id
         )
         AND NOT EXISTS (
           SELECT 1 FROM rooms r
            WHERE r.id = $1 AND r.home_zone_id = z.zone_id
         )`,
        [id, [conn.from_zone_id, conn.to_zone_id]]
      );
      const removedZoneIds = orphanRows.map((r) => r.zone_id);

      if (removedZoneIds.length > 0) {
        await app.db.query(
          'DELETE FROM room_node_positions WHERE room_id = $1 AND zone_id = ANY($2::text[])',
          [id, removedZoneIds]
        );
        trackRoomModified(app.db, id);
      }

      broadcast(id, {
        type: 'connection_removed',
        connectionId: connId,
        removedZoneIds: removedZoneIds.length > 0 ? removedZoneIds : undefined,
      });

      return reply.status(204).send();
    },
  );

  // POST /api/rooms/:id/connections/bulk-delete — delete many connections at once
  //
  // Used by the "delete this & connected" / node-delete flows, where the client
  // has already walked the branch and knows every connection that must go.
  // Deleting them one-by-one cost 4 queries + 1 broadcast *per connection*;
  // this endpoint does the whole branch in ONE statement and ONE broadcast.
  app.post<{ Params: { id: string } }>(
    '/api/rooms/:id/connections/bulk-delete',
    {
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const { id } = request.params;
      const jwtPayload = request.user as { roomId: string };

      if (jwtPayload.roomId !== id) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const parsed = BulkDeleteConnectionsBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid body' });
      }

      const connectionIds = Array.from(new Set(parsed.data.connectionIds));

      // One statement does everything:
      //   1. `deleted`  — removes the requested connections (scoped to the room)
      //                   and reports the zones they touched.
      //   2. `orphans`  — of those zones, the ones left with no connections and
      //                   which are neither a chain source nor the home zone.
      //                   NOTE: every CTE sees the pre-DELETE snapshot, so the
      //                   doomed connections are still visible here — they are
      //                   excluded explicitly via `c.id <> ALL($2)`.
      //   3. `removed_positions` — drops those orphan positions. Map history
      //                   (room_node_memory) is deliberately left intact.
      const { rows } = await app.db.query<{ deleted_ids: string[]; removed_zone_ids: string[] }>(
        `WITH deleted AS (
           DELETE FROM connections
            WHERE room_id = $1 AND id = ANY($2::text[])
           RETURNING id, from_zone_id, to_zone_id
         ),
         touched AS (
           SELECT DISTINCT z.zone_id
             FROM deleted d
             CROSS JOIN LATERAL (VALUES (d.from_zone_id), (d.to_zone_id)) AS z(zone_id)
         ),
         orphans AS (
           SELECT t.zone_id
             FROM touched t
            WHERE NOT EXISTS (
              SELECT 1 FROM connections c
               WHERE c.room_id = $1
                 AND c.id <> ALL($2::text[])
                 AND (c.from_zone_id = t.zone_id OR c.to_zone_id = t.zone_id)
            )
              AND NOT EXISTS (
              SELECT 1 FROM room_chains rc
               WHERE rc.room_id = $1 AND rc.source_zone_id = t.zone_id
            )
              AND NOT EXISTS (
              SELECT 1 FROM rooms r
               WHERE r.id = $1 AND r.home_zone_id = t.zone_id
            )
         ),
         removed_positions AS (
           DELETE FROM room_node_positions p
            USING orphans o
            WHERE p.room_id = $1 AND p.zone_id = o.zone_id
           RETURNING p.zone_id
         )
         SELECT
           COALESCE((SELECT array_agg(id) FROM deleted), '{}'::text[]) AS deleted_ids,
           COALESCE((SELECT array_agg(zone_id) FROM removed_positions), '{}'::text[]) AS removed_zone_ids`,
        [id, connectionIds]
      );

      const removedConnectionIds = rows[0]?.deleted_ids ?? [];
      const removedZoneIds = rows[0]?.removed_zone_ids ?? [];

      if (removedConnectionIds.length === 0 && removedZoneIds.length === 0) {
        // Nothing matched (already deleted, or another room's ids) — no
        // broadcast, so clients aren't churned by a no-op.
        return reply.send({ removedConnectionIds, removedZoneIds });
      }

      broadcast(id, {
        type: 'connection_removed',
        connectionIds: removedConnectionIds,
        removedZoneIds: removedZoneIds.length > 0 ? removedZoneIds : undefined,
      });
      trackRoomModified(app.db, id);

      return reply.send({ removedConnectionIds, removedZoneIds });
    },
  );

  // DELETE /api/rooms/:id/nodes/:zoneId — delete an orphaned node position (no connections)
  app.delete<{ Params: { id: string; zoneId: string } }>(
    '/api/rooms/:id/nodes/:zoneId',
    {
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const { id, zoneId } = request.params;
      const jwtPayload = request.user as { roomId: string };

      if (jwtPayload.roomId !== id) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const { rows: rooms } = await app.db.query<{ home_zone_id: string }>(
        'SELECT home_zone_id FROM rooms WHERE id = $1',
        [id]
      );
      const room = rooms[0];
      if (!room) {
        return reply.status(404).send({ error: 'Room not found' });
      }

      if (zoneId === room.home_zone_id) {
        return reply.status(400).send({ error: 'Cannot delete the home zone' });
      }

      const { rows: chainSourceRows } = await app.db.query(
        'SELECT 1 FROM room_chains WHERE room_id = $1 AND source_zone_id = $2',
        [id, zoneId]
      );
      if (chainSourceRows.length > 0) {
        return reply.status(400).send({ error: 'Cannot delete a chain source zone' });
      }

      // Only the node position is removed — the zone's map history
      // (room_node_memory) survives so a future re-add restores it. History
      // is only deleted via the explicit memory endpoints.
      await app.db.query(
        'DELETE FROM room_node_positions WHERE room_id = $1 AND zone_id = $2',
        [id, zoneId]
      );

      // Broadcast a focused removal — piggy-back on `connection_removed`'s
      // `removedZoneIds` channel (no connection involved, so connectionId is
      // empty) so the client removes only this single node and doesn't have
      // to reconcile a full-room snapshot.
      broadcast(id, {
        type: 'connection_removed',
        connectionId: '',
        removedZoneIds: [zoneId],
      });
      trackRoomModified(app.db, id);

      return reply.status(204).send();
    },
  );

  // PATCH /api/rooms/:id/connections/:connId — update a connection
  app.patch<{ Params: { id: string; connId: string } }>(
    '/api/rooms/:id/connections/:connId',
    {
      preHandler: [app.authenticate],
    },
    async (request, reply) => {
      const { id, connId } = request.params;
      const jwtPayload = request.user as { roomId: string };

      if (jwtPayload.roomId !== id) {
        return reply.status(403).send({ error: 'Forbidden' });
      }

      const { rows: roomRows } = await app.db.query<{ id: string }>(
        'SELECT id FROM rooms WHERE id = $1',
        [id]
      );
      if (roomRows.length === 0) {
        return reply.status(404).send({ error: 'Room not found' });
      }
      const actualId = id;

      const parsed = UpdateConnectionBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.status(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid body' });
      }

      const { secondsRemaining, fromHandleId, toHandleId } = parsed.data;

      const { rows } = await app.db.query<{ id: string; from_zone_id: string; to_zone_id: string }>(
        'SELECT id, from_zone_id, to_zone_id FROM connections WHERE id = $1 AND room_id = $2',
        [connId, actualId]
      );
      const conn = rows[0];

      if (!conn) {
        return reply.status(404).send({ error: 'Connection not found' });
      }

      if (
        (fromHandleId !== undefined && !isAllowedHandleForZone(conn.from_zone_id, fromHandleId)) ||
        (toHandleId !== undefined && !isAllowedHandleForZone(conn.to_zone_id, toHandleId))
      ) {
        return reply.status(400).send({ error: 'That exit is closed on this portal zone' });
      }

      const now = new Date();
      const lastUpdateMs = now.getTime();
      
      const updates: string[] = [];
      const values: any[] = [];
      let idx = 1;

      if (secondsRemaining !== undefined) {
        const expiresAt = new Date(now.getTime() + secondsRemaining * 1000).toISOString();
        updates.push(`expires_at = $${idx++}`);
        values.push(expiresAt);
      }
      
      if (fromHandleId !== undefined) {
        updates.push(`from_handle_id = $${idx++}`);
        values.push(fromHandleId);
      }
      
      if (toHandleId !== undefined) {
        updates.push(`to_handle_id = $${idx++}`);
        values.push(toHandleId);
      }

      if (updates.length > 0) {
        values.push(connId, actualId);
        await app.db.query(
          `UPDATE connections SET ${updates.join(', ')} WHERE id = $${idx++} AND room_id = $${idx++}`,
          values
        );

        // Update lastUpdatedAt for both zones involved in the connection
        await app.db.query(`
          UPDATE room_node_positions
          SET features = jsonb_set(COALESCE(features, '{}'), '{lastUpdatedAt}', $1::jsonb)
          WHERE room_id = $2 AND zone_id IN ($3, $4)
        `, [JSON.stringify(lastUpdateMs), actualId, conn.from_zone_id, conn.to_zone_id]);

        const { rows: positions } = await app.db.query<{ zone_id: string; x: number; y: number; features: any; custom_handles: any; rotation: number; chain_id: string | null }>(
          'SELECT zone_id, x, y, features, custom_handles, rotation, chain_id FROM room_node_positions WHERE room_id = $1',
          [actualId]
        );
        const nodePositions = positions.map(p => ({
          zoneId: p.zone_id,
          x: p.x,
          y: p.y,
          features: p.features,
          customHandles: p.custom_handles,
          rotation: p.rotation,
          chainId: p.chain_id ?? undefined,
        }));

        broadcast(actualId, { type: 'node_positions_updated', nodePositions });
        trackRoomModified(app.db, actualId);
      }

      const { rows: updatedConns } = await app.db.query<DbConnection>(
        'SELECT * FROM connections WHERE id = $1 AND room_id = $2',
        [connId, actualId]
      );
      const updatedConn = updatedConns[0];

      const connection = dbRowToConnection(updatedConn);

      broadcast(actualId, { type: 'connection_updated', connection });
      return reply.send(connection);
    },
  );
}
