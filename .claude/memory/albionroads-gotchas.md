---
name: albionroads-gotchas
description: "albionroads invariants and known drift that will bite changes (server-owned positions, full-array broadcasts, duplicate GameMap defs)"
metadata: 
  node_type: memory
  type: project
  originSessionId: 13f760d6-3b0a-468f-9b88-b5234e3b6a26
  modified: 2026-07-24T19:38:35.548Z
---

Invariants and drift observed 2026-07-17 (verify still true before relying on them):

**Why:** these are the traps a change is most likely to fall into; some are documented only in code comments.

**How to apply:**
- Node positions are **server-authoritative**; most mutations broadcast the *entire* `room_node_positions` array (`node_positions_updated`) re-read from DB. Exceptions sending a single row: `POST /chains` and `rotate_zone`. Don't reintroduce client-side position persistence — the DELETE+reinsert clobbering footgun is documented in comments in `web/client/src/views/RoomView.vue`.
- Positions are updated via delete+reinsert preserving `chain_id`; a new column on `room_node_positions` must be carried through every reinsert path (`update_node_positions`, import, chain relocate).
- Client-side connection validation is UX only; the server re-validates (zone existence in `ZONE_BY_ID`, chain membership, no cross-chain links, handle occupancy, disabled handles). Add rules in both places.
- Rotation (0–3 steps) and `customHandles` can desync; both sides self-heal by inferring rotation from handles — **handles win**. Shared helpers in `web/shared/src/rotation.ts`.
- Broadcast exclusion trap (bit us 2026-07-18, hideout portal save): `update_node_positions` broadcasts EXCLUDE the sender (optimistic-update echo suppression), `rotate_zone` broadcasts INCLUDE the sender (authoritative reapply). A client flow must never split one logical edit across both messages — the rotate echo will carry stale DB state back to the sender while the real update never reaches them. The ZoneHandleEditor save therefore sends ONE `rotate_zone { zoneId, rotation, customHandles }`; regression tests: `web/server/test/hideout_portal_save.test.ts`, `web/client/test/HideoutPortalLiveUpdate.test.ts`.
- JWTs embed `passwordVersion`; password rotation invalidates all tokens. WS close code **4401 = don't reconnect** (client redirects to auth); other closes trigger backoff reconnect.
- `GameMap` is owned by shared; `map-parser/src/types.ts` re-exports it and keeps only `GameMapSchema` (`z.ZodType<GameMap>`). New `GameMap` fields must be added to BOTH the shared interface and the schema — sync/migrate write Zod-parsed output, so schema-missing fields are silently stripped from `maps.json` (drift fixed 2026-07-18).
- Analytics date buckets are Europe/London (`londonDateString()`); tests computing "today" via UTC `toISOString()` fail around midnight during BST — always use `londonDateString()`.
- map-parser has no build step (`tsx` elides types); `pnpm --filter map-parser typecheck` checks them and runs in CI (added 2026-12-16).
- Room lock (added 2026-07-18): enforcement is a **chokepoint**, not per-route — the HTTP `authenticate` preHandler and WS `verifyWriteAccess()` both run `ROOM_GUARD_SQL` (`server/src/utils/roomGuard.ts`, also does the passwordVersion check). New mutating HTTP routes are covered automatically; new WS ops MUST call `ctx.verifyWriteAccess()` (not the older `verifySession()`). Admin rights come only from the JWT `role: 'admin'` claim signed by `POST /auth/admin` (compares admin_password_hash only).
- Server tests: the guard query is dispatched to a separate mock (`setupTestApp().guardRows` / `wrapDbWithGuardDispatch`) so it never consumes `mockResolvedValueOnce` stacks. If you change ROOM_GUARD_SQL's text, the test dispatch match breaks silently — keep them identical (both import the constant).
- Client admin session: `adminAuthenticate()` REPLACES the room token in localStorage; callers must `reconnect()` the WS (session role is fixed at socket-auth time) but only AFTER any `setRoomLock` PATCH — the fresh socket's `sync` re-reads DB lock state and clobbers `locked` if it races the UPDATE (bit us 2026-07-18; ordering lives in LockRoomModal.submit, regression test in `web/client/test/RoomLock.test.ts`).
- Emoji in the zoomed canvas need the bundled vector font (fixed 2026-07-24): the OS Noto Color Emoji is a bitmap (CBDT) font and Chromium intermittently fails to re-raster bitmap emoji glyphs under the Vue Flow pane's `transform: scale()` — buttons zoom, icons (🔔 ✅ ⏳ ⛓ 🔗) stick at a stale size. Regular vector text is unaffected. Fix: `web/client/public/fonts/noto-color-emoji-subset.woff2`, a COLRv1 (vector) subset self-hosted and declared in `style.css` under the family name "Noto Color Emoji" so it shadows the system font via Tailwind's default sans stack (only bites on Linux/Android; Windows/macOS resolve Segoe/Apple emoji first). **When adding a new emoji anywhere in the client, re-subset the font and extend the `unicode-range`** — instructions are in the comment above the `@font-face` in `style.css`; an emoji missing from the subset silently falls back to the buggy bitmap font. Matt insisted on keeping emoji (not SVG icon replacements).
- Client read-only mode: Vue Flow **per-node `draggable` overrides the global `:nodes-draggable` prop** — RoomView sets `draggable: store.canEdit` per node AND binds the globals, with `() => store.canEdit` in the flowNodes watcher deps so lock changes rebuild live. Mutation gating is centralized in the store (`send()` drops mutating WS types; optimistic mutators early-return; REST actions throw 'Room is locked').

Related: [[albionroads-docs]], [[albionroads-dev-workflow]].
- City portal zone exits (added 2026-12-16): the five `<City> Portal` zones are round non-roads nodes whose handles are their open exits (compass ids `n`…`nw`), defined in `web/shared/src/portalExits.ts`, not `maps.json`. Any new code that resolves a handle's position or facing from `getDefaultHandles()` must also include `getCityPortalExitHandles(zoneId)`, or edges on those zones anchor to the wrong point. The server rejects closed exits via `isAllowedHandleForZone` on create and PATCH.
