// Freeze the upper boundary and expected count before the first page. REST
// can return fewer rows than requested even when more rows are available.
export async function collectExportRows<T>(
  expected: number | null,
  upper: number | undefined,
  cursorOf: (row: T) => number,
  readPage: (after: number | null, upper: number) => Promise<T[]>,
): Promise<T[]> {
  const incomplete = new Error('Export incomplete. The dataset may have changed. Please retry.')
  if (expected === 0 && upper === undefined) return []
  if (!Number.isSafeInteger(expected) || expected == null || expected <= 0 ||
      upper == null || !Number.isSafeInteger(upper) || upper < 0) throw incomplete

  const rows: T[] = []
  let after: number | null = null
  while (rows.length < expected) {
    const page = await readPage(after, upper)
    if (!page.length) throw incomplete
    for (const row of page) {
      const cursor = cursorOf(row)
      if (!Number.isSafeInteger(cursor) || cursor < 0 || (after != null && cursor <= after) || cursor > upper) {
        throw incomplete
      }
      after = cursor
      rows.push(row)
    }
  }
  if (rows.length !== expected || after !== upper) throw incomplete
  return rows
}
