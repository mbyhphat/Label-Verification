const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i

// Extra CSV columns can contain quoted commas, double quotes or line breaks.
function csvRows(text: string) {
  const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n?|\n|$)/y
  const rows: string[][] = []
  if (text.endsWith(',')) text += '\n'
  let row: string[] = []
  while (field.lastIndex < text.length) {
    const match = field.exec(text)
    if (!match) throw new Error('Invalid CSV quoting. Check the sample ID file.')
    row.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim())
    if (match[3] !== ',') {
      if (row.length > 1 || row[0]) rows.push(row)
      row = []
    }
  }
  const header = rows[0]?.map(value => value.toLowerCase()) ?? []
  const id = header.indexOf('sample_id')
  const version = header.indexOf('version')
  if (id < 0 && rows.every(fields => fields.length === 1)) return rows.flat()
  if (id < 0 || header.lastIndexOf('sample_id') !== id || header.lastIndexOf('version') !== version) {
    throw new Error('Use a CSV with one sample_id column and an optional version column.')
  }
  return rows.slice(1).map((fields, i) => {
    if (fields.length !== header.length) throw new Error('Unexpected column count in CSV row ' + (i + 2) + '.')
    return { sample_id: fields[id], version: fields[version] || undefined }
  })
}

export function parseSampleIds(input: string) {
  const text = input.trim()
  let rows: unknown
  if (text.startsWith('[')) {
    try { rows = JSON.parse(text) }
    catch { throw new Error('Invalid JSON. Choose an array of UUIDs or exported samples.') }
  } else if (text.startsWith('{')) {
    rows = text.split(/\r?\n/).flatMap((line, i) => {
      if (!line.trim()) return []
      try { return [JSON.parse(line)] }
      catch { throw new Error('Invalid JSONL at line ' + (i + 1) + '. Use one object per line.') }
    })
  } else rows = csvRows(text)
  if (!Array.isArray(rows) || !rows.length) throw new Error('Choose a non-empty sample ID list.')

  const versions = new Map<string, number | undefined>()
  for (const [i, row] of rows.entries()) {
    const raw = typeof row === 'string' ? row : row?.sample_id
    if (typeof raw !== 'string' || !uuid.test(raw.trim())) {
      throw new Error('Invalid sample_id at item ' + (i + 1) + '. Use the full UUID from the export.')
    }
    const id = raw.trim().toLowerCase()
    const value = row.version
    const version = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
    if (version !== undefined && (!Number.isSafeInteger(version) || version < 1)) {
      throw new Error('Invalid version at item ' + (i + 1) + '.')
    }
    const previous = versions.get(id)
    if (previous !== undefined && version !== undefined && previous !== version) {
      throw new Error('Conflicting versions for sample_id at item ' + (i + 1) + '.')
    }
    versions.set(id, version ?? previous)
  }
  return { versions, duplicates: rows.length - versions.size }
}
