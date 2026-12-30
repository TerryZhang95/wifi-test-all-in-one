/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { active, comparable, localTime, receiverRow, summary } from './native.js'
import { allHistoryIDs, historyPage, removeRecords, selectRecords } from './history.js'
import { samplesCSV } from './sample-csv.js'
import './measurements.css'
import './history.css'
import './wifi-report.css'
import { directions } from './settings.js'
import { Icon, format } from './display.jsx'
import { ComparisonChart, SpeedChart } from './chart.jsx'

const phases = {
  idle: 'Ready', latency: 'Measuring idle latency', starting: 'Connecting…',
  warmup: 'Warming up', pause: 'Between runs', cancelled: 'Cancelled', error: 'Incomplete', complete: 'Complete',
}

function metric(value, unit) {
  return value == null ? '—' : value + (unit ?? '')
}

const categories = [
  ['phy', 'PHY'], ['band', 'Band'], ['channel', 'Channel'], ['width', 'Width', ' MHz'],
]
const readings = [
  ['rssi', 'RSSI', ' dBm'], ['noise', 'Noise', ' dBm'], ['snr', 'SNR', ' dB'], ['txRate', 'Tx Link Rate', ' Mbps'],
]

function RadioSummary({ report }) {
  const start = localTime(report.firstAt)
  const end = localTime(report.lastAt)
  const sameDay = start.slice(0, 10) === end.slice(0, 10)
  return <>
    <div class="radio-period">
      {report.sampleCount} {report.sampleCount === 1 ? 'sample' : 'samples'}
      {report.firstAt && <> · {start}{end !== start && report.lastAt && ' – ' + (sameDay ? end.slice(11) : end)}</>}
    </div>
    {categories.map(([key, label, unit]) => <div key={key}>{label}
      <b>{Array.isArray(report[key]) && report[key].length ? report[key].map(v => metric(v, unit)).join(', ') : '—'}</b>
    </div>)}
    <div class="table-scroll">
      <table aria-label="Wi-Fi sample statistics">
        <thead><tr><th scope="col">Metric</th><th scope="col">Min</th><th scope="col">Avg</th>
          <th scope="col">Max</th><th scope="col">Samples</th></tr></thead>
        <tbody>{readings.map(([key, label, unit]) => {
          const stats = report[key]
          return <tr key={key}>
            <th scope="row">{label} ({unit.trim()})</th>
            {['min', 'avg', 'max', 'count'].map(field =>
              <td key={field} data-label={field === 'count' ? 'Samples' : field[0].toUpperCase() + field.slice(1)}>
                {stats?.count > 0 && Number.isFinite(stats[field]) ? Number(stats[field].toFixed(2)) : '—'}
              </td>)}
          </tr>
        })}</tbody>
      </table>
    </div>
  </>
}

function Radio({ task, wifi, detail }) {
  const path = task.selfTest ? 'Local Self-Test' : task.path
  return <section class="radio" aria-label="Mac Wi-Fi environment">
    <div class="radio-heading">
      <h3>Mac Wi-Fi environment</h3>
      {path && <span>Test path · {path}</span>}
    </div>
    {detail && task.wifiReport?.sampleCount > 0 ? <RadioSummary report={task.wifiReport} /> :
      wifi ? [...categories, ...readings].map(([key, label, unit]) =>
        <div key={key}>{label}<b>{metric(wifi[key], unit)}</b></div>) :
        <span class="radio-empty">{detail ? 'No Wi-Fi samples recorded' : 'Wi-Fi readings unavailable'}</span>}
  </section>
}

function exportSamples(record) {
  const stem = (record.fileName || 'WiFi-Test').replace(/\.json$/i, '')
  download(stem + '.csv', samplesCSV(record), 'text/csv;charset=utf-8')
}

export function exportResult(record) {
  if (!confirm('The file includes network addresses and your note. Download a JSON copy?')) return
  download(record.fileName || 'WiFi-Test-' + record.id + '.json', JSON.stringify(record, null, 2), 'application/json')
}

