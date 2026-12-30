/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { active, comparable, localTime, receiverRow, summary, validRecord } from './native.js'
import { directions } from './settings.js'
import { Icon, format } from './display.jsx'
import { ComparisonChart, SpeedChart } from './chart.jsx'

const phases = {
  idle: 'Ready', latency: 'Measuring idle latency', starting: 'Connecting…',
  warmup: 'Warming up', pause: 'Between runs', cancelled: 'Cancelled', error: 'Incomplete', complete: 'Complete',
}

export function describe(spec) {
  const protocol = spec.protocol === 'udp' ? `UDP · ${spec.bitrate} Mbps target` :
    `TCP · ${spec.streams} stream${spec.streams === 1 ? '' : 's'}`
  return `${directions[spec.direction]} · ${protocol}`
}

function metric(value, unit) {
  return value == null ? '—' : value + (unit ?? '')
}

export function Radio({ wifi }) {
  const fields = [
    ['PHY', wifi?.phy], ['Band', wifi?.band], ['Channel', wifi?.channel], ['Width', wifi?.width, ' MHz'],
    ['RSSI', wifi?.rssi, ' dBm'], ['Noise', wifi?.noise, ' dBm'], ['SNR', wifi?.snr, ' dB'], ['Tx link', wifi?.txRate, ' Mbps'],
  ]
  return <section class="radio" aria-label="Wi-Fi details">
    {fields.map(([label, value, unit]) => <div key={label}>{label}<b>{metric(value, unit)}</b></div>)}
  </section>
}

export function exportResult(record) {
  if (!confirm('The file includes network addresses and your note. Download a JSON copy?')) return
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }))
  link.download = record.fileName || 'WiFi-Test-' + record.id + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function Latency({ task }) {
  if (!task.spec.latency) return null
  const values = task.results?.filter(r => r.run === task.run) ?? []
  const ms = v => task.pathChanged || !Number.isFinite(v) ? '—' : format(v) + ' ms'
  return <div class="rtt">
    <span>Idle RTT <b>{ms(task.idleMs)}</b></span>
    <span>Loaded RTT{task.spec.runs > 1 && task.run ? ' · Run ' + task.run : ''} <b>
      {task.spec.direction !== 'upload' && '↓ ' + ms(values.find(r => r.direction === 'download')?.loadedMs)}
      {' '}{task.spec.direction !== 'download' && '↑ ' + ms(values.find(r => r.direction === 'upload')?.loadedMs)}
    </b></span>
  </div>
}

