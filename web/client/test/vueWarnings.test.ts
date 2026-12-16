import { describe, it, expect } from 'vitest';
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { takeVueWarnings } from './vueWarnings';

const NeedsLabel = defineComponent({
  props: { label: { type: String, required: true } },
  setup: (props) => () => h('span', props.label),
});

describe('Vue warning guard', () => {
  it('records a warning so the test that caused it fails', () => {
    mount(NeedsLabel);
    const warnings = takeVueWarnings();
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Missing required prop: "label"');
  });

  it('records nothing for a clean mount', () => {
    mount(NeedsLabel, { props: { label: 'ok' } });
    expect(takeVueWarnings()).toEqual([]);
  });
});
