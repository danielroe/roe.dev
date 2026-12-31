<script setup lang="ts">
import type { AmaPlatforms, AmaPost, AmaPublishedLinks, EntityRecord, StrongRef } from '#shared/cms/records'
import { addRedactionRange, redactText, removeRedactionRange, segmentRedactedText } from '#shared/cms/redaction'
import type { RedactionRange } from '#shared/cms/redaction'
import { getSelectionRangeInElement } from './selection-offsets'

interface EntityEntry {
  rkey: string
  uri: string
  cid: string
  value: EntityRecord
}

type AmaPlatform = 'bluesky' | 'mastodon' | 'linkedin' | 'youtubeShorts'
const ALL_PLATFORMS: AmaPlatform[] = ['bluesky', 'mastodon', 'linkedin', 'youtubeShorts']

interface PlatformState {
  status: 'idle' | 'publishing' | 'success' | 'failed'
  url?: string
  error?: string
}

const props = defineProps<{
  rkey: string
  question: string
  createdAt: string
  initialPosts?: AmaPost[]
  initialPlatforms?: AmaPlatforms
  initialPublishedLinks?: AmaPublishedLinks
  /** Public URL of any already-published image, for the generator's initial preview. */
  initialImagePreviewUrl?: string | null
  initialImageDimensions?: { width: number, height: number }
  initialBackgroundStyleId?: string
}>()

const FOOTER_PREVIEW_LENGTH = '\n\nroe.dev/ama\n\n#ama'.length
const BLUESKY_LIMIT = 300

const trimmedQuestion = computed(() => props.question.trim())
const redactions = ref<RedactionRange[]>([])
const questionSegments = computed(() => segmentRedactedText(trimmedQuestion.value, redactions.value))
const redactedQuestion = computed(() => redactText(trimmedQuestion.value, redactions.value))

const questionRef = ref<HTMLParagraphElement | null>(null)
const pendingSelection = ref<RedactionRange | null>(null)

watch(() => props.question, () => {
  redactions.value = []
  pendingSelection.value = null
})

function syncSelection () {
  if (!questionRef.value) {
    pendingSelection.value = null
    return
  }
  pendingSelection.value = getSelectionRangeInElement(questionRef.value, window.getSelection())
}

onMounted(() => {
  document.addEventListener('selectionchange', syncSelection)
  onBeforeUnmount(() => document.removeEventListener('selectionchange', syncSelection))
})

function blurSelection () {
  const range = pendingSelection.value
    ?? (questionRef.value ? getSelectionRangeInElement(questionRef.value, window.getSelection()) : null)
  if (!range) return
  redactions.value = addRedactionRange(trimmedQuestion.value, redactions.value, range)
  pendingSelection.value = null
  window.getSelection()?.removeAllRanges()
}

function unblurRange (index: number) {
  redactions.value = removeRedactionRange(redactions.value, index)
}

function onRedactedClick (index: number) {
  const sel = window.getSelection()
  if (sel && !sel.isCollapsed) return
  unblurRange(index)
}

function clearRedactions () {
  redactions.value = []
  pendingSelection.value = null
}

const { data: entities } = useAdminFetch<EntityEntry[]>('/api/admin/entities', { default: () => [] })

interface DraftPost {
  text: string
  mentions: StrongRef[]
}

const posts = ref<DraftPost[]>(
  (props.initialPosts ?? [{ text: '' }]).map(p => ({
    text: p.text,
    mentions: (p.mentions ?? []) as StrongRef[],
  })),
)
if (!posts.value.length) posts.value = [{ text: '', mentions: [] }]

const platforms = reactive({
  bluesky: props.initialPlatforms?.bluesky ?? true,
  mastodon: props.initialPlatforms?.mastodon ?? true,
  linkedin: props.initialPlatforms?.linkedin ?? true,
  youtubeShorts: props.initialPlatforms?.youtubeShorts ?? false,
})

// Seed per-platform state from the existing record so a returning editor
// sees "already published" rather than being prompted to re-post.
const platformState = reactive<Record<AmaPlatform, PlatformState>>(
  Object.fromEntries(ALL_PLATFORMS.map(p => {
    const url = props.initialPublishedLinks?.[p]
    return [p, url ? { status: 'success', url } : { status: 'idle' }]
  })) as Record<AmaPlatform, PlatformState>,
)

