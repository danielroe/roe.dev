import { describe, expect, it } from 'vitest'

import { blueskyThread, platformText } from '../../server/utils/admin/ama-resolve'
import { resolveForPlatform } from '../../server/utils/admin/ama-mentions'
import type { EntityLookup } from '../../server/utils/admin/ama-mentions'
import type { EntityRecord } from '../../shared/cms/records'

const entities: EntityLookup = {
  byRkey: new Map<string, EntityRecord>([
    ['abcdefghijklm', {
      name: 'Nuxt',
      socialHandles: {
        bluesky: 'nuxt.com',
        mastodon: 'nuxt@fosstodon.org',
        linkedin: 'nuxt',
      },
    } as EntityRecord],
  ]),
}

describe('platformText', () => {
  it('leaves one blank line between paragraphs and before the footer', () => {
    expect(platformText([{ text: 'one\n\n\ntwo\n\n' }], 'mastodon', { byRkey: new Map() }))
      .toBe('one\n\ntwo\n\nroe.dev/ama\n\n#ama')
  })

  it('joins posts with a blank line', () => {
    expect(platformText([{ text: 'one' }, { text: 'two' }], 'mastodon', { byRkey: new Map() }))
      .toBe('one\n\ntwo\n\nroe.dev/ama\n\n#ama')
  })
})

describe('blueskyThread', () => {
  it('puts the footer on the last post only', () => {
    const thread = blueskyThread([{ text: 'one' }, { text: 'two\n\n' }], { byRkey: new Map() })
    expect(thread.map(p => p.text)).toEqual(['one', 'two\n\nroe.dev/ama\n\n#ama'])
  })

  it('covers the footer with facets at the normalised byte offsets', () => {
    const [post] = blueskyThread([{ text: 'one\n\n' }], { byRkey: new Map() })
    expect(post!.facets).toMatchInlineSnapshot(`
      [
        {
          "features": [
            {
              "$type": "app.bsky.richtext.facet#tag",
              "tag": "ama",
            },
          ],
          "index": {
            "byteEnd": 22,
            "byteStart": 18,
          },
        },
        {
          "features": [
            {
              "$type": "app.bsky.richtext.facet#link",
              "uri": "https://roe.dev/ama",
            },
          ],
          "index": {
            "byteEnd": 16,
            "byteStart": 5,
          },
        },
      ]
    `)
  })
})

describe('resolveForPlatform', () => {
  it('replaces mentions and links, collapsing blank lines and dropping trailing newlines', () => {
    expect(resolveForPlatform(
      'hello @abcdefghijklm\r\n\r\n\r\nsee [docs](https://nuxt.com)\n\n',
      'mastodon',
      entities,
    )).toBe('hello @nuxt@fosstodon.org\n\nsee docs (https://nuxt.com)')
  })

  it('keeps only the handles the platform can use', () => {
    expect(resolveForPlatform(
      'hello @abcdefghijklm @zzzzzzzzzzzzz',
      'linkedin',
      entities,
    )).toBe('hello https://www.linkedin.com/in/nuxt')
  })
})
