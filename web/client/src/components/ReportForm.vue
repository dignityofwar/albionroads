<script setup lang="ts">
import { ref, computed, watch, nextTick, inject } from 'vue';
import ZoneCombobox from './ZoneCombobox.vue';
import TimeInput from './common/TimeInput.vue';
import TagZone from './common/TagZone.vue';
import TagTier from './common/TagTier.vue';
import { useRoomStore } from '@/stores/useRoomStore';
import { addConnection } from '@/utils/roomOperations';
import { connectionStyle } from '@/utils/connectionStyle';
import { ZONE_BY_ID, ZONES, getHandleFacing, isCityPortalPair } from 'shared';
import { Z_INDEX } from '@/constants/Layers';
import TagExtras from "@/components/common/TagExtras.vue";
import ChainIdPill from "@/components/common/ChainIdPill.vue";

const props = defineProps<{}>();

const store = useRoomStore();
const goToNode = inject<(nodeId: string) => void>('goToNode');

const toZoneContainer = ref<HTMLElement | null>(null);
const timeInputContainer = ref<HTMLElement | null>(null);

const isOpen = ref(false);
const isModalReady = ref(false);
const fromZoneId = ref('');
const fromHandleId = ref<string | null>(null);
const toZoneId = ref('');
const toHandleId = ref<string | null>(null);
const targetPosition = ref<{ x: number, y: number } | null>(null);
const isLocked = computed(() => store.connections.length === 0);
const isConnectionMode = ref(false);
const warningMessage = ref('');
const secondsRemaining = ref<number | null>(null);
const connectorColor = computed(() => {
  if (secondsRemaining.value === null) return '#6b7280';
  return connectionStyle(secondsRemaining.value * 1000, false).stroke;
});
const connectorDash = computed<'dashed' | 'dotted' | 'solid'>(() => {
  if (secondsRemaining.value === null) return 'solid';
  const ms = secondsRemaining.value * 1000;
  if (ms < 30 * 60 * 1000) return 'dotted';
  if (ms < 60 * 60 * 1000) return 'dashed';
  return 'solid';
});
const slots = ref<7 | 20>(7);
const isRoadsZone = computed(() => {
  if (!toZoneId.value) return false;
  const zone = ZONE_BY_ID.get(toZoneId.value);
  return zone?.type === 'roads';
});
const isHideoutZone = computed(() => {
  if (!toZoneId.value) return false;
  const zone = ZONE_BY_ID.get(toZoneId.value);
  return !!(zone as any)?.isRoadsHideout;
});
const isRoyalOrOutlands = computed(() => {
  if (!toZoneId.value) return false;
  const zone = ZONE_BY_ID.get(toZoneId.value);
  if (!zone) return false;
  return zone.type.startsWith('royal') || zone.type === 'outlands';
});

function isNonRoadsZoneId(zoneId: string): boolean {
  const zone = ZONE_BY_ID.get(zoneId);
  if (!zone) return false;
  return zone.type !== 'roads' && zone.type !== 'roadsHideout';
}

// Returns zone IDs that cannot connect to the given zone due to type incompatibility:
// Royal Continent (royalBlue/Yellow/Red) cannot connect to Outlands/other, and vice versa,
// except a royal city and its own Outlands portal zone.
const incompatibleZoneIds = computed<string[]>(() => {
  if (!fromZoneId.value) return [];
  const zone = ZONE_BY_ID.get(fromZoneId.value);
  if (!zone) return [];
  const isRoyal = zone.type === 'royalBlue' || zone.type === 'royalYellow' || zone.type === 'royalRed';
  const isOutlandsOrOther = zone.type === 'outlands' || zone.type === 'other';
  if (!isRoyal && !isOutlandsOrOther) return [];
  return ZONES
    .filter((z) => {
      if (isCityPortalPair(zone.id, z.id)) return false;
      if (isRoyal) return z.type === 'outlands' || z.type === 'other';
      // isOutlandsOrOther
      return z.type === 'royalBlue' || z.type === 'royalYellow' || z.type === 'royalRed';
    })
    .map((z) => z.id);
});

