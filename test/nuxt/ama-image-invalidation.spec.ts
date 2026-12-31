import { describe, expect, it, vi } from 'vitest'
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { domToBlob } from 'modern-screenshot'

import AdminAmaImageGenerator from '../../app/components/admin/AmaImageGenerator.vue'

vi.mock('modern-screenshot', () => ({ domToBlob: vi.fn() }))

describe('AdminAmaImageGenerator in-flight capture invalidation', () => {
  it('discards a capture started before a redaction edit, then accepts a fresh capture', async () => {
    let finishCapture!: (blob: Blob) => void
    vi.mocked(domToBlob).mockImplementationOnce(() => new Promise<Blob>(resolve => {
      finishCapture = resolve
    }))
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:current-image')
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const wrapper = await mountSuspended(AdminAmaImageGenerator, {
      props: {
        question: 'I work at Acme Corp.',
        createdAt: '2026-12-30T12:00:00.000Z',
        initialBackgroundStyleId: 'solid-dark',
        redactions: [],
      },
    })

    try {
      const generateButton = () => wrapper.findAll('button').find(b => /Generate|Regenerate/.test(b.text()))!
      await generateButton().trigger('click')
      await vi.waitFor(() => expect(finishCapture).toBeTypeOf('function'))

      await wrapper.setProps({ redactions: [{ start: 10, end: 19 }] })
      finishCapture(new Blob(['obsolete capture'], { type: 'image/png' }))

      await vi.waitFor(() => expect(generateButton().attributes('disabled')).toBeUndefined())
      expect(wrapper.emitted('generated')).toBeUndefined()
      expect(wrapper.find('img').exists()).toBe(false)

      const freshBlob = new Blob(['current capture'], { type: 'image/png' })
      vi.mocked(domToBlob).mockResolvedValueOnce(freshBlob)
      await generateButton().trigger('click')
      await vi.waitFor(() => expect(wrapper.emitted('generated')).toHaveLength(1))
      expect(wrapper.emitted('generated')![0]![0]).toMatchObject({ blob: freshBlob })
      expect(wrapper.find('img').attributes('alt')).toContain('I work at [redacted].')
    }
    finally {
      wrapper.unmount()
      createUrl.mockRestore()
      revokeUrl.mockRestore()
    }
  })
})
