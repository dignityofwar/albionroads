import { createRouter, createMemoryHistory } from 'vue-router';

/** A throwaway in-memory router for mounting components that call `useRouter()`. */
export function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div/>' } }],
  });
}
