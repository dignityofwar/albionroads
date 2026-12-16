<script setup lang="ts">
import { ref, watch, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import ZoneCombobox from '../components/ZoneCombobox.vue';
import ServerPicker from '../components/common/ServerPicker.vue';
import type { RoomServer } from 'shared';
import { useRoomStore } from '@/stores/useRoomStore';
import { API_BASE_URL } from '@/utils/api';
import { track } from '@vercel/analytics';
import { uniqueNamesGenerator, adjectives, colors, animals } from 'unique-names-generator';

const router = useRouter();
const route = useRoute();
const store = useRoomStore();

const createPassword = ref('');
const createAdminPassword = ref('');
const createHomeZoneId = ref('');
const createServer = ref<RoomServer | null>(null);
const createTitle = ref('');
const createVanityUrl = ref('');
const vanityUrlStatus = ref<'checking' | 'available' | 'taken' | 'idle'>('idle');
let vanityDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let vanityUrlFromTitle = false;
const createFormKey = ref(0);
const creating = ref(false);
const createError = ref('');
// Set when the API can't be reached (offline, down, or CORS-blocked). A blocked
// or failed fetch throws rather than returning a response, which used to leave
// the form silently doing nothing.
const apiUnreachable = ref(false);
const checkingApi = ref(false);

const API_UNREACHABLE_MESSAGE = "Can't reach the Albion Roads server. Your room was not created. Please try again in a moment.";

async function checkApi() {
  checkingApi.value = true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`${API_BASE_URL}/api/health`, { signal: controller.signal });
    apiUnreachable.value = !res.ok;
  } catch {
    apiUnreachable.value = true;
  } finally {
    clearTimeout(timer);
    checkingApi.value = false;
  }
}

async function readError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json() as { error?: string; message?: string };
    return body.error ?? body.message ?? fallback;
  } catch {
    return fallback;
  }
}

async function checkSlugAvailability(s: string) {
  if (!s) { vanityUrlStatus.value = 'idle'; return; }
  vanityUrlStatus.value = 'checking';
  try {
    const res = await fetch(`${API_BASE_URL}/api/slugs/check/${encodeURIComponent(s)}`);
    if (!res.ok) { vanityUrlStatus.value = 'idle'; return; }
    const { available } = await res.json() as { available: boolean };
    vanityUrlStatus.value = available ? 'available' : 'taken';
  } catch {
    vanityUrlStatus.value = 'idle';
  }
}

function scheduleSlugCheck(s: string) {
  if (vanityDebounceTimer) clearTimeout(vanityDebounceTimer);
  if (!s) { vanityUrlStatus.value = 'idle'; return; }
  vanityUrlStatus.value = 'checking';
  vanityDebounceTimer = setTimeout(() => checkSlugAvailability(s), 250);
}

watch(createTitle, (val) => {
  const generated = val
    ? val.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    : uniqueNamesGenerator({ dictionaries: [adjectives, colors, animals], separator: '-', length: 3 });
  vanityUrlFromTitle = true;
  createVanityUrl.value = generated;
  vanityUrlFromTitle = false;
  scheduleSlugCheck(generated);
});

watch(createVanityUrl, (val) => {
  if (vanityUrlFromTitle) return;
  scheduleSlugCheck(val);
});

onMounted(() => {
  store.disconnect();
  checkApi();
  const prefilledSlug = typeof route.query.slug === 'string' ? route.query.slug : '';
  if (prefilledSlug) {
    createVanityUrl.value = prefilledSlug;
    checkSlugAvailability(prefilledSlug);
  } else {
    const initial = uniqueNamesGenerator({ dictionaries: [adjectives, colors, animals], separator: '-', length: 3 });
    vanityUrlFromTitle = true;
    createVanityUrl.value = initial;
    vanityUrlFromTitle = false;
    checkSlugAvailability(initial);
  }
});

async function createRoom() {
  if (!createPassword.value || !createAdminPassword.value || !createHomeZoneId.value || !createServer.value) return;
  creating.value = true;
  createError.value = '';
  try {
    const res = await fetch(`${API_BASE_URL}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        password: createPassword.value,
        adminPassword: createAdminPassword.value,
        homeZoneId: createHomeZoneId.value,
        title: createTitle.value,
        server: createServer.value,
        vanityUrl: createVanityUrl.value,
      }),
    });
    apiUnreachable.value = false;
    if (!res.ok) {
      createError.value = await readError(res, `Failed to create room (error ${res.status}). Please try again.`);
      return;
    }
    const { id } = await res.json() as { id: string };

    // Authenticate immediately
    const authRes = await fetch(`${API_BASE_URL}/api/rooms/${id}/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: createPassword.value }),
    });
    if (!authRes.ok) {
      createError.value = await readError(authRes, `Your room was created, but signing in to it failed (error ${authRes.status}). Open /rooms/${id} and enter the password.`);
      return;
    }
    const { token } = await authRes.json() as { token: string };

    localStorage.setItem(`token:${id}`, token);
    localStorage.setItem(`shareUrl:${id}`, `${window.location.origin}/rooms/${id}`);

    track('create_room');
    await router.push(`/rooms/${id}`);
  } catch {
    apiUnreachable.value = true;
    createError.value = API_UNREACHABLE_MESSAGE;
  } finally {
    creating.value = false;
  }
}
</script>

