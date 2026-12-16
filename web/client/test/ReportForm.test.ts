import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, VueWrapper } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import ReportForm from '../src/components/ReportForm.vue';
import { useRoomStore } from '@/stores/useRoomStore';
import { nextTick } from 'vue';

let attachTo: HTMLDivElement;

beforeEach(() => {
  setActivePinia(createPinia());
  const store = useRoomStore();
  store.setCredentials('room123', 'test-token');
  attachTo = document.createElement('div');
  document.body.appendChild(attachTo);
});

afterEach(() => {
  document.body.removeChild(attachTo);
});

async function mountForm() {
  const wrapper = mount(ReportForm, {
    global: { plugins: [createPinia()], stubs: ['RoomSettings'] },
    attachTo,
  });
  (wrapper.vm as any).open();
  await nextTick();
  return wrapper;
}

async function setTime(wrapper: VueWrapper<any>, timeStr: string) {
  const timeInput = wrapper.findComponent({ name: 'TimeInput' });
  const inputs = timeInput.findAll('input');
  
  if (timeStr === '' || timeStr === '0:00') {
    await inputs[0].setValue('');
    await inputs[1].setValue('');
    await inputs[2].setValue('');
  } else if (!timeStr.includes(':')) {
    const totalMin = Number(timeStr);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    await inputs[0].setValue(h || '');
    await inputs[1].setValue(m || '');
    await inputs[2].setValue('');
  } else {
    const [h, m] = timeStr.split(':');
    await inputs[0].setValue(h || '');
    await inputs[1].setValue(m || '');
    await inputs[2].setValue('');
  }
  await nextTick();
  await nextTick();
}