// Generated media, held in memory until publish. Images upload to the PDS
// at publish time (unreferenced PDS blobs are GC'd); video goes straight
// to YouTube and isn't persisted on the PDS.
interface PendingImage {
  blob: Blob
  width: number
  height: number
  backgroundStyleId: string
}
interface PendingVideo {
  blob: Blob
  width: number
  height: number
  durationSeconds: number
}
const pendingImage = ref<PendingImage | null>(null)
const pendingVideo = ref<PendingVideo | null>(null)
const imageRemoved = ref(false)

function onImageGenerated (image: PendingImage) {
  pendingImage.value = image
  imageRemoved.value = false
}

function onImageRemoved () {
  pendingImage.value = null
  imageRemoved.value = true
}

const imageGenerator = ref<{ generate: () => Promise<void> } | null>(null)
let generatingImage: Promise<void> | null = null

// Every published post carries the generated card, so capture one when there
// isn't already a pending image. Parallel publishes share a single capture.
async function ensureImage (): Promise<void> {
  if (pendingImage.value) return
  generatingImage ??= generateImage()
  await generatingImage
}

async function generateImage (): Promise<void> {
  try {
    await imageGenerator.value?.generate()
    if (!pendingImage.value) throw new Error('Could not generate the image for this post.')
  }
  finally {
    generatingImage = null
  }
}

// Plain-text answer for the video generator + YouTube description, with
// entity mention placeholders swapped for bare names.
const plainAnswerForVideo = computed(() => posts.value
  .map(p => p.text
    .replace(/@([a-z0-9]{13})\b/g, (_match, rkey) => {
      const ent = (entities.value ?? []).find(e => e.rkey === rkey)
      return ent ? `@${ent.value.name}` : ''
    })
    .replace(/  +/g, ' '))
  .filter(Boolean)
  .join('\n')
  .trim(),
)

const error = ref<string | null>(null)
const submitting = computed(() => ALL_PLATFORMS.some(p => platformState[p].status === 'publishing'))

const saving = ref(false)
const savedAt = ref<string | null>(null)
const saveError = ref<string | null>(null)

function addPost () {
  posts.value.push({ text: '', mentions: [] })
}

function removePost (i: number) {
  if (posts.value.length === 1) return
  posts.value.splice(i, 1)
}

// Recompute the strong-ref `mentions` array from the `@<rkey>`
// placeholders in `text`. Skipped entries silently drop mentions of
// entities that have since been deleted.
function syncMentions (post: DraftPost) {
  const ids = new Set<string>()
  for (const match of post.text.matchAll(/@([a-z0-9]{13})\b/g)) {
    ids.add(match[1]!)
  }
  post.mentions = Array.from(ids).flatMap(rkey => {
    const ent = (entities.value ?? []).find(e => e.rkey === rkey)
    return ent ? [{ uri: ent.uri, cid: ent.cid }] : []
  })
}

type PostEditorRef = {
  insertMention: (entity: EntityEntry) => void
  insertLink: (label: string, url: string) => void
}
const editorRefs = ref<Array<PostEditorRef | null>>([])
function setEditorRef (i: number, el: unknown) {
  editorRefs.value[i] = el as PostEditorRef | null
}

function promptInsertLink (i: number) {
  const editor = editorRefs.value[i]
  if (!editor) return
  const label = window.prompt('Link text:')?.trim()
  if (!label) return
  const url = window.prompt('URL:')?.trim()
  if (!url) return
  editor.insertLink(label, url)
}

function onPickMention (i: number, target: HTMLSelectElement) {
  const ent = (entities.value ?? []).find(e => e.rkey === target.value)
  if (ent) editorRefs.value[i]?.insertMention(ent)
  target.value = ''
}

// Live Bluesky-equivalent character count, swapping each `@<rkey>`
// placeholder for a `@<handle>` estimate.
function blueskyLength (post: DraftPost, includeFooter: boolean): number {
  let len = post.text.length
  for (const match of post.text.matchAll(/@([a-z0-9]{13})\b/g)) {
    const ent = (entities.value ?? []).find(e => e.rkey === match[1])
    const handle = ent?.value.socialHandles?.bluesky ?? ''
    len = len - match[0].length + (handle ? handle.length + 1 : 0)
  }
  if (includeFooter) len += FOOTER_PREVIEW_LENGTH
  return len
}