function download(filename, content, type) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function Latency({ task }) {
  if (!task.spec.latency) return null
  const values = task.results?.filter(r => r.run === task.run) ?? []
  const ms = v => task.pathChanged || !Number.isFinite(v) ? '—' : format(v) + ' ms'
  return <div class="rtt">
    <div>Idle RTT <b>{ms(task.idleMs)}</b></div>
    <div>Loaded RTT{task.spec.runs > 1 && task.run ? ' · Run ' + task.run : ''}
      <div class="rtt-values">
        {['download', 'upload'].filter(d => task.spec.direction === 'both' || d === task.spec.direction).map(d =>
          <b key={d}><span class="result-sr">{directions[d]}</span>
            <span aria-hidden="true">{d === 'download' ? '↓' : '↑'}</span> {ms(values.find(r => r.direction === d)?.loadedMs)}
          </b>)}
      </div>
    </div>
  </div>
}

function ResultTable({ task }) {
  const udp = task.spec.protocol === 'udp'
  if (!task.results?.length) return null
  return <div class="table-scroll">
    <table>
      <caption>Receiver results{udp ? ' · ' + task.spec.bitrate + ' Mbps target' :
        task.spec.streams > 1 && ' · ' + task.spec.streams + ' TCP streams'}</caption>
      <thead><tr><th scope="col">Run</th><th scope="col">Mbps</th>{task.spec.latency && <th scope="col">RTT (ms)</th>}
        {udp && <><th scope="col">Lost / total</th><th scope="col">Jitter (ms)</th></>}</tr></thead>
      <tbody>{task.results.map(r => <tr key={r.run + r.direction}>
        <th scope="row">{r.run} {directions[r.direction]}</th>
        <td data-label="Mbps">{format(r.mbps)}</td>{task.spec.latency && <td data-label="RTT (ms)">{format(task.pathChanged ? null : r.loadedMs)}</td>}
        {udp && <><td data-label="Lost / total"><span>{r.lostPercent === 100 && <b>All lost · </b>}
          {r.lostPackets ?? '—'} / {r.packets ?? '—'}<br />{metric(r.lostPercent == null ? null : format(r.lostPercent), '%')}
        </span></td><td data-label="Jitter (ms)">{r.jitterMs == null ? '—' : r.jitterMs.toFixed(3)}</td></>}
      </tr>)}</tbody>
    </table>
  </div>
}

function Warning({ children }) {
  return <p class="warning">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
      <path d="M12 3 2 21h20L12 3ZM12 9v5m0 2v2" />
    </svg>
    <span>{children}</span>
  </p>
}

function PhaseMark({ phase }) {
  if (phase === 'complete') return <svg class="result-mark" aria-hidden="true" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <path d="m4 12 5 5L20 6" />
  </svg>
  return <span aria-hidden="true" class="result-mark" />
}

