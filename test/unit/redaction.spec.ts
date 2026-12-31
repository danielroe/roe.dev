import { beforeAll, describe, expect, it } from 'vitest'
import { Window } from 'happy-dom'

import {
  REDACTION_PLACEHOLDER,
  addRedactionRange,
  maskForBlur,
  normaliseRedactionRanges,
  redactText,
  removeRedactionRange,
  segmentRedactedText,
} from '../../shared/cms/redaction'
import { getImageAltText } from '../../shared/cms/backgrounds'
import { getSelectionRangeInElement } from '../../app/components/admin/selection-offsets'

describe('normaliseRedactionRanges', () => {
  it('trims edge whitespace from ranges and drops whitespace-only ranges', () => {
    const text = 'I work at Acme Corp in Berlin.'
    expect(normaliseRedactionRanges(text, [
      { start: 9, end: 20 },
      { start: 19, end: 20 },
    ])).toEqual([{ start: 10, end: 19 }])
  })

  it('clamps, sorts, and merges overlapping or adjacent ranges', () => {
    const text = 'hello world again'
    expect(normaliseRedactionRanges(text, [
      { start: 12, end: 99 },
      { start: -5, end: 5 },
      { start: 3, end: 11 },
    ])).toEqual([
      { start: 0, end: 11 },
      { start: 12, end: 17 },
    ])
  })

  it('ignores inverted or non-finite ranges', () => {
    const text = 'hello world'
    expect(normaliseRedactionRanges(text, [
      { start: 5, end: 2 },
      { start: Number.NaN, end: 4 },
      { start: 0, end: Number.POSITIVE_INFINITY },
    ])).toEqual([])
  })
})

describe('addRedactionRange and removeRedactionRange', () => {
  it('adds, merges, and removes ranges cleanly', () => {
    const text = 'Hey Daniel from Acme Corp in Berlin'
    let ranges = addRedactionRange(text, [], { start: 16, end: 25 })
    ranges = addRedactionRange(text, ranges, { start: 29, end: 35 })
    expect(ranges).toEqual([
      { start: 16, end: 25 },
      { start: 29, end: 35 },
    ])

    ranges = removeRedactionRange(ranges, 0)
    expect(ranges).toEqual([{ start: 29, end: 35 }])
  })
})

describe('segmentRedactedText', () => {
  it('splits text into alternating plain and redacted segments', () => {
    const text = 'Hi, I am Sarah from Acme Corp!'
    expect(segmentRedactedText(text, [
      { start: 9, end: 14 },
      { start: 20, end: 29 },
    ])).toEqual([
      { start: 0, end: 9, text: 'Hi, I am ', redacted: false },
      { start: 9, end: 14, text: 'Sarah', redacted: true, rangeIndex: 0 },
      { start: 14, end: 20, text: ' from ', redacted: false },
      { start: 20, end: 29, text: 'Acme Corp', redacted: true, rangeIndex: 1 },
      { start: 29, end: 30, text: '!', redacted: false },
    ])
  })

  it('returns an empty array for empty text', () => {
    expect(segmentRedactedText('', [{ start: 0, end: 5 }])).toEqual([])
  })
})

describe('redactText and getImageAltText', () => {
  it('replaces redacted words and phrases with [redacted]', () => {
    const text = 'I work at Acme Corp (sarah@acme.com) and have a Nuxt question?'
    const redacted = redactText(text, [
      { start: 10, end: 19 },
      { start: 21, end: 35 },
    ])
    expect(redacted).toBe(`I work at ${REDACTION_PLACEHOLDER} (${REDACTION_PLACEHOLDER}) and have a Nuxt question?`)
    expect(getImageAltText(redacted, 'solid-dark'))
      .toBe('I work at [redacted] ([redacted]) and have a Nuxt question? Text on a solid dark navy background.')
  })

  it('preserves surrounding spaces when selection included trailing space', () => {
    const text = 'I work at Acme Corp in Berlin'
    expect(redactText(text, [{ start: 10, end: 20 }]))
      .toBe('I work at [redacted] in Berlin')
  })

  it('adds a period in alt text when a redacted question ends with [redacted]', () => {
    const text = 'Can you review Acme Corp'
    const redacted = redactText(text, [{ start: 15, end: 24 }])
    expect(getImageAltText(redacted, 'solid-dark'))
      .toBe('Can you review [redacted]. Text on a solid dark navy background.')
  })
})

describe('maskForBlur', () => {
  it('replaces non-whitespace characters with deterministic position-only dummy letters', () => {
    const a = maskForBlur('Acme Corp')
    const b = maskForBlur('Jane Doe!')
    expect(a).toHaveLength('Acme Corp'.length)
    expect(a[4]).toBe(' ')
    expect(a).toBe(b)
    expect(a).not.toBe('Acme Corp')
  })

  it('preserves newlines and collapses multi-codepoint emoji to a single dummy char', () => {
    const masked = maskForBlur('hi\n👨‍👩‍👧‍👦 ok')
    expect(masked.split('\n')).toHaveLength(2)
    expect(masked).toMatch(/^[a-z]{2}\n[a-z] [a-z]{2}$/)
  })
})

describe('getSelectionRangeInElement', () => {
  let win: Window
  let doc: Window['document']

  beforeAll(() => {
    win = new Window()
    doc = win.document
  })

  function buildContainer (parts: string[]): HTMLElement {
    const p = doc.createElement('p')
    for (const part of parts) {
      const span = doc.createElement('span')
      span.appendChild(doc.createTextNode(part))
      p.appendChild(span)
    }
    doc.body.replaceChildren(p)
    return p as unknown as HTMLElement
  }

  it('computes offsets across multiple segment spans', () => {
    const p = buildContainer(['I work at ', 'Acme', ' Corp in Berlin'])
    const range = doc.createRange()
    range.setStart(p.childNodes[1]!.firstChild!, 0)
    range.setEnd(p.childNodes[2]!.firstChild!, 5)

    const sel = win.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)

    expect(getSelectionRangeInElement(p, sel as unknown as Selection)).toEqual({
      start: 10,
      end: 19,
    })
  })

  it('returns null for selections starting outside the container', () => {
    const outside = doc.createElement('p')
    outside.appendChild(doc.createTextNode('outside'))
    const p = buildContainer(['inside text'])
    doc.body.replaceChildren(outside, p)

    const range = doc.createRange()
    range.setStart(outside.firstChild!, 0)
    range.setEnd(p.firstChild!.firstChild!, 6)
    const sel = win.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)

    expect(getSelectionRangeInElement(p, sel as unknown as Selection)).toBeNull()
  })

  it('returns null for whitespace-only selections', () => {
    const p = buildContainer(['hello   world'])
    const range = doc.createRange()
    range.setStart(p.firstChild!.firstChild!, 5)
    range.setEnd(p.firstChild!.firstChild!, 8)
    const sel = win.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)

    expect(getSelectionRangeInElement(p, sel as unknown as Selection)).toBeNull()
  })

  it('clamps selections that start inside the container and drag past its end', () => {
    const p = buildContainer(['I work at ', 'Acme Corp'])
    const after = doc.createElement('p')
    after.appendChild(doc.createTextNode('following text'))
    doc.body.replaceChildren(p, after)

    const range = doc.createRange()
    range.setStart(p.childNodes[1]!.firstChild!, 0)
    range.setEnd(after.firstChild!, 5)

    const sel = win.getSelection()!
    sel.removeAllRanges()
    sel.addRange(range)

    expect(getSelectionRangeInElement(p, sel as unknown as Selection)).toEqual({
      start: 10,
      end: 19,
    })
  })
})