// Upload the pending image to the PDS lazily, caching both the BlobRef
// and the in-flight promise so parallel publishes share a single upload.
const uploadedImage = ref<unknown>(null)
let uploadingPromise: Promise<unknown> | null = null
async function ensureImageUploaded (): Promise<unknown> {
  if (uploadedImage.value) return uploadedImage.value
  if (!pendingImage.value) return undefined
  if (uploadingPromise) return uploadingPromise

  const blob = pendingImage.value.blob
  uploadingPromise = (async () => {
    const buf = new Uint8Array(await blob.arrayBuffer())
    const result = await $adminFetch<{ blob: unknown }>('/api/admin/blobs', {
      method: 'POST',
      body: buf,
      headers: { 'content-type': blob.type || 'image/png' },
    })
    uploadedImage.value = result.blob
    return result.blob
  })()
  try {
    return await uploadingPromise
  }
  finally {
    uploadingPromise = null
  }
}

// Reset the cached upload when the user regenerates the image, so the
// next publish doesn't reuse a stale BlobRef.
watch(pendingImage, () => {
  uploadedImage.value = null
  uploadingPromise = null
})

function requirePosts (): boolean {
  if (posts.value.some(p => p.text.trim())) return true
  error.value = 'At least one post must have content.'
  return false
}

async function buildPayload (): Promise<Record<string, unknown>> {
  const image = await ensureImageUploaded()
  const payload: Record<string, unknown> = {
    question: redactedQuestion.value,
    posts: posts.value
      .filter(p => p.text.trim())
      .map(p => ({ text: p.text, mentions: p.mentions })),
    platforms: { ...platforms },
  }
  if (image && pendingImage.value) {
    payload.image = image
    payload.imageDimensions = { width: pendingImage.value.width, height: pendingImage.value.height }
    payload.backgroundStyle = pendingImage.value.backgroundStyleId
  }
  else if (imageRemoved.value) {
    payload.image = null
    payload.imageDimensions = null
    payload.backgroundStyle = null
  }
  return payload
}

async function saveDraft () {
  if (saving.value) return
  saving.value = true
  saveError.value = null
  try {
    await $adminFetch(`/api/admin/ama/${props.rkey}`, { method: 'PATCH', body: await buildPayload() })
    savedAt.value = new Date().toISOString()
    imageRemoved.value = false
  }
  catch (err) {
    const data = (err as { data?: { statusMessage?: string } }).data
    saveError.value = data?.statusMessage || (err instanceof Error ? err.message : String(err))
  }
  finally {
    saving.value = false
  }
}

async function publishToPlatform (platform: AmaPlatform, force = false) {
  if (platformState[platform].status === 'publishing') return
  if (!requirePosts()) return
  error.value = null
  platformState[platform] = { status: 'publishing' }

  try {
    if (platform !== 'youtubeShorts') await ensureImage()
    const baseBody = {
      ...(await buildPayload()),
      ...(force ? { force: true } : {}),
    }

    const res = platform === 'youtubeShorts'
      ? await publishYouTube(baseBody)
      : await $adminFetch<{ success: boolean, url: string }>(
          `/api/admin/ama/${props.rkey}/publish/${platform}`,
          { method: 'POST', body: baseBody },
        )
    platformState[platform] = { status: 'success', url: res.url }
  }
  catch (err) {
    const data = (err as { data?: { statusMessage?: string } }).data
    platformState[platform] = {
      status: 'failed',
      error: data?.statusMessage || (err instanceof Error ? err.message : String(err)),
    }
  }
}

async function publishYouTube (baseBody: object): Promise<{ success: boolean, url: string }> {
  if (!pendingVideo.value) throw new Error('Generate a video before publishing to YouTube Shorts.')
  const form = new FormData()
  form.append('payload', new Blob([JSON.stringify({ ...baseBody, answer: plainAnswerForVideo.value })], { type: 'application/json' }))
  form.append('video', pendingVideo.value.blob, 'ama.webm')
  return $adminFetch<{ success: boolean, url: string }>(
    `/api/admin/ama/${props.rkey}/publish/youtube-shorts`,
    { method: 'POST', body: form },
  )
}