function ResultTable({ task }) {
  const udp = task.spec.protocol === 'udp'
  if (!task.results?.length) return null
  return <div class="table-scroll">
    <table>
      <caption>Receiver results{udp && ' · ' + task.spec.bitrate + ' Mbps target'}</caption>
      <thead><tr><th>Run</th><th>Mbps</th>{task.spec.latency && <th>RTT (ms)</th>}
        {udp && <><th>Lost / total</th><th>Jitter (ms)</th></>}</tr></thead>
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

export function Display({ task, offline, wifi, detail = false }) {
  const { phase, run, direction, elapsed, mbps, spec } = task
  const { values, complete } = summary(task)
  const reading = complete ? values : receiverRow(task, run || 1)
  const live = !offline && phase === 'running'
  const status = offline ? 'Disconnected' : live ? (direction === 'download' ? 'Downloading' : 'Uploading')
    : complete ? 'Receiver throughput' + (spec.runs > 1 ? ' · Median of 3 runs' : '')
    : phase === 'complete' ? 'Incomplete' : phases[phase]
  return <div class="measurements">
    <div class="progress">
      <span role="status">{status}</span>
      {!offline && active(phase) && <>
        {' · Run '}{run || 1} of {spec.runs}
        {live && <><progress aria-label="Direction progress" value={elapsed ?? 0} max={spec.duration} />
          {Math.floor(elapsed ?? 0)} / {spec.duration} s</>}
        {phase === 'pause' && ' · 5 s pause'}
        {phase === 'warmup' && direction && ' · ' + directions[direction]}
      </>}
      {phase === 'complete' && !complete && <span role="alert">Missing receiver results. Try again.</span>}
    </div>
    <dl>
      {['download', 'upload'].map(key => <div key={key} class={key}>
        <dt><Icon name={key} />{directions[key]}</dt>
        <dd>{format(reading[key] ?? (live && direction === key ? mbps : null))}<small>Mbps</small></dd>
      </div>)}
    </dl>
    <SpeedChart spec={spec} samples={task.samples} run={run} native />
    <Latency task={task} />
    {task.pathChanged && <p class="warning">Network path changed. Latency and comparisons are unavailable.</p>}
    {task.spec.latency && complete && !task.pathChanged && (task.idleMs == null || task.results.some(r => r.loadedMs == null)) &&
      <p>— indicates unavailable RTT. Check whether the server allows ping.</p>}
    {(detail || spec.protocol === 'udp' || spec.runs > 1) && <ResultTable task={task} />}
    {(wifi || task.path === 'Wi-Fi') && <Radio wifi={wifi} />}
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
    <div class="table-scroll">
      <table>
        <thead><tr><th>Saved</th><th>Test</th><th>Download (Mbps)</th><th>Upload (Mbps)</th></tr></thead>
        <tbody>{records.map((r, index) => {
          const { values } = summary(r)
          return <tr key={r.id}>
            <th scope="row">{match && <b>#{index + 1} · </b>}{localTime(r.savedAt)}<br />{r.note || r.fileName}</th>
            <td>{r.path} · {r.spec.address}:{r.spec.port}<br />{describe(r.spec)}</td>
            {['download', 'upload'].map(key => {
              const delta = values[key] - baseline[key]
              return <td key={key}>{format(values[key])}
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

function Record({ record, toggle, checked, limit, disabled, action }) {
  const [open, setOpen] = useState(false)
  const { spec, savedAt, note, selfTest, id, fileName } = record
  const { values } = summary(record)
  const time = localTime(savedAt)
  return <div class="record">
    <div class="record-row">
      <label class="compare-check"><input type="checkbox" aria-label={'Compare ' + fileName} checked={checked}
        disabled={!checked && limit} onChange={toggle} /></label>
      <div class="record-meta">
        <b>{time} · {spec.protocol === 'udp' ? 'UDP' : 'TCP'} · {phases[record.phase]}</b>
        <p>{selfTest && 'Self-test · '}{spec.address}:{spec.port} · ↓ {format(values.download)}　↑ {format(values.upload)} Mbps</p>
        <p>{note}</p><code>{fileName}</code>
      </div>
      <div class="record-actions">
        <button class="advanced" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Close' : 'View'}</button>
        <button class="advanced" disabled={disabled} onClick={() => action('reveal', id)}>Show in Finder</button>
        <button class="advanced danger" disabled={disabled} onClick={() => {
          if (confirm(`Move ${fileName} saved on ${time} to the Trash? Exported copies will be kept.`)) action('remove', id)
        }}>Delete</button>
      </div>
    </div>
    {open && <div class="record-detail">
      <p>Started {localTime(record.startedAt)} · Saved {time} · {record.path}</p>
      <p>{describe(spec)} · {spec.duration} s each · {spec.warmup} s warm-up</p>
      {record.error && <p role="alert">{record.error}</p>}
      <Display task={record} wifi={record.wifi} detail />
      <button class="advanced" onClick={() => exportResult(record)}>Export JSON</button>
    </div>}
  </div>
}

export function History({ engine, refresh }) {
  const [records, setRecords] = useState([])
  const [selected, setSelected] = useState([])
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [skipped, setSkipped] = useState(0)
  const generation = useRef(0)
  async function load(before) {
    const current = ++generation.current
    setBusy(true)
    setError('')
    try {
      const page = await engine.history(before)
      if (generation.current !== current) return
      const items = (page.records ?? []).filter(validRecord)
      setRecords(previous => before ? previous.concat(items) : items)
      if (!before) setSelected(ids => ids.filter(id => items.some(r => r.id === id)))
      setNext(page.next)
      setSkipped((page.skipped ?? 0) + (page.records?.length ?? 0) - items.length)
    } catch (e) {
      if (generation.current === current) setError(e.message)
    } finally {
      if (generation.current === current) setBusy(false)
    }
  }
  useEffect(() => {
    load()
    return () => { generation.current++ }
  }, [engine, refresh])
  async function action(name, id) {
    setBusy(true)
    setError('')
    try {
      await engine[name](id)
      if (name === 'remove') {
        setRecords(items => items.filter(r => r.id !== id))
        setSelected(ids => ids.filter(item => item !== id))
        if (id === next) await load()
      }
    } catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  const chosen = selected.map(id => records.find(r => r.id === id)).filter(Boolean)
  return <section class="history">
    <div class="title">
      <h2>Test history</h2>
      <button class="advanced" disabled={busy} onClick={() => load()}>Refresh</button>
    </div>
    <p>Each test is saved on this Mac as a JSON file. Select 2–4 to compare.</p>
    {error && <p role="alert">{error}</p>}
    {skipped > 0 && <p class="warning">Skipped {skipped} unreadable files.</p>}
    {chosen.length > 1 && <Compare records={chosen} />}
    {!records.length && !error && <p>{busy ? 'Loading…' : 'No saved tests yet.'}</p>}
    {records.map(record => <Record key={record.id} record={record} action={action} checked={selected.includes(record.id)}
      disabled={busy} limit={selected.length >= 4} toggle={() => setSelected(ids => ids.includes(record.id)
        ? ids.filter(id => id !== record.id) : [...ids, record.id])} />)}
    {next && <button class="advanced" disabled={busy} onClick={() => load(next)}>Load older</button>}
  </section>
}
