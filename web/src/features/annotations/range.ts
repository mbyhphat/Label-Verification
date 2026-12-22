// Offsets are half-open UTF-16 positions, as in String.slice and the editor.
export function resolveRange(text: string, value?: string, start?: number | null, end?: number | null) {
  if (start == null && end == null && value) {
    const index = text.indexOf(value)
    if (index !== -1 && index === text.lastIndexOf(value)) {
      return { start: index, end: index + value.length }
    }
  }
  if (
    start == null || end == null || !Number.isInteger(start) || !Number.isInteger(end) ||
    start < 0 || start >= end || end > text.length ||
    (value != null && text.slice(start, end) !== value) ||
    /[\uDC00-\uDFFF]/.test(text[start]) || /[\uDC00-\uDFFF]/.test(text[end] ?? '')
  ) return null
  return { start, end }
}