async function publishAll () {
  if (!requirePosts()) return
  error.value = null
  // Skip platforms that are unchecked, already published this session, or
  // (YouTube only) lack a generated video.
  const todo = ALL_PLATFORMS.filter(p =>
    platforms[p]
    && platformState[p].status !== 'success'
    && !(p === 'youtubeShorts' && !pendingVideo.value),
  )
  await Promise.all(todo.map(p => publishToPlatform(p)))
}
</script>

<template>
  <div class="flex flex-col gap-4">
    <section class="bg-accent p-3">
      <header class="flex flex-wrap items-center gap-2 mb-1">
        <h2 class="text-sm text-muted">
          Question
        </h2>
        <button
          type="button"
          :disabled="!pendingSelection"
          class="text-xs px-2 py-0.5 transition-colors disabled:opacity-40"
          :class="pendingSelection ? 'bg-primary text-background hover:bg-primary/90' : 'bg-background text-muted'"
          @mousedown.prevent
          @click="blurSelection"
        >
          Blur selection
        </button>
        <button
          v-if="redactions.length"
          type="button"
          class="text-xs text-muted hover:text-red-500 transition-colors"
          @click="clearRedactions"
        >
          Clear blurs ({{ redactions.length }})
        </button>
        <span
          v-else
          class="text-xs text-muted"
        >
          Select words to blur
        </span>
      </header>
      <p
        ref="questionRef"
        class="whitespace-pre-wrap"
      >
        <template
          v-for="seg in questionSegments"
          :key="`${seg.start}-${seg.redacted}`"
        >
          <span
            v-if="seg.redacted"
            class="bg-background rounded px-0.5 cursor-pointer blur-[2px] hover:blur-none focus-visible:blur-none transition-[filter]"
            role="button"
            tabindex="0"
            title="Blurred in image and alt text (click to unblur)"
            @click="onRedactedClick(seg.rangeIndex!)"
            @keydown.enter.prevent="unblurRange(seg.rangeIndex!)"
            @keydown.space.prevent="unblurRange(seg.rangeIndex!)"
          >{{ seg.text }}</span>
          <span v-else>{{ seg.text }}</span>
        </template>
      </p>
    </section>

    <p
      v-if="error"
      class="text-sm text-red-500"
    >
      {{ error }}
    </p>

    <section class="flex flex-col gap-4">
      <div
        v-for="(post, i) in posts"
        :key="i"
        class="flex flex-col gap-2"
      >
        <header class="flex items-center justify-between text-xs text-muted">
          <span>Post {{ i + 1 }}{{ i === posts.length - 1 ? ' (+ footer)' : '' }}</span>
          <button
            v-if="posts.length > 1"
            type="button"
            class="hover:text-red-500"
            @click="removePost(i)"
          >
            Remove
          </button>
        </header>
        <AdminPostEditor
          :ref="(el) => setEditorRef(i, el)"
          :model-value="post.text"
          :entities="entities ?? []"
          :placeholder="i === 0 ? 'Your response…' : 'Continued…'"
          @update:model-value="(v) => { post.text = v; syncMentions(post) }"
        />
        <div class="flex items-center gap-3 text-xs">
          <select
            class="bg-accent px-2 py-1"
            @change="(e) => onPickMention(i, e.target as HTMLSelectElement)"
          >
            <option value="">
              Insert mention…
            </option>
            <option
              v-for="ent in entities ?? []"
              :key="ent.rkey"
              :value="ent.rkey"
            >
              @{{ ent.value.name }}
            </option>
          </select>
          <button
            type="button"
            class="bg-accent px-2 py-1 hover:bg-accent/70 text-muted"
            @click="promptInsertLink(i)"
          >
            Insert link
          </button>
          <span
            :class="{
              'text-red-500': blueskyLength(post, i === posts.length - 1) > BLUESKY_LIMIT,
              'text-yellow-500': blueskyLength(post, i === posts.length - 1) > BLUESKY_LIMIT - 30 && blueskyLength(post, i === posts.length - 1) <= BLUESKY_LIMIT,
            }"
            class="text-muted"
          >
            {{ blueskyLength(post, i === posts.length - 1) }} / {{ BLUESKY_LIMIT }} (bluesky)
          </span>
        </div>
      </div>

      <button
        type="button"
        class="text-sm text-muted hover:text-primary self-start"
        @click="addPost"
      >
        + Add post
      </button>
    </section>

    <AdminAmaImageGenerator
      ref="imageGenerator"
      :question="trimmedQuestion"
      :redactions="redactions"
      :created-at="createdAt"
      :initial-preview-url="initialImagePreviewUrl"
      :initial-background-style-id="initialBackgroundStyleId"
      @generated="onImageGenerated"
      @removed="onImageRemoved"
      @cleared="onImageRemoved"
    />

    <AdminAmaVideoGenerator
      v-if="platforms.youtubeShorts"
      :question="redactedQuestion"
      :answer="plainAnswerForVideo"
      :background-style-id="pendingImage?.backgroundStyleId ?? initialBackgroundStyleId"
      @generated="pendingVideo = $event"
      @cleared="pendingVideo = null"
    />

    <section class="flex flex-col gap-3 text-sm">
      <h3 class="text-muted">
        Publish
      </h3>
      <ul class="flex flex-col divide-y divide-accent">
        <li
          v-for="platform in ALL_PLATFORMS"
          :key="platform"
          class="flex items-center gap-3 py-2"
        >
          <label class="flex items-center gap-2 min-w-32">
            <input
              v-model="platforms[platform]"
              type="checkbox"
            >
            <span class="capitalize">{{ platform === 'youtubeShorts' ? 'YouTube Shorts' : platform }}</span>
          </label>

          <div class="flex-grow min-w-0 text-xs">
            <a
              v-if="platformState[platform].url"
              :href="platformState[platform].url"
              target="_blank"
              rel="noopener"
              class="text-muted hover:text-primary underline-offset-4 hover:underline truncate block"
            >{{ platformState[platform].url }}</a>
            <span
              v-if="platformState[platform].error"
              class="text-red-500 block truncate"
            >{{ platformState[platform].error }}</span>
            <span
              v-else-if="platform === 'youtubeShorts' && platforms.youtubeShorts && !pendingVideo && platformState[platform].status !== 'success'"
              class="text-muted block"
            >Generate a video first.</span>
          </div>

          <button
            v-if="platformState[platform].status === 'success'"
            type="button"
            :disabled="submitting || (platform === 'youtubeShorts' && !pendingVideo)"
            class="text-xs text-muted hover:text-red-500 transition-colors disabled:opacity-60"
            @click="publishToPlatform(platform, true)"
          >
            Re-publish
          </button>
          <button
            v-else-if="platformState[platform].status === 'failed'"
            type="button"
            :disabled="submitting || !platforms[platform] || (platform === 'youtubeShorts' && !pendingVideo)"
            class="text-xs bg-accent text-primary px-3 py-1 hover:bg-accent/70 transition-colors disabled:opacity-60"
            @click="publishToPlatform(platform)"
          >
            Retry
          </button>
          <button
            v-else-if="platformState[platform].status === 'publishing'"
            type="button"
            disabled
            class="text-xs bg-accent text-muted px-3 py-1 opacity-60"
          >
            Publishing…
          </button>
          <button
            v-else
            type="button"
            :disabled="submitting || !platforms[platform] || (platform === 'youtubeShorts' && !pendingVideo)"
            class="text-xs bg-primary text-background px-3 py-1 hover:bg-primary/90 transition-colors disabled:opacity-60"
            @click="publishToPlatform(platform)"
          >
            Publish
          </button>
        </li>
      </ul>
    </section>

    <div class="flex items-center gap-3">
      <button
        type="button"
        :disabled="submitting"
        class="bg-primary text-background px-4 py-2 hover:bg-primary/90 transition-colors disabled:opacity-60"
        @click="publishAll"
      >
        {{ submitting ? 'Publishing…' : 'Publish all enabled' }}
      </button>
      <button
        type="button"
        :disabled="saving"
        class="bg-accent text-primary px-4 py-2 hover:bg-accent/70 transition-colors disabled:opacity-60"
        @click="saveDraft"
      >
        {{ saving ? 'Saving…' : 'Save draft' }}
      </button>
      <span
        v-if="saveError"
        class="text-sm text-red-500"
      >{{ saveError }}</span>
      <span
        v-else-if="savedAt"
        class="text-sm text-muted"
      >Draft saved</span>
      <NuxtLink
        to="/admin/ama"
        class="text-muted hover:text-primary self-center text-sm"
      >
        Back
      </NuxtLink>
    </div>
  </div>
</template>
