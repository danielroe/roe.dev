import type { RedactionRange } from '#shared/cms/redaction'

/**
 * Resolves a DOM Selection whose anchor started inside `container` to UTF-16
 * character offsets relative to `container`'s flat text content. Returns null
 * if there is no non-whitespace selection starting inside `container`.
 */
export function getSelectionRangeInElement (
  container: HTMLElement,
  selection: Selection | null,
): RedactionRange | null {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  if (!selection.anchorNode || !container.contains(selection.anchorNode)) return null

  const doc = container.ownerDocument
  const range = selection.getRangeAt(0)
  const bounds = doc.createRange()
  bounds.selectNodeContents(container)

  const RangeCtor = doc.defaultView?.Range ?? globalThis.Range
  if (range.compareBoundaryPoints(RangeCtor.START_TO_END, bounds) <= 0) return null
  if (range.compareBoundaryPoints(RangeCtor.END_TO_START, bounds) >= 0) return null

  const clamped = range.cloneRange()
  if (clamped.compareBoundaryPoints(RangeCtor.START_TO_START, bounds) < 0) {
    clamped.setStart(bounds.startContainer, bounds.startOffset)
  }
  if (clamped.compareBoundaryPoints(RangeCtor.END_TO_END, bounds) > 0) {
    clamped.setEnd(bounds.endContainer, bounds.endOffset)
  }

  const selectedText = clamped.toString()
  if (!selectedText.trim()) return null

  const prefix = doc.createRange()
  prefix.selectNodeContents(container)
  prefix.setEnd(clamped.startContainer, clamped.startOffset)

  const start = prefix.toString().length
  const end = start + selectedText.length
  return start < end ? { start, end } : null
}
