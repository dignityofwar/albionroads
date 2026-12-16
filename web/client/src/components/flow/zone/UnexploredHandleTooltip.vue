<script setup lang="ts">
import { TooltipProvider, TooltipRoot, TooltipTrigger, TooltipContent, TooltipPortal } from 'reka-ui';
import BluePrompt from '@/components/ui/BluePrompt.vue';

const emit = defineEmits<{ dismiss: []; disable: [] }>();
</script>

<template>
  <BluePrompt
    pointing="left"
    bounce
    :offset-y="-15"
    :offset-x="15"
  >
    <span class="text-xs font-bold">Link Zone portals!</span>
    <template #actions>
      <TooltipProvider :delay-duration="0">
        <TooltipRoot>
          <TooltipTrigger asChild>
            <span class="how-trigger text-xs font-bold underline cursor-help text-blue-200 hover:text-white">(How?)</span>
          </TooltipTrigger>
          <TooltipPortal>
            <TooltipContent
              class="bg-gray-900 border border-gray-600 text-white text-xs px-3 py-2 rounded shadow-xl z-[10000] max-w-[280px]"
              :side-offset="6"
            >
              To link Portals, click and drag from the portal you just connected, and then drag it over to the destination portal.<br><br>You will need to travel through the portal to know where it lands first. You may need to rotate the destination zone to make it match.
            </TooltipContent>
          </TooltipPortal>
        </TooltipRoot>
      </TooltipProvider>
      <button
        class="dismiss-btn text-blue-200 hover:text-white leading-none"
        title="Dismiss"
        @click.stop="emit('dismiss')"
        @mousedown.stop
      >✕</button>
    </template>
    <template #footer>
      <button
        class="dismiss-all-btn text-[11px] leading-none text-blue-200 hover:text-white underline whitespace-nowrap"
        title="Stop showing this hint on every connection"
        @click.stop="emit('disable')"
        @mousedown.stop
      >Don't show this again</button>
    </template>
  </BluePrompt>
</template>
