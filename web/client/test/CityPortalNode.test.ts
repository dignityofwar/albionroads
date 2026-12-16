import { mount } from '@vue/test-utils'
import { describe, it, expect, vi } from 'vitest'
import { createTestingPinia } from '@pinia/testing'
import { ref } from 'vue'
import NonRoadsNode from '../src/components/flow/NonRoadsNode.vue'
import { getTrueHandleCenter } from '../src/utils/handleCenter'

const mountNode = (id: string) =>
  mount(NonRoadsNode as any, {
    props: {
      id,
      type: 'non-roads',
      data: { type: 'outlands', tier: 1, zoneName: id },
      selected: false,
      dragging: false,
      resizing: false,
      connectable: true,
      zIndex: 0,
      position: { x: 0, y: 0 },
      dimensions: { width: 250, height: 250 },
      events: {} as any,
    },
    global: {
      plugins: [createTestingPinia({ createSpy: vi.fn })],
      provide: { globalNow: ref(Date.now()) },
      stubs: {
        Handle: { template: '<div class="handle-stub" :id="id"><slot /></div>', props: ['id'] },
        ZoneHeader: true,
      },
    },
  })

const handleIds = (wrapper: ReturnType<typeof mountNode>) =>
  wrapper.findAll('.handle-stub').map(h => h.attributes('id'))

describe('City portal zone node', () => {
  it('renders one handle per open exit plus the centre, leaving the closed exit out', () => {
    const ids = handleIds(mountNode('thetford-portal'))
    expect(ids).toEqual(['center', 'n', 'ne', 'e', 'se', 's', 'sw', 'nw'])
    expect(ids).not.toContain('w')
  })

  it('renders all eight exits for Lymhurst Portal', () => {
    expect(handleIds(mountNode('lymhurst-portal'))).toHaveLength(9)
  })

  it('draws the zone as a circle', () => {
    const wrapper = mountNode('martlock-portal')
    expect(wrapper.findAll('.circle-shape')).toHaveLength(2)
    expect(wrapper.find('.diamond-shape').exists()).toBe(false)
  })

  it('drops the ping button below the north exit on a circle', () => {
    expect(mountNode('lymhurst-portal').find('.top-\\[52px\\]').exists()).toBe(true)
    expect(mountNode('thetford').find('.top-\\[52px\\]').exists()).toBe(false)
  })

  it('keeps the diamond and its four fixed handles for other non-roads zones', () => {
    const wrapper = mountNode('thetford')
    expect(handleIds(wrapper)).toEqual(['center', 'nw', 'ne', 'se', 'sw'])
    expect(wrapper.find('.circle-shape').exists()).toBe(false)
  })

  it('anchors edges to the exit on the circle, not the diamond corner', () => {
    const node = {
      id: 'bridgewatch-portal',
      data: { type: 'outlands' },
      computedPosition: { x: 0, y: 0 },
      dimensions: { width: 200, height: 200 },
    }
    // The NW exit sits on the circle (14.64%), pushed 20px outward along its facing.
    const nw = getTrueHandleCenter(node, 'nw')!
    expect(nw.x).toBeCloseTo(29.28 - 20 * Math.SQRT1_2, 1)
    expect(nw.y).toBeCloseTo(29.28 - 20 * Math.SQRT1_2, 1)
    // The N exit sits on the top tip.
    const n = getTrueHandleCenter(node, 'n')!
    expect(n).toEqual({ x: 100, y: -20 })
  })
})
