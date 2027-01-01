import { localTime, validRecord } from './native.js'

// Keep the collision suffix of a saved result. Older files and unsaved
// results also get a short download name without exposing their task ID.
export function exportStem({ fileName, savedAt, startedAt }) {
  if (/^WiFi-Test-[0-9]{8}-[0-9]{6}(-[0-9]+)?\.json$/.test(fileName)) return fileName.slice(0, -5)
  const time = localTime(savedAt || startedAt)
  return time === '—' ? 'WiFi-Test' : 'WiFi-Test-' + time.replace(/[-:]/g, '').replace(' ', '-')
}

function visible(record) {
  return typeof record?.id === 'string' && record.id.length > 0 && validRecord(record)
}

// Each trail entry is the last ID on a preceding page. A delete can empty
// the final page or remove a cursor that another tab was still using.
export async function historyPage(engine, trail, filters) {
  let page
  for (;;) {
    try {
      page = await engine.history(trail.at(-1), filters)
    } catch (error) {
      if (!trail.length || !error.rejected) throw error
      trail = []
      continue
    }
    if (page.records?.length || !trail.length || page.next) break
    trail = trail.slice(0, -1)
  }
  const items = page.records ?? []
  const records = items.filter(visible)
  return { records, trail, next: page.next, skipped: (page.skipped || 0) + items.length - records.length }
}

// Freeze the ID set before confirmation. Discard charts and other potentially
// large fields after each page. A broken cursor must never select a partial set.
export async function allHistoryIDs(engine, filters) {
  const ids = new Set()
  const cursors = new Set()
  let before
  do {
    const page = await engine.history(before, filters)
    if (!Array.isArray(page.records) || (before && !page.records.length) ||
        (page.next && !page.records.some(item => item?.id === page.next))) {
      throw new Error('History changed. Refresh and try again.')
    }
    for (const record of page.records ?? []) if (visible(record)) ids.add(record.id)
    before = page.next
    if (before && cursors.has(before)) throw new Error('History changed. Refresh and try again.')
    cursors.add(before)
  } while (before)
  return ids
}

export function selectRecords(ids, records, checked) {
  const next = new Set(ids)
  for (const record of records) {
    if (checked) next.add(record.id)
    else next.delete(record.id)
  }
  return next
}

export async function removeRecords(engine, ids) {
  const removed = new Set()
  const failed = new Set()
  for (const id of ids) {
    try {
      await engine.remove(id)
      removed.add(id)
    } catch {
      failed.add(id)
    }
  }
  return { removed, failed }
}

// Calendar days can be shorter or longer than 24 hours at a DST transition.
export function historyFilters(draft) {
  const filters = {}
  for (const key of ['address', 'protocol', 'phase', 'note']) {
    if (draft[key]?.trim()) filters[key] = draft[key].trim()
  }
  if (draft.from) filters.from = new Date(draft.from + 'T00:00:00').toISOString()
  if (draft.to) {
    const end = new Date(draft.to + 'T00:00:00')
    end.setDate(end.getDate() + 1)
    filters.to = end.toISOString()
  }
  return filters
}

// Only for annotating previously chosen comparisons. Deletion always uses
// server-filtered IDs, never this local check or a scan of the current page.
export function matchesFilters(record, { address, protocol, phase, note, from, to }) {
  const date = Date.parse(record.savedAt)
  return (!address || record.spec.address === address) &&
    (!protocol || (record.spec.protocol || 'tcp') === protocol) &&
    (!phase || phase === record.phase) &&
    (!note || (record.note || '').toLowerCase().includes(note.toLowerCase())) &&
    (!from || date >= Date.parse(from)) && (!to || date < Date.parse(to))
}
