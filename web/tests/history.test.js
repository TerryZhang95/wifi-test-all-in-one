import test from 'node:test'
import assert from 'node:assert/strict'
import { language, messageText, setLanguage } from '../src/i18n.js'
import { samplesCSV } from '../src/sample-csv.js'
import { allHistoryIDs, exportStem, historyPage, removeRecords, selectRecords } from '../src/history.js'

test('export names keep saved suffixes and shorten legacy and unsaved results in local time', () => {
  const savedAt = new Date(2026, 11, 30, 9, 5, 4, 938).toISOString()
  const name = 'WiFi-Test-20261230-090504'
  assert.equal(exportStem({ savedAt }), name)
  assert.equal(exportStem({ startedAt: savedAt }), name)
  assert.equal(exportStem({ fileName: 'WiFi-Test-20261229-220504.938000000-' + 'A'.repeat(26) + '.json', savedAt }), name)
  assert.equal(exportStem({ fileName: name + '-2.json' }), name + '-2')
  assert.equal(exportStem({ fileName: name + '.json' }), name)
  assert.equal(exportStem({}), 'WiFi-Test')
})

function record(id) {
  return { id: String(id), spec: { role: 'client', direction: 'download', duration: 5, runs: 1 }, run: 1 }
}

function library(size) {
  const files = Array.from({ length: size }, (_, i) => record(size - i))
  return {
    files,
    async history(before) {
      const start = before ? files.findIndex(r => r.id === before) + 1 : 0
      if (before && !start) throw Object.assign(new Error('Unknown cursor'), { rejected: true })
      const records = files.slice(start, start + 10)
      return { records, next: start + 10 < files.length ? records.at(-1).id : undefined }
    },
    async remove(id) {
      const i = files.findIndex(r => r.id === id)
      if (i < 0) throw new Error('Not found')
      files.splice(i, 1)
    },
  }
}

test('history pages follow the server cursor without duplicating records or showing an extra page', async () => {
  for (const size of [0, 1, 10, 11, 20, 21]) {
    const engine = library(size)
    let page = await historyPage(engine, [])
    const pages = [page.records]
    while (page.next) {
      page = await historyPage(engine, [...page.trail, page.next])
      pages.push(page.records)
    }
    assert.equal(pages.length, Math.max(1, Math.ceil(size / 10)))
    assert.deepEqual(pages.flat(), engine.files)
    for (let i = pages.length - 2; i >= 0; i--) {
      page = await historyPage(engine, page.trail.slice(0, -1))
      assert.deepEqual(page.records, pages[i])
    }
  }
})

test('deleting the last page steps back, a missing cursor recovers, and network errors propagate', async () => {
  const engine = library(21)
  await engine.remove('1')
  const page = await historyPage(engine, ['12', '2'])
  assert.deepEqual(page.trail, ['12'])
  assert.equal(page.records.length, 10)
  await engine.remove('12')
  assert.deepEqual((await historyPage(engine, ['12'])).trail, [])
  await assert.rejects(historyPage({ history: async () => { throw new Error('offline') } }, ['12']), /offline/)
})

test('page selection updates only visible IDs and keeps prior snapshots unchanged', () => {
  const first = new Set(['older', 'a'])
  const page = [record('a'), record('b')]
  const selected = selectRecords(first, page, true)
  assert.deepEqual([...selected], ['older', 'a', 'b'])
  assert.deepEqual([...first], ['older', 'a'])
  assert.deepEqual([...selectRecords(selected, [page[0]], false)], ['older', 'b'])
  assert.deepEqual([...selectRecords(selected, page, false)], ['older'])
})

test('whole-library selection skips invalid files, discards duplicates and rejects cursor loops', async () => {
  const one = [record('a'), record('b'), { id: 'bad' }]
  const engine = { history: async before => before
    ? { records: [record('b'), record('c')] } : { records: one, next: 'b', skipped: 1 } }
  assert.deepEqual([...await allHistoryIDs(engine)], ['a', 'b', 'c'])
  assert.equal((await historyPage(engine, [])).skipped, 2)
  await assert.rejects(allHistoryIDs({ history: async () => ({ records: one, next: 'b' }) }), /Refresh/)
})

test('serial deletion uses frozen IDs, retains failures for retry and leaves new or unchecked files intact', async () => {
  const engine = library(21)
  const selected = await allHistoryIDs(engine)
  selected.delete('8')
  engine.files.unshift(record('new'))
  const remove = engine.remove.bind(engine)
  let active = false
  engine.remove = async id => {
    assert.equal(active, false)
    active = true
    await Promise.resolve()
    active = false
    if (id === '13') throw new Error('permission')
    await remove(id)
  }
  const { failed, removed } = await removeRecords(engine, selected)
  assert.deepEqual([...failed], ['13'])
  assert.equal(removed.size, 19)
  assert.deepEqual(engine.files.map(r => r.id), ['new', '13', '8'])
  engine.remove = remove
  assert.equal((await removeRecords(engine, failed)).removed.size, 1)
  assert.deepEqual(engine.files.map(r => r.id), ['new', '8'])
})

test('switching language updates a pending history warning and leaves the saved record and export unchanged', async () => {
  const saved = {
    ...record('a'), path: 'Local Self-Test', note: 'Upload · 书房', fileName: 'WiFi-Test-20261230-090504-2.json',
    savedAt: '2026-12-30T09:05:04.123456789+08:00',
    samples: [{ run: 1, direction: 'download', start: 0, end: 1, mbps: 123.456789 }],
  }
  const original = language()
  try {
    setLanguage('en')
    const json = JSON.stringify(saved)
    const csv = samplesCSV(saved)
    const error = await allHistoryIDs({ history: async () => ({ records: [saved], next: saved.id }) }).catch(e => e)
    assert.match(messageText(error.message), /Refresh/)
    setLanguage('zh-Hans')
    assert.match(messageText(error.message), /刷新/)
    const page = await historyPage({ history: async () => ({ records: [saved] }) }, [])
    assert.equal(exportStem(page.records[0]), 'WiFi-Test-20261230-090504-2')
    assert.equal(JSON.stringify(page.records[0]), json)
    assert.equal(samplesCSV(page.records[0]), csv)
    assert.match(csv, /Local Self-Test,,1,download,running,.*123[.]456789/)
    setLanguage('en')
    assert.match(messageText(error.message), /Refresh/)
  } finally {
    setLanguage(original)
  }
})