export function Display({ task, offline, wifi, detail = false }) {
  const { phase, run, direction, elapsed, mbps, spec } = task
  const { values, complete } = summary(task)
  const reading = complete ? values : receiverRow(task, run || 1)
  const live = !offline && phase === 'running'
  const status = offline ? 'Disconnected' : live ? (direction === 'download' ? 'Downloading' : 'Uploading (sender)')
    : complete ? 'Receiver throughput' + (spec.runs > 1 ? ' · Median of 3 runs' : '')
    : phase === 'complete' ? 'Incomplete' : phases[phase]
  const state = offline || (phase === 'complete' && !complete) ? 'error' : phase
  const measuring = !offline && active(phase)
  return <div class="measurements">
    <div class="progress">
      <span class="result-state" data-phase={state} role="status">
        <PhaseMark phase={state} />{status}
        {measuring && <span>Run {run || 1} of {spec.runs}
          {phase === 'pause' && ' · 5 s pause'}
          {phase === 'warmup' && direction && ' · ' + directions[direction]}
        </span>}
      </span>
      {task.selfTest && !detail && <span class="record-local">Local Self-Test</span>}
      {live && <span class="result-elapsed">
        <progress aria-label="Direction progress" value={elapsed ?? 0} max={spec.duration} />
        {Math.floor(elapsed ?? 0)} / {spec.duration} s
      </span>}
      {phase === 'complete' && !complete && <span role="alert">Missing receiver results. Try again.</span>}
    </div>
    {task.selfTest && detail && <Warning>Local Self-Test · Traffic bypasses Wi-Fi.</Warning>}
    {task.pathChanged && <Warning>Network path changed. Latency and comparisons are unavailable.</Warning>}
    <dl class={detail ? 'readings' : 'readings instrument-readings'}>
      {['download', 'upload'].map(key => {
        const current = live && direction === key && reading[key] == null
        const speed = reading[key] ?? (current ? mbps : null)
        return <div key={key} class={key} data-live={current}>
          <dt><Icon name={key} />{directions[key]}</dt>
          <dd><span class="value" data-measured={Number.isFinite(speed)}>{format(speed)}</span><small class="unit">Mbps</small></dd>
        </div>
      })}
    </dl>
    <SpeedChart task={task} spec={spec} samples={task.samples} run={run} native />
    <Latency task={task} />
    {task.spec.latency && complete && !task.pathChanged && (task.idleMs == null || task.results.some(r => r.loadedMs == null)) &&
      <p>— indicates unavailable RTT. Check whether the server allows ping.</p>}
    {(detail || spec.protocol === 'udp' || spec.runs > 1) && <ResultTable task={task} />}
    <Radio task={task} wifi={wifi} detail={detail} />
  </div>
}

function Compare({ records }) {
  const match = comparable(records)
  const baseline = summary(records[0]).values
  return <section class="comparison" aria-label="Compare saved tests">
    <h3>Compare tests</h3>
    <p>{match ? 'Changes in Mbps from the first selected test.' :
      'Side by side only. Differences require completed tests with the same settings and path, excluding self-tests.'}</p>
    {match && <ComparisonChart key={records[0].id} records={records} />}
    <div class="table-scroll" role="region" aria-label="Saved test comparison" tabIndex={0}>
      <table>
        <caption class="result-sr">Saved test results{match && ' and changes from test #1'}</caption>
        <thead><tr><th scope="col">Saved</th><th scope="col">Test</th>
          <th scope="col">Download (Mbps)</th><th scope="col">Upload (Mbps)</th></tr></thead>
        <tbody>{records.map((r, index) => {
          const { values } = summary(r)
          return <tr key={r.id}>
            <th scope="row"><b>#{index + 1} · </b><time dateTime={r.savedAt}>{localTime(r.savedAt)}</time>
              {match && !index && <small>Baseline</small>}
              <small>{r.note || <code>{r.fileName}</code>}</small>
            </th>
            <td>{r.selfTest ? 'Local Self-Test' : r.path} · <code>{r.spec.address}:{r.spec.port}</code><br />
              {r.spec.protocol === 'udp' ? `UDP · ${r.spec.bitrate} Mbps target` : `TCP × ${r.spec.streams}`}
            </td>
            {['download', 'upload'].map(key => {
              const delta = values[key] - baseline[key]
              return <td key={key}><b>{format(values[key])}</b>
                {match && r !== records[0] && Number.isFinite(delta) && <div>{delta > 0 && '+'}{delta.toFixed(2)}</div>}
                {r.spec.protocol === 'udp' && r.results?.filter(row => row.direction === key).map(row =>
                  <small key={row.run}>Run {row.run} · {metric(row.lostPercent == null ? null : format(row.lostPercent), '%')} loss
                    {' · '}{metric(row.jitterMs?.toFixed(3), ' ms')} jitter</small>)}
              </td>
            })}
          </tr>
        })}</tbody>
      </table>
    </div>
  </section>
}