const isPermanentConnection = computed(() => {
  if (!fromZoneId.value || !toZoneId.value) return false;
  return isNonRoadsZoneId(fromZoneId.value) && isNonRoadsZoneId(toZoneId.value);
});
watch([fromZoneId, toZoneId], () => {
  secondsRemaining.value = null;
});
watch(toZoneId, (newId) => {
  emit('update:toZoneId', newId);
  if (!newId) return;
  const zone = ZONE_BY_ID.get(newId);
  if (!zone || zone.type.startsWith('royal') || zone.type === 'outlands') {
    slots.value = 7;
  }
});
const reportedBy = ref('');
const submitting = ref(false);

watch(isOpen, (newVal) => {
  if (newVal) {
    document.addEventListener('keydown', handleTabKey, true);
    nextTick(() => {
      isModalReady.value = true;
      if (isConnectionMode.value) {
        focusTimeInput();
      } else {
        focusToCombobox();
      }
    });
  } else {
    document.removeEventListener('keydown', handleTabKey, true);
    isModalReady.value = false;
    isConnectionMode.value = false;
    warningMessage.value = '';
  }
});

function getZoneName(id: string) {
  return ZONE_BY_ID.get(id)?.name ?? id;
}

const emit = defineEmits<{
  success: [message: string];
  error: [message: string];
  close: [];
  'update:toZoneId': [id: string];
}>();

function open() {
  isOpen.value = true;
  if (!fromZoneId.value && store.homeZoneId) {
    fromZoneId.value = store.homeZoneId;
  }
}

function close() {
  isOpen.value = false;
  // Reset "To" and time when closing, but maybe keep "From"?
  // The user might want to reopen it for the same From zone.
  toZoneId.value = '';
  toHandleId.value = null;
  targetPosition.value = null;
  secondsRemaining.value = null;
  emit('close');
}

const connectedToFromZone = computed(() => {
  if (!fromZoneId.value) return [];
  return store.connections
    .filter((c) => !c.isExpired && (c.fromZoneId === fromZoneId.value || c.toZoneId === fromZoneId.value))
    .map((c) => (c.fromZoneId === fromZoneId.value ? c.toZoneId : c.fromZoneId));
});

// Zones that already belong to a different chain than the "From" zone — these
// must not be selectable as a connection target (a chain is a closed graph).
const wrongChainZoneIds = computed<string[]>(() => {
  if (!fromZoneId.value) return [];
  const fromChain = store.chainForZone(fromZoneId.value);
  if (!fromChain) return [];
  const ids: string[] = [];
  for (const n of store.nodePositions) {
    if (n.zoneId === fromZoneId.value) continue;
    const otherChain = store.chainForZone(n.zoneId);
    if (otherChain && otherChain.id !== fromChain.id) ids.push(n.zoneId);
  }
  return ids;
});

function isPortalOccupied(zoneId: string, handleId: string | null) {
  const hId = handleId || 'center';
  if (hId === 'center') return false;
  return store.connections.some(c => 
    !c.isExpired && (
      (c.fromZoneId === zoneId && (c.fromHandleId || 'center') === hId) ||
      (c.toZoneId === zoneId && (c.toHandleId || 'center') === hId)
    )
  );
}

const canSubmit = computed(
  () => fromZoneId.value && toZoneId.value && (isPermanentConnection.value || secondsRemaining.value !== null) && !submitting.value,
);

