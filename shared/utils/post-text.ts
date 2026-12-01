/**
 * Canonical form for AMA post text: LF line endings, no leading or
 * trailing newlines, and at most one blank line between paragraphs.
 */
export function normalisePostText (text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
}
