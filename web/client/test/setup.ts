import '@testing-library/jest-dom';
import { cleanup } from '@testing-library/vue';
import { afterEach } from 'vitest';
import { config } from '@vue/test-utils';
import { installVueWarningGuard } from './vueWarnings';

// Auto-cleanup after each test (mirrors @testing-library/react behaviour)
afterEach(() => {
  cleanup();
});

// reka-ui / Vue Flow call scrollIntoView on highlighted list items — jsdom
// doesn't implement it so we stub it out to avoid TypeError noise in tests.
if (typeof window !== 'undefined') {
  window.HTMLElement.prototype.scrollIntoView = function () {};
}

const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    removeItem: (key: string) => { delete store[key]; },
    clear: () => { store = {}; },
  };
})();

Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
});

// RoomView provides these to its descendants. Components mounted on their own
// get no-op stand-ins so they don't warn; a test can still pass its own via
// `global.provide`, which takes precedence.
config.global.provide = {
  showToast: () => {},
  showPingToast: () => {},
  goToNode: () => {},
};

// Any Vue warning fails the test that caused it (see ./vueWarnings.ts).
installVueWarningGuard();