function getFallbackPosition(sourceZoneId: string, handleId: string | null): { x: number; y: number } | undefined {
  const sourceNode = store.nodePositions.find(n => n.zoneId === sourceZoneId);
  if (!sourceNode) return { x: 300, y: 300 };

  let facing = 'se'; // default
  const hid = handleId ?? 'center';

  if (['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].includes(hid)) {
    facing = hid;
  } else if (hid === 'center') {
    facing = 'se';
  } else {
    // custom handle — look up left/top
    const customHandle = sourceNode.customHandles?.find(h => h.id === hid);
    if (customHandle) {
      facing = getHandleFacing(customHandle.left, customHandle.top);
    }
  }

  const DIST = 300;
  const offsets: Record<string, { dx: number; dy: number }> = {
    n:  { dx: 0,     dy: -DIST },
    s:  { dx: 0,     dy:  DIST },
    e:  { dx: DIST,  dy: 0     },
    w:  { dx: -DIST, dy: 0     },
    ne: { dx: DIST,  dy: -DIST },
    nw: { dx: -DIST, dy: -DIST },
    se: { dx: DIST,  dy:  DIST },
    sw: { dx: -DIST, dy:  DIST },
  };
  const { dx, dy } = offsets[facing] ?? offsets['se'];
  return { x: sourceNode.x + dx, y: sourceNode.y + dy };
}

async function submitAndAddMore() {
  if (!canSubmit.value) return;

  if (!isConnectionMode.value && (isPortalOccupied(fromZoneId.value, fromHandleId.value) || isPortalOccupied(toZoneId.value, toHandleId.value))) {
    emit('error', 'It is not possible to connect already connected portals.');
    return;
  }

  submitting.value = true;

  // If connecting two existing zones, do NOT send a position — the target node already exists
  // and sending a position would overwrite it (moving the node).
  const resolvedPosition = isConnectionMode.value
    ? undefined
    : (targetPosition.value?.x != null && targetPosition.value?.y != null)
      ? targetPosition.value
      : getFallbackPosition(fromZoneId.value, fromHandleId.value);

  console.log('[ReportForm] resolvedPosition for submission:', resolvedPosition);

  try {
    await addConnection(
      store.roomId,
      store.token!,
      fromZoneId.value,
      toZoneId.value,
      isPermanentConnection.value ? null : Number(secondsRemaining.value!),
      isPermanentConnection.value ? null : slots.value,
      fromHandleId.value || 'center',
      toHandleId.value || 'center',
      reportedBy.value || undefined,
      resolvedPosition,
      isPermanentConnection.value,
    );

    emit('success', 'Connection added!');

    // Reset To, keep From (common for mapping multiple exits from one zone)
    fromHandleId.value = null; 
    // Reset "To" for next entry
    toZoneId.value = '';
    toHandleId.value = null;
    targetPosition.value = null;
    secondsRemaining.value = null;

    nextTick(() => {
      focusToCombobox();
    });
  } catch (err: any) {
    emit('error', err.message || 'Failed to submitAndAddMore');
  } finally {
    submitting.value = false;
  }
}

async function submitAndClose() {
  await submitAndAddMore();
  close();
}

function onTimeKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter') submitAndClose();
}

const modalRef = ref<HTMLElement | null>(null);