function Record({ record, toggle, checked, compared, compare, limit, disabled, action }) {
  const [open, setOpen] = useState(false)
  const { spec, savedAt, note, selfTest, id, fileName } = record
  const { values, complete } = summary(record)
  const phase = record.phase === 'complete' && !complete ? 'error' : record.phase
  const time = localTime(savedAt)
  return <div class="record">
    <div class="record-row" data-checked={checked}>
      <label class="compare-check"><input type="checkbox" aria-label={'Select ' + fileName} checked={checked}
        disabled={disabled} onChange={toggle} /></label>
      <div class="record-meta">
        <div class="record-identity">
          <time dateTime={savedAt}><span class="result-sr">Saved </span>{time}</time>
          <span class="record-protocol">{spec.protocol === 'udp' ? 'UDP' : 'TCP'}</span>
          <span class="result-state" data-phase={phase}><PhaseMark phase={phase} />{phases[phase]}</span>
          {selfTest && <span class="record-local">Self-test</span>}
        </div>
        <div class="record-speeds">
          {['download', 'upload'].map(key => <span key={key}>
            <span class="result-sr">{directions[key]}</span>
            <Icon name={key} /><b>{format(values[key])}</b> Mbps
          </span>)}
          <code>{spec.address}:{spec.port}</code>
        </div>
        {note && <p>{note}</p>}<code>{fileName}</code>
      </div>
      <div class="record-actions">
        <button class="advanced" aria-expanded={open} aria-controls={open ? 'detail-' + id : undefined} onClick={() => setOpen(!open)}>{open ? 'Close' : 'View'}</button>
        <button class="advanced" aria-label={'Compare ' + fileName} aria-pressed={compared}
          disabled={disabled || (!compared && limit)} onClick={compare}>{compared ? '✓ Compare' : 'Compare'}</button>
        <button class="advanced" disabled={disabled} onClick={() => action('reveal', id)}>Show in Finder</button>
        <button class="advanced danger" disabled={disabled} onClick={() => {
          if (confirm(`Move ${fileName} saved on ${time} to the Trash? Exported copies will be kept.`)) action('remove', id)
        }}>Delete</button>
      </div>
    </div>
    {open && <div class="record-detail" id={'detail-' + id}>
      <p>Started <time dateTime={record.startedAt}>{localTime(record.startedAt)}</time> · {spec.duration} s per direction · {spec.warmup} s warm-up</p>
      {record.error && <p role="alert">{record.error}</p>}
      <Display task={record} wifi={record.wifi} detail />
      <div class="record-exports">
        <button class="advanced" onClick={() => exportResult(record)}>Export JSON</button>
        <button class="advanced" disabled={!record.samples?.length && !record.wifiSamples?.length}
          onClick={() => exportSamples(record)}>Export CSV</button>
      </div>
    </div>}
  </div>
}

const emptySelection = { selected: new Set(), across: false }

