export default defineNuxtPlugin({
  enforce: 'pre',
  env: { islands: false },
  setup () {
    if (import.meta.test || import.meta.dev) {
      return
    }
    useScriptCloudflareWebAnalytics({
      token: 'b0739c798a544ff6b46336e7772ce6af',
      // TODO: bundle again once @nuxt/scripts writes its assets before
      // `nitro:build:public-assets`, which copies the public directory
      scriptOptions: { bundle: false },
    })
  },
})
