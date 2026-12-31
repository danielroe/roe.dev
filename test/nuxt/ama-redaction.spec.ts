import { describe, expect, it, vi } from 'vitest'
import { mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { nextTick } from 'vue'

import AdminAmaAnswer from '../../app/components/admin/AmaAnswer.vue'
import AdminAmaImageGenerator from '../../app/components/admin/AmaImageGenerator.vue'

describe('AdminAmaImageGenerator redactions', () => {
  it('renders masked blurred text in the preview and [redacted] in alt text', async () => {
    const wrapper = await mountSuspended(AdminAmaImageGenerator, {
      props: {
        question: 'I work at Acme Corp and have a Nuxt question?',
        createdAt: '2026-12-30T12:00:00.000Z',
        initialBackgroundStyleId: 'solid-dark',
        redactions: [{ start: 10, end: 19 }],
      },
    })

    const html = wrapper.html()
    expect(html).not.toContain('Acme Corp')
    expect(html).toContain('blur(7px)')
    expect(wrapper.text()).toContain('I work at [redacted] and have a Nuxt question? Text on a solid dark navy background.')
  })

  it('invalidates an existing preview image when redactions change', async () => {
    const wrapper = await mountSuspended(AdminAmaImageGenerator, {
      props: {
        question: 'I work at Acme Corp and have a Nuxt question?',
        createdAt: '2026-12-30T12:00:00.000Z',
        initialPreviewUrl: 'https://example.com/existing.png',
        initialBackgroundStyleId: 'solid-dark',
        redactions: [],
      },
    })

    expect(wrapper.find('img').exists()).toBe(true)

    await wrapper.setProps({ redactions: [{ start: 10, end: 19 }] })
    await nextTick()

    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.emitted('cleared')).toHaveLength(1)
  })
})

describe('AdminAmaAnswer redactions', () => {
  it('blurs selected text, updates image/alt preview, sends redacted question, and unblurs on click', async () => {
    registerEndpoint('/api/admin/entities', () => [])
    let savedBody: Record<string, unknown> | undefined
    registerEndpoint('/api/admin/ama/test-rkey', {
      method: 'PATCH',
      handler: async event => {
        savedBody = await event.req.json() as Record<string, unknown>
        return { ok: true }
      },
    })

    const wrapper = await mountSuspended(AdminAmaAnswer, {
      attachTo: document.body,
      props: {
        rkey: 'test-rkey',
        question: 'I work at Acme Corp in Berlin.',
        createdAt: '2026-12-30T12:00:00.000Z',
        initialBackgroundStyleId: 'solid-dark',
      },
    })

    try {
      const questionP = wrapper.find('section p.whitespace-pre-wrap').element as HTMLParagraphElement
      const textNode = questionP.firstElementChild!.firstChild!
      const range = document.createRange()
      range.setStart(textNode, 10)
      range.setEnd(textNode, 19)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      await nextTick()

      const blurBtn = wrapper.findAll('button').find(b => b.text().trim() === 'Blur selection')!
      expect(blurBtn.attributes('disabled')).toBeUndefined()
      await blurBtn.trigger('click')
      await nextTick()

      const redactedChip = wrapper.find('section p.whitespace-pre-wrap span[role="button"]')
      expect(redactedChip.exists()).toBe(true)
      expect(redactedChip.text()).toBe('Acme Corp')

      const imageGen = wrapper.findComponent(AdminAmaImageGenerator)
      expect(imageGen.html()).not.toContain('Acme Corp')
      expect(imageGen.text()).toContain('I work at [redacted] in Berlin. Text on a solid dark navy background.')

      const saveBtn = wrapper.findAll('button').find(b => b.text().trim() === 'Save draft')!
      await saveBtn.trigger('click')
      await vi.waitFor(() => expect(savedBody).toBeDefined())
      expect(savedBody?.question).toBe('I work at [redacted] in Berlin.')

      await redactedChip.trigger('click')
      await nextTick()
      expect(wrapper.find('section p.whitespace-pre-wrap span[role="button"]').exists()).toBe(false)
      expect(imageGen.text()).toContain('I work at Acme Corp in Berlin. Text on a solid dark navy background.')
    }
    finally {
      wrapper.unmount()
    }
  })

  it('removes a previously saved unredacted image when redactions invalidate it', async () => {
    registerEndpoint('/api/admin/entities', () => [])
    let savedBody: Record<string, unknown> | undefined
    registerEndpoint('/api/admin/ama/existing-img-rkey', {
      method: 'PATCH',
      handler: async event => {
        savedBody = await event.req.json() as Record<string, unknown>
        return { ok: true }
      },
    })

    const wrapper = await mountSuspended(AdminAmaAnswer, {
      attachTo: document.body,
      props: {
        rkey: 'existing-img-rkey',
        question: 'I work at Acme Corp in Berlin.',
        createdAt: '2026-12-30T12:00:00.000Z',
        initialImagePreviewUrl: 'https://example.com/unredacted.png',
        initialBackgroundStyleId: 'solid-dark',
      },
    })

    try {
      expect(wrapper.find('img').exists()).toBe(true)
      const questionP = wrapper.find('section p.whitespace-pre-wrap').element as HTMLParagraphElement
      const textNode = questionP.firstElementChild!.firstChild!
      const range = document.createRange()
      range.setStart(textNode, 10)
      range.setEnd(textNode, 19)
      const sel = window.getSelection()!
      sel.removeAllRanges()
      sel.addRange(range)
      document.dispatchEvent(new Event('selectionchange'))
      await nextTick()

      await wrapper.findAll('button').find(b => b.text().trim() === 'Blur selection')!.trigger('click')
      await nextTick()
      expect(wrapper.find('img').exists()).toBe(false)

      await wrapper.findAll('button').find(b => b.text().trim() === 'Save draft')!.trigger('click')
      await vi.waitFor(() => expect(savedBody).toBeDefined())
      expect(savedBody?.question).toBe('I work at [redacted] in Berlin.')
      expect(savedBody?.image).toBeNull()
    }
    finally {
      wrapper.unmount()
    }
  })
})