export function History({ engine, refresh }) {
  const [{ records, next, trail, skipped }, setPage] = useState({ records: [], trail: [] })
  const [chosen, setChosen] = useState([])
  const [{ selected, across }, setSelection] = useState(emptySelection)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const work = useRef({ active: false, refresh: false })
  const count = records.filter(r => selected.has(r.id)).length
  const full = count > 0 && count === records.length
  const more = !!next || trail.length > 0

  function select(items, checked) {
    const ids = selectRecords(selected, items, checked)
    setSelection({ selected: ids, across: across && ids.size > 0 })
  }

  // A new test may finish while a delete is in flight. Serialize reads and
  // mutations so a late response cannot restore just-deleted rows.
  async function run(fn, preserveNotice = false) {
    const state = work.current
    if (state.active) return
    state.active = true
    setBusy(true)
    if (!preserveNotice) {
      setError('')
      setNotice('')
    }
    try {
      await fn()
    } catch (e) {
      setError(e.message)
    } finally {
      state.active = false
      setBusy(false)
      if (state.refresh) {
        state.refresh = false
        run(() => show([], true), true)
      }
    }
  }

  async function show(cursors, retainVisible = false) {
    const page = await historyPage(engine, cursors)
    setPage(page)
    setSelection(previous => {
      if (previous.across) return previous
      if (!retainVisible) return emptySelection
      const keep = page.records.filter(r => previous.selected.has(r.id))
      return { selected: new Set(keep.map(r => r.id)), across: false }
    })
  }

  useEffect(() => {
    if (work.current.active) work.current.refresh = true
    else run(() => show([]))
  }, [engine, refresh])

  function selectAll() {
    run(async () => {
      const ids = await allHistoryIDs(engine)
      setSelection({ selected: ids, across: ids.size > 0 })
    })
  }

  function action(name, id) {
    if (name === 'reveal') return run(() => engine.reveal(id))
    const ids = id ? new Set([id]) : new Set(selected)
    if (!ids.size) return
    if (!id && !confirm(`Move ${ids.size} selected test file${ids.size === 1 ? '' : 's'} ${across ? 'across pages' : 'on this page'} to the Trash? Exported copies will be kept.`)) return
    run(async () => {
      const { removed, failed } = await removeRecords(engine, ids)
      const keep = new Set([...selected].filter(item => !removed.has(item)))
      setSelection({ selected: keep, across: across && keep.size > 0 })
      setChosen(items => items.filter(item => !removed.has(item.id)))
      setPage(page => ({ ...page, records: page.records.filter(item => !removed.has(item.id)) }))
      setNotice(`Moved ${removed.size} of ${ids.size} to the Trash.`)
      if (failed.size) setError(`${failed.size} failed. Check file permissions and try again.`)
      await show(!id && across ? [] : trail, true)
    })
  }

  return <section class="history" aria-label="Test history">
    <div class="title">
      <h2>Test history</h2>
      <button class="advanced" disabled={busy} onClick={() => run(() => show([]))}>Refresh</button>
      {more && <nav aria-label="History pages">
        <button class="advanced" disabled={busy || !trail.length} onClick={() => run(() => show(trail.slice(0, -1)))}>Previous</button>
        <span aria-live="polite">Page {trail.length + 1}</span>
        <button class="advanced" disabled={busy || !next} onClick={() => run(() => show([...trail, next]))}>Next</button>
      </nav>}
    </div>
    {(records.length > 0 || more || selected.size > 0) && <div class="history-tools">
      <div>
        <label><input type="checkbox" disabled={busy || !records.length} checked={full}
          ref={node => { if (node) node.indeterminate = count > 0 && !full }}
          onChange={e => select(records, e.currentTarget.checked)} />Select page</label>
        {full && more && !across && <button class="advanced" disabled={busy} onClick={selectAll}>Select all pages</button>}
        {selected.size > 0 && <div class="selection-actions">
          <span role="status">{selected.size} selected {across ? 'across pages' : 'on this page'}</span>
          <button class="advanced danger" disabled={busy} onClick={() => action('remove')}>Delete selected ({selected.size})</button>
          <button class="advanced" disabled={busy} onClick={() => setSelection(emptySelection)}>Clear selection</button>
        </div>}
        {!!chosen.length && <button class="advanced clear-comparison" onClick={() => setChosen([])}>Clear comparison ({chosen.length})</button>}
      </div>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    {skipped > 0 && <Warning>Skipped {skipped} unreadable files.</Warning>}
    {chosen.length > 1 && <Compare records={chosen} />}
    {!records.length && !error && <p class="history-empty" role="status">{busy ? 'Loading…' : more ? 'No readable tests on this page.' : 'No saved tests yet.'}</p>}
    {records.map(record => {
      const compared = chosen.some(r => r.id === record.id)
      return <Record key={record.id} record={record} action={action} checked={selected.has(record.id)}
        disabled={busy} toggle={e => select([record], e.currentTarget.checked)}
        compared={compared} limit={chosen.length >= 4}
        compare={() => setChosen(compared ? chosen.filter(r => r.id !== record.id) : [...chosen, record])} />
    })}
  </section>
}
