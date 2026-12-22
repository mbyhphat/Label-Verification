import type { Json } from '@/lib/supabase/database.types'

const actions: Record<string, string> = {
  completed: 'Completed review', draft_saved: 'Saved changes', approved: 'Approved and locked',
  unlocked: 'Unlocked', deleted: 'Deleted',
}

type Change = { title: string; before?: string; after?: string; value?: string }
type Tag = { id: string; label: string; value: string; start: number }

function tags(input?: Json): Tag[] {
  if (!Array.isArray(input)) return []
  return input.filter((tag): tag is Tag => !!tag && typeof tag === 'object' && !Array.isArray(tag)
    && typeof tag.id === 'string' && typeof tag.label === 'string'
    && typeof tag.value === 'string' && typeof tag.start === 'number')
}

export function describeChanges(action: string, changes: Json): Change[] {
  const title = actions[action] ?? action
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return [{ title }]
  const items: Change[] = []
  // Older clients recorded repeated completions even when nothing changed.
  if (action !== 'completed' || changes.from_status !== 'completed' || changes.to_status !== 'completed') {
    items.push({ title })
  }
  const before = String(changes.removed_text ?? '')
  const after = String(changes.added_text ?? '')
  if (before || after) items.push({ title: 'Edited text', before, after })

  const added = new Map(tags(changes.added).map(tag => [tag.id, tag]))
  for (const old of tags(changes.removed)) {
    const next = added.get(old.id)
    if (!next) {
      items.push({ title: 'Removed tag', before: old.label, value: old.value })
      continue
    }
    added.delete(old.id)
    if (old.value !== next.value) {
      items.push({ title: 'Edited tag', before: old.label + ' · ' + old.value, after: next.label + ' · ' + next.value })
    } else if (old.label !== next.label) {
      items.push({ title: 'Changed label', before: old.label, after: next.label, value: next.value })
    } else if (old.start !== next.start) {
      // An edit before a tag can shift its offsets without moving the tag itself.
      if (typeof changes.start === 'number' && old.start >= changes.start + before.length
        && next.start === old.start + after.length - before.length) continue
      items.push({ title: 'Moved tag', value: next.label + ' · ' + next.value })
    }
  }
  for (const tag of added.values()) items.push({ title: 'Added tag', after: tag.label, value: tag.value })
  return items
}