<template>
  <div class="min-h-dvh flex items-center justify-center bg-gray-950 text-white p-6">
    <div class="bg-gray-900 border border-gray-700 rounded-xl p-6 w-full max-w-md">
      <div class="flex items-center justify-between mb-4">
        <h2 class="text-xl font-semibold text-white">Create Room</h2>
        <button
          class="text-gray-400 hover:text-white transition-colors"
          aria-label="Back to home"
          @click="router.push('/')"
        >
          <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" /></svg>
        </button>
      </div>
      <div
        v-if="apiUnreachable"
        role="alert"
        data-testid="api-unreachable"
        class="mb-4 flex items-start justify-between gap-3 rounded-lg border border-red-500 bg-red-950/60 px-3 py-2 text-sm text-red-200"
      >
        <span>Can't reach the Albion Roads server right now, so a new room can't be created yet.</span>
        <button
          class="shrink-0 rounded bg-red-800 px-2 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
          :disabled="checkingApi"
          @click="checkApi"
        >
          {{ checkingApi ? 'Checking…' : 'Retry' }}
        </button>
      </div>
      <div class="flex flex-col gap-4">
        <div>
          <label class="block text-sm text-white mb-1">Title (Optional)</label>
          <input
            v-model="createTitle"
            type="text"
            placeholder="e.g. My Guild Room"
            maxlength="50"
            class="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white outline-none"
          />
        </div>
        <div>
          <label class="block text-sm text-white mb-1">Vanity URL (Optional)</label>
          <input
            v-model="createVanityUrl"
            type="text"
            placeholder="e.g. my-guild-room"
            maxlength="100"
            class="w-full bg-gray-800 border border-gray-600 px-3 py-2 text-white outline-none"
            :class="vanityUrlStatus === 'idle' ? 'rounded' : 'rounded-t'"
          />
          <div
            v-if="vanityUrlStatus !== 'idle'"
            class="px-3 py-1.5 text-sm font-medium rounded-b flex items-center gap-2"
            :class="{
              'bg-gray-700 text-gray-300': vanityUrlStatus === 'checking',
              'bg-green-900/60 text-green-300': vanityUrlStatus === 'available',
              'bg-red-900/60 text-red-300': vanityUrlStatus === 'taken',
            }"
          >
            <span v-if="vanityUrlStatus === 'checking'">⏳ Checking…</span>
            <span v-else-if="vanityUrlStatus === 'available'">✅ Link available</span>
            <span v-else-if="vanityUrlStatus === 'taken'">❌ Already taken</span>
          </div>
        </div>
        <div>
          <label class="block text-sm text-white mb-1">Password</label>
          <input
            v-model="createPassword"
            type="password"
            placeholder="Choose a password"
            class="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white outline-none"
          />
        </div>
        <div>
          <label class="block text-sm text-gray-400 mb-1">Admin Password</label>
          <input
            v-model="createAdminPassword"
            type="password"
            placeholder="Choose an admin password"
            class="w-full bg-gray-800 border border-gray-600 rounded px-3 py-2 text-white outline-none"
          />
          <p class="text-xs text-yellow-600 mt-1">Keep this safe, otherwise you cannot change the room's password!</p>
        </div>
        <div>
          <label class="block text-sm text-white mb-1">Server</label>
          <ServerPicker v-model="createServer" />
          <p class="text-xs text-gray-400 mt-1">Which Albion server this room's map data comes from.</p>
        </div>
        <div>
          <label class="block text-sm text-white mb-1">Home Zone</label>

          <ZoneCombobox :key="createFormKey" v-model="createHomeZoneId" placeholder="Search home zone…" />
          <div class="mt-3 mb-2 text-gray-400 text-xs">
            <span class="text-xs bg-blue-900 border border-blue-500 rounded px-2 py-1 mr-1 text-white outline-none">New</span> You are able to choose <strong>any</strong> zone as the home!
          </div>
        </div>
        <p v-if="createError" role="alert" data-testid="create-error" class="text-red-400 text-sm">{{ createError }}</p>
        <button
          :disabled="!createPassword || !createAdminPassword || !createHomeZoneId || !createServer || creating"
          class="px-4 py-2 text-white rounded bg-indigo-600 hover:bg-indigo-500 font-medium disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          @click="createRoom"
        >
          {{ creating ? 'Creating…' : 'Create' }}
        </button>
      </div>
    </div>
  </div>
</template>
