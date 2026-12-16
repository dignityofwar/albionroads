import { afterEach, expect } from 'vitest';
import { config } from '@vue/test-utils';

// Warnings are usually a real bug (a missing prop, a dropped attribute) and,
// left alone, they pile up until nobody reads the test output. Fix the cause
// rather than silencing it here.
const vueWarnings: string[] = [];

/** Removes and returns the Vue warnings recorded so far in the current test. */
export function takeVueWarnings(): string[] {
  return vueWarnings.splice(0);
}

/** Records every Vue warning and fails the test that emitted any. */
export function installVueWarningGuard(): void {
  config.global.config.warnHandler = (msg, _instance, trace) => {
    vueWarnings.push(trace ? `${msg}\n${trace}` : msg);
  };
  afterEach(() => {
    expect(takeVueWarnings(), 'Vue emitted warnings during this test').toEqual([]);
  });
}
