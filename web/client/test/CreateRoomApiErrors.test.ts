import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { setActivePinia, createPinia } from 'pinia';
import CreateRoomView from '../src/views/CreateRoomView.vue';

const push = vi.fn();
vi.mock('vue-router', () => ({
  useRouter: () => ({ push }),
  useRoute: () => ({ query: {} }),
}));
vi.mock('@vercel/analytics', () => ({ track: vi.fn() }));

const ok = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
// What fetch does when the server is down or the browser blocks the request on CORS.
const networkFailure = () => Promise.reject(new TypeError('Failed to fetch'));

function mountView() {
  return mount(CreateRoomView, { global: { stubs: ['ZoneCombobox', 'ServerPicker'] } });
}

async function fillAndSubmit(wrapper: ReturnType<typeof mountView>) {
  const vm = wrapper.vm as any;
  vm.createPassword = 'pw';
  vm.createAdminPassword = 'admin';
  vm.createHomeZoneId = 'bridgewatch';
  vm.createServer = 'europe';
  await flushPromises();
  await wrapper.find('button.bg-indigo-600').trigger('click');
  await flushPromises();
}

describe('CreateRoomView when the API is unavailable', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setActivePinia(createPinia());
    push.mockReset();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('warns as soon as the form opens if the API cannot be reached', async () => {
    fetchMock.mockImplementation(networkFailure);
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="api-unreachable"]').exists()).toBe(true);
  });

  it('shows no warning when the API is up', async () => {
    fetchMock.mockImplementation((url: string) =>
      url.includes('/api/health') ? ok({ status: 'ok' }) : ok({ available: true }));
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="api-unreachable"]').exists()).toBe(false);
  });

  it('clears the warning when Retry finds the API back up', async () => {
    let up = false;
    fetchMock.mockImplementation(() => (up ? ok({ status: 'ok', available: true }) : networkFailure()));
    const wrapper = mountView();
    await flushPromises();
    expect(wrapper.find('[data-testid="api-unreachable"]').exists()).toBe(true);

    up = true;
    await wrapper.find('[data-testid="api-unreachable"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="api-unreachable"]').exists()).toBe(false);
  });

  it('shows an error on the form, instead of doing nothing, when creating fails to reach the API', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      init?.method === 'POST' ? networkFailure() : ok({ status: 'ok', available: true }));
    const wrapper = mountView();
    await fillAndSubmit(wrapper);

    const error = wrapper.find('[data-testid="create-error"]');
    expect(error.exists()).toBe(true);
    expect(error.text()).toContain("Can't reach the Albion Roads server");
    expect(wrapper.find('button.bg-indigo-600').text()).toBe('Create');
    expect(push).not.toHaveBeenCalled();
  });

  it('shows a readable error when the server answers with a non-JSON error page', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      init?.method === 'POST'
        ? Promise.resolve(new Response('<html>Bad Gateway</html>', { status: 502 }))
        : ok({ status: 'ok', available: true }));
    const wrapper = mountView();
    await fillAndSubmit(wrapper);

    expect(wrapper.find('[data-testid="create-error"]').text()).toContain('error 502');
    expect(push).not.toHaveBeenCalled();
  });

  it('still creates the room and opens it when everything works', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'POST' && url.endsWith('/api/rooms')) return ok({ id: 'room-1' });
      if (init?.method === 'POST' && url.endsWith('/auth')) return ok({ token: 't' });
      return ok({ status: 'ok', available: true });
    });
    const wrapper = mountView();
    await fillAndSubmit(wrapper);

    expect(wrapper.find('[data-testid="create-error"]').exists()).toBe(false);
    expect(push).toHaveBeenCalledWith('/rooms/room-1');
  });
});
