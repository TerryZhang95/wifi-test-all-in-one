import { medians } from './measure.js'

export function completedQuickTest(startedAt, settings, event, samples, pings) {
  if (event.phase !== 'complete' || event.rows?.length !== settings.runs) return null
  const keys = ['latency', 'jitter', ...(settings.direction === 'both' ? ['download', 'upload'] : [settings.direction])]
  if (!event.rows.every(row => keys.every(key => Number.isFinite(row[key]) && row[key] >= 0))) return null
  const completedAt = new Date().toISOString()
  return { schema: 1, mode: 'http', id: completedAt + '-' + crypto.getRandomValues(new Uint32Array(2)).join('-'),
    startedAt, completedAt, settings, rows: event.rows, results: medians(event.rows), samples, pings }
}

export function quickCSV({ rows }) {
  const lines = ['run,download_mbps,upload_mbps,http_latency_ms,http_jitter_ms']
  rows.forEach((row, i) => {
    const fields = [row.download, row.upload, row.latency, row.jitter]
    lines.push([i + 1, ...fields.map(v => Number.isFinite(v) ? v : '')].join(','))
  })
  return lines.join('\r\n') + '\r\n'
}

// Use no network storage. Only resolve a save after its transaction commits,
// since quota errors can still abort a successful individual put request.
function transaction(mode, operation) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('wifi-test-quick', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('tests', { keyPath: 'id' })
    let blocked = false
    request.onblocked = () => { blocked = true; reject() }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      try {
        if (blocked) return
        const tx = db.transaction('tests', mode)
        tx.onabort = () => reject(tx.error)
        const result = operation(tx.objectStore('tests'))
        tx.oncomplete = () => resolve(result)
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export const saveQuickTest = record => transaction('readwrite', store => {
  store.put({ ...record, savedAt: new Date().toISOString() })
})
export const removeQuickTest = id => transaction('readwrite', store => { store.delete(id) })
export const clearQuickTests = () => transaction('readwrite', store => { store.clear() })

// Limit the samples held in memory even when the user saves long, multi-run tests.
export function quickPage(before) {
  return transaction('readonly', store => {
    const page = { records: [], next: '' }
    const request = store.openCursor(before ? IDBKeyRange.upperBound(before, true) : null, 'prev')
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      if (page.records.length === 10) {
        page.next = page.records.at(-1).id
        return
      }
      page.records.push(cursor.value)
      cursor.continue()
    }
    return page
  })
}
