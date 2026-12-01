import { fileURLToPath } from 'node:url'

import { defineVitestProject } from '@nuxt/test-utils/config'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '#shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        root: 'test/unit',
        test: { name: 'unit' },
      },
      defineVitestProject({
        test: {
          name: 'nuxt',
          dir: 'test/nuxt',
          environmentOptions: {
            nuxt: {
              overrides: {
                plausible: false,
                ogImage: { enabled: false },
              },
            },
          },
        },
      }),
    ],
  },
})
