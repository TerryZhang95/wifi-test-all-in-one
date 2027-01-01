/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from './i18n.js'
import { directions } from './settings.js'
import { format } from './display.jsx'
import { SpeedChart } from './chart.jsx'
import { quickPage, saveQuickTest, removeQuickTest, clearQuickTests, quickCSV } from './quick-history.js'

export function Runs({ rows }) {
  const labels = [directions.download, directions.upload, t('HTTP latency', 'HTTP 延迟'), t('Jitter', '抖动')]
  return <div class="table-scroll" role="region" tabIndex="0" aria-label={t('Completed runs', '已完成的轮次')}><table>
    <caption>{t('Completed runs', '已完成的轮次')}</caption>
    <thead><tr><th>{t('Run', '轮次')}</th>{labels.map((label, i) =>
      <th key={i} scope="col">{label}<br />{i < 2 ? 'Mbps' : 'ms'}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}><th scope="row">{i + 1}</th>
      {['download', 'upload', 'latency', 'jitter'].map(key => <td key={key}>{format(row[key])}</td>)}</tr>)}</tbody>
  </table></div>
}

function Exports({ record }) {
  function download(ext) {
    const json = ext === 'json'
    const body = json ? JSON.stringify(record, null, 2) : quickCSV(record)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([body], { type: json ? 'application/json' : 'text/csv;charset=utf-8' }))
    link.download = 'WiFi-Test-HTTP-' + record.completedAt.replace(/[:.]/g, '-') + '.' + ext
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return <>
    <button onClick={() => download('json')}>{t('Export JSON', '导出 JSON')}</button>
    <button onClick={() => download('csv')}>{t('Export CSV', '导出 CSV')}</button>
  </>
}

function SavedTest({ record, disabled, remove }) {
  const [open, setOpen] = useState(false)
  const { results, settings } = record
  const date = new Date(record.completedAt).toLocaleString()
  return <section class="quick-record">
    <div class="quick-controls">
      <div>
        <time dateTime={record.completedAt}>{date}</time>
        <p>{directions[settings.direction]} · {settings.duration} s × {settings.runs}</p>
        <p>{results.download != null && '↓ ' + format(results.download) + ' Mbps  '}
          {results.upload != null && '↑ ' + format(results.upload) + ' Mbps  '}
          · {t('HTTP latency', 'HTTP 延迟')} {format(results.latency)} ms</p>
      </div>
      <button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t('Close', '收起') : t('View', '查看')}</button>
      <button class="danger" disabled={disabled} onClick={() => {
        if (confirm(t(`Delete the quick test from ${date}?`, `删除 ${date} 的快测记录吗？`))) remove(record.id)
      }}>{t('Delete', '删除')}</button>
    </div>
    {open && <>
      <SpeedChart samples={record.samples} spec={settings} run={settings.runs} />
      <Runs rows={record.rows} />
      <div class="quick-controls"><Exports record={record} /></div>
    </>}
  </section>
}

export function QuickHistory({ result }) {
  const [page, setPage] = useState({ records: [], trail: [] })
  const [saved, setSaved] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const pending = useRef(false)
  const { records, trail, next } = page

  async function update(cursors, operation) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError(false)
    try {
      await operation?.()
      let data = await quickPage(cursors.at(-1))
      if (cursors.length && !data.records.length) {
        cursors = []
        data = await quickPage()
      }
      setPage({ ...data, trail: cursors })
    } catch {
      setError(true)
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  useEffect(() => { update([]) }, [])

  function save() {
    update([], async () => {
      await saveQuickTest(result)
      setSaved(result.id)
    })
  }
  function remove(id) {
    update(trail, async () => {
      await removeQuickTest(id)
      if (saved === id) setSaved('')
    })
  }
  function clear() {
    if (!confirm(t('Delete all saved HTTP tests for this address and port in this browser?',
      '清空此浏览器内当前地址和端口的全部 HTTP 快测记录吗？'))) return
    update([], async () => {
      await clearQuickTests()
      setSaved('')
    })
  }

  return <article class="quick-history">
    {result && <div class="quick-controls quick-save">
      <button disabled={busy || saved === result.id} onClick={save}>
        {saved === result.id ? t('Saved in this browser', '已保存到此浏览器') : t('Save in this browser', '保存到此浏览器')}
      </button>
      <Exports record={result} />
    </div>}
    <div class="quick-controls">
      <h2>{t('Browser history', '浏览器快测历史')}</h2>
      <button disabled={busy} onClick={() => update([])}>{t('Refresh', '刷新')}</button>
      {!!records.length && <button class="danger" disabled={busy} onClick={clear}>{t('Clear all', '清空记录')}</button>}
    </div>
    <p>{t('Saved only in this browser for this server address and port. Other browsers and addresses have separate histories.',
      '记录仅保存在此浏览器。更换浏览器、服务端地址或端口后，历史记录各自独立。')}</p>
    {error ? <p role="alert">{t('Could not access browser storage. Check permissions and free space. You can still export the current result.',
      '无法访问浏览器存储，请检查权限和可用空间。当前结果仍可直接导出。')}</p> :
      !records.length && <p role="status">{busy ? t('Loading…', '正在加载…') : t('No saved tests yet.', '暂无已保存的测试记录。')}</p>}
    {records.map(record => <SavedTest key={record.id} record={record} disabled={busy} remove={remove} />)}
    {(trail.length > 0 || next) && <nav class="quick-controls" aria-label={t('Browser history pages', '快测历史分页')}>
      <button disabled={busy || !trail.length} onClick={() => update(trail.slice(0, -1))}>{t('Previous', '上一页')}</button>
      <span>{t(`Page ${trail.length + 1}`, `第 ${trail.length + 1} 页`)}</span>
      <button disabled={busy || !next} onClick={() => update([...trail, next])}>{t('Next', '下一页')}</button>
    </nav>}
  </article>
}
