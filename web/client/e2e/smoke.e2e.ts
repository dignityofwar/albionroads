import { test, expect } from '@playwright/test';

// Real catalogue zones: the server rejects ids it doesn't know.
const HOME_ZONE = { id: 'cases-ugumlos', name: 'Cases-Ugumlos' };
const NEW_ZONE = { id: 'casitos-alieam', name: 'Casitos-Alieam' };
const PASSWORD = 'e2e-room-pw';

test('create a room, join it from a second browser and see a connection arrive live', async ({ browser }) => {
  // Unique per run so a reused database never collides.
  const roomId = `e2e-${Date.now().toString(36)}`;

  // ── Creator: make the room through the UI ─────────────────────────────────
  const creator = await (await browser.newContext()).newPage();
  await creator.goto('/create');
  await creator.getByPlaceholder('e.g. my-guild-room').fill(roomId);
  await creator.getByPlaceholder('Choose a password').fill(PASSWORD);
  await creator.getByPlaceholder('Choose an admin password').fill('e2e-admin-pw');
  await creator.getByRole('radiogroup', { name: 'Albion server' }).getByRole('radio').first().click();
  await creator.getByPlaceholder('Search home zone…').fill(HOME_ZONE.name);
  await creator.getByRole('option', { name: HOME_ZONE.name }).first().click();
  await creator.getByRole('button', { name: 'Create' }).click();

  await expect(creator).toHaveURL(new RegExp(`/rooms/${roomId}$`));
  await expect(creator.getByText('● Connected')).toBeVisible();
  await expect(creator.getByText(HOME_ZONE.name, { exact: true })).toBeVisible();

  // ── Guildmate: a separate browser joins with the room password ────────────
  const guildmate = await (await browser.newContext()).newPage();
  await guildmate.goto(`/rooms/${roomId}`);
  await expect(guildmate).toHaveURL(new RegExp(`/rooms/${roomId}/auth$`));
  await guildmate.getByPlaceholder('Password').fill(PASSWORD);
  await guildmate.getByRole('button', { name: 'Enter' }).click();
  await expect(guildmate).toHaveURL(new RegExp(`/rooms/${roomId}$`));
  await expect(guildmate.getByText('● Connected')).toBeVisible();
  await expect(guildmate.getByText(NEW_ZONE.name, { exact: true })).toHaveCount(0);

  // ── Creator reports a connection; the guildmate's map updates over WS ─────
  const token = await creator.evaluate((id) => localStorage.getItem(`token:${id}`), roomId);
  expect(token).toBeTruthy();
  const response = await creator.request.post(`/api/rooms/${roomId}/connections`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      fromZoneId: HOME_ZONE.id,
      toZoneId: NEW_ZONE.id,
      secondsRemaining: 3600,
      slots: 7,
      targetPosition: { x: 440, y: 0 },
    },
  });
  expect(response.status()).toBe(201);

  await expect(guildmate.getByText(NEW_ZONE.name, { exact: true })).toBeVisible();
});