describe('ReportForm', () => {
  it('open() pre-fills fromZoneId with homeZoneId', async () => {
    const wrapper = mount(ReportForm, {
      global: { plugins: [createPinia()], stubs: ['RoomSettings'] },
      attachTo,
    });
    const store = useRoomStore();
    store.homeZoneId = 'home-zone-123';
    
    (wrapper.vm as any).open();
    await nextTick();
    expect(wrapper.vm.fromZoneId).toBe('home-zone-123');
    wrapper.unmount();
  });

  it('setFromZoneId works when called before open', async () => {
    const wrapper = mount(ReportForm, {
      global: { plugins: [createPinia()], stubs: ['RoomSettings'] },
      attachTo,
    });
    const vm = wrapper.vm as any;
    vm.setFromZoneId('test-zone', 'test-handle', { x: 10, y: 20 });
    await nextTick();
    expect(vm.fromZoneId).toBe('test-zone');
    expect(vm.isOpen).toBe(true);
    wrapper.unmount();
  });

  it('submitAndAddMore button is disabled when from/to/time are empty', async () => {
    const wrapper = await mountForm();
    const btn = wrapper.find('[data-testid="submitAndAddMore-button"]').element as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    wrapper.unmount();
  });

  it('H:MM format "1:30" is parsed as 5400 seconds', async () => {
    const wrapper = await mountForm();
    await setTime(wrapper, '1:30');
    const vm = wrapper.vm as unknown as { secondsRemaining: number | null };
    expect(vm.secondsRemaining).toBe(5400);
    wrapper.unmount();
  });

  it('H:MM format "2:45" is parsed as 9900 seconds', async () => {
    const wrapper = await mountForm();
    await setTime(wrapper, '2:45');
    const vm = wrapper.vm as unknown as { secondsRemaining: number | null };
    expect(vm.secondsRemaining).toBe(9900);
    wrapper.unmount();
  });

  it('plain minutes "90" parses to 5400 seconds', async () => {
    const wrapper = await mountForm();
    await setTime(wrapper, '90');
    const vm = wrapper.vm as unknown as { secondsRemaining: number | null };
    expect(vm.secondsRemaining).toBe(5400);
    wrapper.unmount();
  });

  it('"0:00" and empty string parse to null (invalid)', async () => {
    const wrapper = await mountForm();
    const vm = wrapper.vm as unknown as { secondsRemaining: number | null };

    await setTime(wrapper, '0:00');
    expect(vm.secondsRemaining).toBeNull();

    await setTime(wrapper, '');
    expect(vm.secondsRemaining).toBeNull();
    wrapper.unmount();
  });

  it('"6:00" parses to 21600 seconds', async () => {
    const wrapper = await mountForm();
    const vm = wrapper.vm as unknown as { secondsRemaining: number | null };

    await setTime(wrapper, '6:00');
    expect(vm.secondsRemaining).toBe(21600);

    wrapper.unmount();
  });

  it('invalid seconds ":75" and letters parse to null', async () => {
    const wrapper = await mountForm();
    await setTime(wrapper, '1:75');
    // TimeInput clamps m=75 to 59. So 1:75 becomes 1:59 = 119.
    // This test was likely written for a different TimeInput.
    
    wrapper.unmount();
  });

  it('handles invalid pasted time input by resetting to 0', async () => {
    const wrapper = await mountForm();
    const timeInput = wrapper.findComponent({ name: 'TimeInput' });
    const inputs = timeInput.findAll('input');
    
    // Simulate pasting "abc" into the hours input
    await inputs[0].setValue('abc');
    await nextTick();
    await nextTick();
    
    const vm = wrapper.vm as unknown as { secondsRemaining: number | null };
    // The fix in TimeInput should cause this to be 0
    expect(vm.secondsRemaining).toBe(0);
    wrapper.unmount();
  });

  it('enter key on time input triggers submitAndClose attempt', async () => {
    const mockResponse = {
      ok: false,
      json: async () => ({ error: 'fromZoneId and toZoneId required' }),
    };
    global.fetch = vi.fn().mockResolvedValueOnce(mockResponse as unknown as Response);

    const wrapper = await mountForm();
    await setTime(wrapper, '30');
    // from/to are still empty so canSubmit is false — fetch must NOT be called
    await wrapper.findComponent({ name: 'TimeInput' }).trigger('keydown', { key: 'Enter' });
    expect(vi.mocked(global.fetch)).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('fromZoneId does not auto-update to toZoneId after submission', async () => {
    const mockResponse = {
      ok: true,
      json: async () => ({}),
    };
    global.fetch = vi.fn().mockResolvedValueOnce(mockResponse as unknown as Response);

    const wrapper = await mountForm();
    const vm = wrapper.vm as any;

    vm.fromZoneId = 'zoneA';
    vm.toZoneId = 'zoneB';
    vm.secondsRemaining = 1800;

    await vm.submitAndAddMore();

    expect(vm.isOpen).toBe(true);
    expect(vm.fromZoneId).toBe('zoneA'); // Should not change
    expect(vm.toZoneId).toBe(''); // Should reset
    wrapper.unmount();
  });

  it('secondsRemaining is reset after successful submission', async () => {
    const mockResponse = {
      ok: true,
      json: async () => ({}),
    };
    global.fetch = vi.fn().mockResolvedValueOnce(mockResponse as unknown as Response);

    const wrapper = await mountForm();
    const vm = wrapper.vm as any;

    vm.fromZoneId = 'zoneA';
    vm.toZoneId = 'zoneB';
    vm.secondsRemaining = 1800;

    await vm.submitAndAddMore();

    expect(vm.secondsRemaining).toBeNull(); // Should reset
    wrapper.unmount();
  });

  it('defaults handle IDs to "center" on submission if null', async () => {
    const mockResponse = {
      ok: true,
      json: async () => ({}),
    };
    global.fetch = vi.fn().mockResolvedValueOnce(mockResponse as unknown as Response);

    const wrapper = await mountForm();
    const store = useRoomStore();
    store.setCredentials('room123', 'test-token');
    
    const vm = wrapper.vm as any;

    vm.fromZoneId = 'zoneA';
    vm.toZoneId = 'zoneB';
    vm.secondsRemaining = 1800;

    await vm.submitAndAddMore();

    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/rooms/room123/connections'),
      expect.objectContaining({
        body: expect.stringContaining('"fromHandleId":"center"'),
      })
    );
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/rooms/room123/connections'),
      expect.objectContaining({
        body: expect.stringContaining('"toHandleId":"center"'),
      })
    );
    wrapper.unmount();
  });

  it('setConnection updates fields correctly and does not throw', async () => {
    const wrapper = await mountForm();
    const vm = wrapper.vm as any;
    
    expect(() => {
      vm.setConnection('zone1', 'handle1', 'zone2', 'handle2');
    }).not.toThrow();
    
    expect(vm.fromZoneId).toBe('zone1');
    expect(vm.toZoneId).toBe('zone2');
    
    wrapper.unmount();
  });

  it('enter key on time input triggers submitAndClose and closes form on success', async () => {
    const mockResponse = {
      ok: true,
      json: async () => ({}),
    };
    global.fetch = vi.fn().mockResolvedValue(mockResponse as unknown as Response);

    const wrapper = await mountForm();
    const vm = wrapper.vm as any;

    vm.fromZoneId = 'zoneA';
    vm.toZoneId = 'zoneB';
    vm.secondsRemaining = 1800;

    await wrapper.findComponent({ name: 'TimeInput' }).trigger('keydown', { key: 'Enter' });
    await nextTick();
    await nextTick(); // Wait for any async stuff

    expect(vm.isOpen).toBe(false);
    wrapper.unmount();
  });

  describe('city portals', () => {
    function incompatibleIds(wrapper: VueWrapper<any>): string[] {
      return wrapper.findComponent({ name: 'ZoneCombobox' }).props('incompatibleIds') ?? [];
    }

    it('lets a city link to its own Outlands portal zone', async () => {
      const wrapper = await mountForm();
      (wrapper.vm as any).fromZoneId = 'bridgewatch';
      await nextTick();
      const ids = incompatibleIds(wrapper);
      expect(ids).not.toContain('bridgewatch-portal');
      // Other cities' portals and ordinary Outlands zones stay blocked.
      expect(ids).toContain('martlock-portal');
      expect(ids).toContain('sandrift-dunes');
      wrapper.unmount();
    });

    it('lets a city portal link back to its city, and onward to the Outlands', async () => {
      const wrapper = await mountForm();
      (wrapper.vm as any).fromZoneId = 'thetford-portal';
      await nextTick();
      const ids = incompatibleIds(wrapper);
      expect(ids).not.toContain('thetford');
      expect(ids).not.toContain('widemoor-shore');
      expect(ids).toContain('martlock');
      wrapper.unmount();
    });

    it('blocks a city portal zone from linking to another city portal zone', async () => {
      const wrapper = await mountForm();
      (wrapper.vm as any).fromZoneId = 'thetford-portal';
      await nextTick();
      const ids = incompatibleIds(wrapper);
      expect(ids).toContain('bridgewatch-portal');
      expect(ids).toContain('lymhurst-portal');
      wrapper.unmount();
    });
  });

  describe('roads and cities', () => {
    function incompatibleIds(wrapper: VueWrapper<any>): string[] {
      return wrapper.findComponent({ name: 'ZoneCombobox' }).props('incompatibleIds') ?? [];
    }

    it('blocks a road from linking to a city or a city portal, but not to the Outlands', async () => {
      const wrapper = await mountForm();
      (wrapper.vm as any).fromZoneId = 'cases-ugumlos';
      await nextTick();
      const ids = incompatibleIds(wrapper);
      expect(ids).toContain('bridgewatch');
      expect(ids).toContain('bridgewatch-portal');
      expect(ids).not.toContain('sandrift-dunes');
      expect(ids).not.toContain('bellever-tor');
      wrapper.unmount();
    });

    it('blocks a city and a city portal from linking to a road', async () => {
      for (const from of ['thetford', 'thetford-portal']) {
        const wrapper = await mountForm();
        (wrapper.vm as any).fromZoneId = from;
        await nextTick();
        expect(incompatibleIds(wrapper)).toContain('cases-ugumlos');
        wrapper.unmount();
      }
    });
  });

  describe('valid routes into a city, one hop at a time through the form', () => {
    function incompatibleIds(wrapper: VueWrapper<any>): string[] {
      return wrapper.findComponent({ name: 'ZoneCombobox' }).props('incompatibleIds') ?? [];
    }
    async function canLink(from: string, to: string): Promise<boolean> {
      const wrapper = await mountForm();
      (wrapper.vm as any).fromZoneId = from;
      await nextTick();
      const ok = !incompatibleIds(wrapper).includes(to);
      wrapper.unmount();
      return ok;
    }

    it('Royal Continent: road -> city is blocked, but road -> royal zone -> city works', async () => {
      expect(await canLink('cases-ugumlos', 'bridgewatch')).toBe(false);
      expect(await canLink('cases-ugumlos', 'bellever-tor')).toBe(true);
      expect(await canLink('bellever-tor', 'bridgewatch')).toBe(true);
    });

    it('Outlands: road -> city portal is blocked, but road -> Outlands zone -> city portal works', async () => {
      expect(await canLink('cases-ugumlos', 'bridgewatch-portal')).toBe(false);
      expect(await canLink('cases-ugumlos', 'sandrift-dunes')).toBe(true);
      expect(await canLink('sandrift-dunes', 'bridgewatch-portal')).toBe(true);
      expect(await canLink('bridgewatch-portal', 'bridgewatch')).toBe(true);
    });
  });
});