function handleTabKey(e: KeyboardEvent) {
  if (e.key !== 'Tab' || !modalRef.value) return;

  // Always intercept Tab — never let the browser move focus freely while modal is open.
  e.preventDefault();
  e.stopPropagation();

  const focusable = Array.from(
    modalRef.value.querySelectorAll<HTMLElement>(
      'input:not([disabled]), button:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  );
  if (!focusable.length) return;

  let currentIndex = focusable.indexOf(document.activeElement as HTMLElement);
  // If focus is outside the modal for any reason, start from the beginning.
  if (currentIndex === -1) currentIndex = e.shiftKey ? 0 : focusable.length - 1;

  if (e.shiftKey) {
    const prevIndex = currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1;
    focusable[prevIndex].focus();
  } else {
    const nextIndex = currentIndex >= focusable.length - 1 ? 0 : currentIndex + 1;
    focusable[nextIndex].focus();
  }
}

const timeInputEl = ref<{ focus: () => void } | null>(null);
const toComboboxInputEl = ref<{ focus: () => void; flash: () => void } | null>(null);
const fromZone = computed(() => fromZoneId.value ? ZONE_BY_ID.get(fromZoneId.value) : null);

function focusToCombobox() {
  toComboboxInputEl.value?.focus();
}

function flashToCombobox() {
  toComboboxInputEl.value?.flash();
}

function focusTimeInput() {
  timeInputEl.value?.focus();
}

defineExpose({ 
  secondsRemaining, 
  fromZoneId, 
  toZoneId,
  open,
  close,
  setFromZoneId: (id: string, handleId?: string | null, pos?: { x: number, y: number }) => {
    fromZoneId.value = id;
    fromHandleId.value = handleId ?? null;
    targetPosition.value = pos ?? null;
    console.log('[ReportForm] targetPosition from drag event:', pos ?? null);
    open();
  }, 
  setConnection: (fromId: string, fHandleId: string | null, toId: string, tHandleId: string | null, loopWarning: boolean | string = false) => {
    fromZoneId.value = fromId;
    fromHandleId.value = fHandleId;
    toZoneId.value = toId;
    toHandleId.value = tHandleId;
    targetPosition.value = null;
    isConnectionMode.value = true;
    if (typeof loopWarning === 'string') {
      warningMessage.value = loopWarning;
    } else {
      warningMessage.value = loopWarning ? 'Adding this connection will create a loop — double check this is correct.' : '';
    }
    open();
  },
  focusTimeInput,
  focusToCombobox,
  flashToCombobox,
  setTargetPosition: (pos: { x: number, y: number }) => {
    targetPosition.value = pos;
  },
});
</script>

<template>
  <div v-show="isOpen">
    <div
      class="fixed inset-0 bg-black/60 flex items-center justify-center p-4"
      :class="Z_INDEX.MODAL"
      @click.self="close"
    >
      <div ref="modalRef" class="bg-gray-900 border border-gray-700 rounded-xl p-6 w-full max-w-lg shadow-2xl" @click.stop>
        <div class="flex items-center justify-between mb-3">
          <h2 class="text-xl font-bold text-white">Add Connection</h2>
          <button @click="close" class="text-gray-400 hover:text-white transition-colors p-1">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
          </button>
        </div>

        <div v-if="warningMessage" class="mb-4 rounded-lg bg-yellow-900/50 border border-yellow-600 px-4 py-3 text-yellow-300 text-sm">
          <span v-html="'⚠️ ' + warningMessage"></span>
        </div>

        <form
          class="flex flex-col gap-5"
          data-testid="report-form"
          @submit.prevent="submitAndClose"
        >
          <!-- From / To -->
          <div class="flex gap-2">
            <!-- Vertical connector -->
            <div class="flex flex-col items-center shrink-0 pt-3.5 pb-2.5">
              <div class="w-3 h-3 shrink-0 rotate-45" :style="{ backgroundColor: connectorColor }"></div>
              <div class="w-0 flex-1 border-l-2" :style="{ borderColor: connectorColor, borderStyle: connectorDash }"></div>
              <svg class="relative z-10 -my-1.5" width="14" height="10" viewBox="0 0 10 6" fill="none" xmlns="http://www.w3.org/2000/svg">
                <path d="M1 1L5 5L9 1" :stroke="connectorColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              </svg>
              <div class="w-0 flex-1 border-l-2" :style="{ borderColor: connectorColor, borderStyle: connectorDash }"></div>
              <div class="w-3 h-3 shrink-0 rotate-45" :style="{ backgroundColor: connectorColor }"></div>
            </div>

            <!-- From / To rows -->
            <div class="flex flex-col gap-2 flex-1 min-w-0">
              <!-- From -->
              <div class="flex flex-col">
                <div class="flex items-center gap-2 py-2.5 md:py-2 opacity-100 min-w-0">
                  <span class="flex-1 text-white text-base leading-none">{{ fromZone?.name ?? fromZoneId }}</span>
                  <TagExtras :zone-id="fromZoneId" />
                  <ChainIdPill v-if="fromZoneId && fromZoneId !== store.homeZoneId" :zone-id="fromZoneId" small />
                  <TagZone v-if="fromZone" :type="fromZone.type" :category="fromZone.category" :map-shape="fromZone.mapShape" :zone-name="fromZone.name" :proximity-to="fromZone.proximityTo" />
                  <TagTier v-if="fromZone" :tier="fromZone.tier" :type="fromZone.type" />
                </div>
              </div>

              <!-- To -->
              <div ref="toZoneContainer">
                <div class="flex items-center gap-2">
                  <div class="flex-1">
                  <ZoneCombobox
                    ref="toComboboxInputEl"
                    v-model="toZoneId"
                    variant="underline"
                    placeholder="To zone…"
                    :excluded-ids="[fromZoneId]"
                    :disabled-ids="connectedToFromZone"
                    :wrong-chain-ids="wrongChainZoneIds"
                    :incompatible-ids="incompatibleZoneIds"
                    :smart-already-added="true"
                    already-added-placement="bottom"
                    data-testid="to-combobox"
                    :error="secondsRemaining !== null && !toZoneId"
                    @tab-select="focusTimeInput"
                    @select="focusTimeInput"
                    @update:model-value="(_) => { if (toHandleId && !toHandleId.startsWith('default-')) toHandleId = null; }"
                  />
                  </div>
                </div>
              </div>
            </div>
          </div><!-- end From/To wrapper -->
          
          <!-- Permanent connection notice (non-roads to non-roads) -->
          <div v-if="isPermanentConnection" class="rounded-lg bg-emerald-900/40 border border-emerald-600 px-4 py-3 text-emerald-300 text-sm text-center">
            🔗 This will be a <strong>Permanent Connection</strong> — no timer required.
          </div>

          <!-- Time + Slots (only for non-permanent connections) -->
          <div v-if="!isPermanentConnection" class="grid grid-cols-2 gap-3">
            <div class="flex flex-col gap-1.5" ref="timeInputContainer">
              <label class="text-sm font-medium text-gray-400 text-center">Expires In</label>
              <TimeInput
                ref="timeInputEl"
                v-model="secondsRemaining"
                data-testid="time-input"
                @keydown="onTimeKeydown"
              />
            </div>
            <div class="flex flex-col gap-1.5">
              <label class="text-sm font-medium text-gray-400 text-center">Slots</label>
              <div class="flex gap-2">
                <button
                  type="button"
                  :class="['flex-1 py-2.5 rounded text-sm font-semibold transition-colors border', slots === 7 ? 'portal-7-active' : 'portal-7-inactive']"
                  @click="slots = 7"
                >7</button>
                <button
                  type="button"
                  :class="['flex-1 py-2.5 rounded text-sm font-semibold transition-colors border', slots === 20 ? 'portal-20-active' : 'portal-20-inactive', isRoyalOrOutlands && 'opacity-50 cursor-not-allowed']"
                  :disabled="isRoyalOrOutlands"
                  @click="slots = 20"
                >20</button>
              </div>
            </div>
          </div>

          <!-- Buttons -->
          <div class="flex gap-3">
            <button
              type="button"
              :disabled="!canSubmit"
              class="flex-1 px-4 py-2.5 rounded bg-gray-700 text-white font-semibold hover:bg-gray-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              data-testid="submitAndAddMore-button"
              @click="submitAndAddMore"
            >
              {{ submitting ? 'Adding...' : 'Save and add more' }}
            </button>
            <button
              type="submit"
              :disabled="!canSubmit"
              class="flex-1 px-4 py-2.5 rounded bg-indigo-600 text-white font-semibold hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              Save and Close
            </button>
          </div>
        </form>

        <div class="pt-4 text-[12px] text-gray-500 leading-relaxed">
          <p><strong>Hint:</strong> Press <span class="key">tab</span> to move between fields, <span class="key">enter</span> to submit. This saves you time and reduces risk.</p>
        </div>
      </div>
    </div>
  </div>
</template>
