import { describe, expect, it, vi } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import AdminAmaVideoGenerator from '../../app/components/admin/AmaVideoGenerator.vue'
import { createVideo } from '../../app/utils/ama-video/recorder'

vi.mock('../../app/utils/ama-video/recorder', () => ({ createVideo: vi.fn() }))
vi.mock('../../app/utils/ama-video/gsap-animations', () => ({
  createPreviewAnimation: vi.fn(() => ({ destroy: vi.fn() })),
  stopAnimations: vi.fn(),
}))
vi.mock('gsap', () => ({ gsap: { ticker: { tick: vi.fn() } } }))

describe('AdminAmaVideoGenerator redactions', () => {
  it('discards an in-flight recording if the question changes while recording', async () => {
    let finish!: (blob: Blob) => void
    vi.mocked(createVideo).mockImplementationOnce(() => new Promise<Blob>(resolve => {
      finish = resolve
    }))
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:unredacted-recording')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const wrapper = await mountSuspended(AdminAmaVideoGenerator, {
      props: {
        question: 'I work at Acme Corp.',
        answer: 'Here is my answer.',
        backgroundStyleId: 'solid-dark',
      },
    })

    try {
      await wrapper.findAll('button').find(b => b.text().trim() === 'Generate')!.trigger('click')
      await vi.waitFor(() => expect(createVideo).toHaveBeenCalledTimes(1))

      await wrapper.setProps({ question: 'I work at [redacted].' })
      finish(new Blob(['stale recording'], { type: 'video/webm' }))

      await vi.waitFor(() => {
        expect(wrapper.findAll('button')[0]!.text()).not.toContain('Generating')
      })

      expect(wrapper.emitted('generated')).toBeUndefined()
      expect(wrapper.find('video').exists()).toBe(false)
    }
    finally {
      wrapper.unmount()
      createUrl.mockRestore()
      revokeUrl.mockRestore()
    }
  })

  it.each([
    { question: 'I work at [redacted].' },
    { answer: 'An updated answer.' },
    { backgroundStyleId: 'aurora' },
  ])('clears a generated video when %j changes', async changedProps => {
    vi.mocked(createVideo).mockResolvedValueOnce(new Blob(['encoded video'], { type: 'video/webm' }))
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:generated-video')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const wrapper = await mountSuspended(AdminAmaVideoGenerator, {
      props: {
        question: 'I work at Acme Corp.',
        answer: 'An answer.',
        backgroundStyleId: 'solid-dark',
      },
    })

    try {
      await wrapper.findAll('button').find(b => b.text().trim() === 'Generate')!.trigger('click')
      await vi.waitFor(() => expect(wrapper.find('video').exists()).toBe(true))
      expect(wrapper.emitted('generated')).toHaveLength(1)
      expect(wrapper.emitted('cleared')).toBeUndefined()

      await wrapper.setProps(changedProps)
      expect(wrapper.find('video').exists()).toBe(false)
      expect(wrapper.emitted('cleared')).toHaveLength(1)
      expect(wrapper.findAll('button').some(b => b.text().trim() === 'Remove')).toBe(false)
    }
    finally {
      wrapper.unmount()
      createUrl.mockRestore()
      revokeUrl.mockRestore()
    }
  })
})
