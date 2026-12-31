export interface RedactionRange {
  start: number
  end: number
}

export interface TextSegment {
  start: number
  end: number
  text: string
  redacted: boolean
  rangeIndex?: number
}

export const REDACTION_PLACEHOLDER = '[redacted]'

const MASK_CHARS = 'xmnroaceuvwszkpd'
const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/**
 * Clamps, trims edge whitespace, sorts, and merges overlapping or adjacent
 * redaction ranges against `text`.
 */
export function normaliseRedactionRanges (text: string, ranges: readonly RedactionRange[]): RedactionRange[] {
  if (!text || !ranges.length) return []

  const cleaned: RedactionRange[] = []
  for (const range of ranges) {
    if (!Number.isFinite(range.start) || !Number.isFinite(range.end)) continue
    let start = Math.max(0, Math.min(text.length, Math.floor(range.start)))
    let end = Math.max(0, Math.min(text.length, Math.floor(range.end)))
    if (start >= end) continue

    while (start < end && /\s/.test(text[start]!)) start++
    while (end > start && /\s/.test(text[end - 1]!)) end--
    if (start >= end) continue

    cleaned.push({ start, end })
  }

  if (!cleaned.length) return []

  cleaned.sort((a, b) => a.start - b.start || a.end - b.end)

  const merged: RedactionRange[] = [cleaned[0]!]
  for (let i = 1; i < cleaned.length; i++) {
    const next = cleaned[i]!
    const prev = merged[merged.length - 1]!
    if (next.start <= prev.end) {
      prev.end = Math.max(prev.end, next.end)
    }
    else {
      merged.push(next)
    }
  }
  return merged
}

export function addRedactionRange (
  text: string,
  ranges: readonly RedactionRange[],
  next: RedactionRange,
): RedactionRange[] {
  return normaliseRedactionRanges(text, [...ranges, next])
}

export function removeRedactionRange (
  ranges: readonly RedactionRange[],
  index: number,
): RedactionRange[] {
  return ranges.filter((_, i) => i !== index)
}

export function segmentRedactedText (
  text: string,
  ranges: readonly RedactionRange[],
): TextSegment[] {
  if (!text) return []

  const normalised = normaliseRedactionRanges(text, ranges)
  if (!normalised.length) {
    return [{ start: 0, end: text.length, text, redacted: false }]
  }

  const segments: TextSegment[] = []
  let cursor = 0
  for (let i = 0; i < normalised.length; i++) {
    const range = normalised[i]!
    if (range.start > cursor) {
      segments.push({
        start: cursor,
        end: range.start,
        text: text.slice(cursor, range.start),
        redacted: false,
      })
    }
    segments.push({
      start: range.start,
      end: range.end,
      text: text.slice(range.start, range.end),
      redacted: true,
      rangeIndex: i,
    })
    cursor = range.end
  }

  if (cursor < text.length) {
    segments.push({
      start: cursor,
      end: text.length,
      text: text.slice(cursor),
      redacted: false,
    })
  }
  return segments
}

export function redactText (text: string, ranges: readonly RedactionRange[]): string {
  const normalised = normaliseRedactionRanges(text, ranges)
  if (!normalised.length) return text

  let out = ''
  let cursor = 0
  for (const range of normalised) {
    out += text.slice(cursor, range.start)
    out += REDACTION_PLACEHOLDER
    cursor = range.end
  }
  out += text.slice(cursor)
  return out
}

/**
 * Replaces non-whitespace graphemes with position-seeded dummy characters so
 * blurred spans keep monospace word wrapping without drawing the original
 * glyphs into the image.
 */
export function maskForBlur (text: string): string {
  let out = ''
  let index = 0
  for (const { segment } of graphemeSegmenter.segment(text)) {
    if (/^\s+$/.test(segment)) {
      out += segment
    }
    else {
      out += MASK_CHARS[(index * 7 + 3) % MASK_CHARS.length]!
    }
    index++
  }
  return out
}
