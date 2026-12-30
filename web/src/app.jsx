/** @jsxImportSource preact */
import { render } from 'preact'
import './style.css'
import { useEffect, useRef, useState } from 'preact/hooks'
import { SpeedChart } from './chart.jsx'
import { Icon, format } from './display.jsx'
import { Advanced } from './advanced.jsx'
import { defaults } from './settings.js'
import { medians } from './measure.js'
import { AppHeader } from './header.jsx'
import './quick.css'

const labels = { download: 'Download', upload: 'Upload', latency: 'Latency', jitter: 'Jitter' }
const phases = { idle: 'Ready', latency: 'Testing latency', download: 'Downloading', upload: 'Uploading',
  pause: 'Paused', complete: 'Complete', error: 'Incomplete', cancelled: 'Cancelled' }

function Timing({ state, settings }) {
  const [time, setTime] = useState(() => performance.timeOrigin + performance.now())
  useEffect(() => {
    const timer = setInterval(() => setTime(performance.timeOrigin + performance.now()), 100)
    return () => clearInterval(timer)
  }, [])
  const { phase, measuredAt, until, run } = state
  const progress = Math.min(1, Math.max(0, (time - measuredAt) / (settings.duration * 1000)))
  if (phase === 'pause') {
    const remaining = Math.max(0, Math.min(settings.pause, Math.ceil((until - time) / 1000)))
    return <div class="timing">Run {run + 1} of {settings.runs} in {remaining} s</div>
  }
  return <div class="timing">
    {settings.runs > 1 && <span>Run {run} of {settings.runs}</span>}
    {phase !== 'latency' && (measuredAt == null ? (settings.warmup ? 'Warming up…' : 'Starting…')
      : <><progress value={progress} max="1" aria-label={labels[phase] + ' progress'} /> {Math.floor(progress * 100)}%</>)}
  </div>
}

function History({ rows }) {
  return <div class="table-scroll" role="region" tabIndex="0" aria-label="Completed runs"><table>
    <caption>Completed runs</caption>
    <thead><tr><th>Run</th>{Object.entries(labels).map(([key, label]) =>
      <th key={key}>{label}<br />{key === 'download' || key === 'upload' ? 'Mbps' : 'ms'}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}><th scope="row">{i + 1}</th>
      {Object.keys(labels).map(key => <td key={key}>{format(row[key])}</td>)}</tr>)}</tbody>
  </table></div>
}

function App() {
  const [settings, setSettings] = useState(defaults)
  const [samples, setSamples] = useState([])
  const [editing, setEditing] = useState(false)
  const [state, setState] = useState({ phase: 'idle' })
  const worker = useRef(null)
  const advanced = useRef(null)
  const { phase, results = {}, message, rows = [] } = state
  const running = ['latency', 'download', 'upload', 'pause'].includes(phase)
  const summary = !running && settings.runs > 1 && rows.length > 0
  const speed = ['complete', 'pause'].includes(phase) ? results.download ?? results.upload : state.speed ?? state.interval?.mbps
  const status = phase === 'complete'
    ? (results.download == null ? 'Upload' : 'Download') + (summary ? ' · Median' : ' · Complete')
    : phases[phase]

  function stop(next) {
    worker.current?.terminate()
    worker.current = null
    setState(previous => next.phase === 'complete' ? next :
      { ...next, rows: previous.rows, results: medians(previous.rows ?? []) })
  }

  useEffect(() => {
    function interrupt() {
      if (worker.current) stop({ phase: 'error', message: 'Test interrupted. Keep this tab visible and try again.' })
    }
    function check() { if (document.hidden) interrupt() }
    document.addEventListener('visibilitychange', check)
    window.addEventListener('pagehide', interrupt)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('pagehide', interrupt)
      worker.current?.terminate()
    }
  }, [])

  function start() {
    if (worker.current || document.hidden) return
    setSamples([])
    const failure = { phase: 'error', message: 'Cannot run the test. Reload in an up-to-date browser.' }
    try {
      const current = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
      worker.current = current
      setState({ phase: 'latency', run: 1, rows: [] })
      current.onerror = current.onmessageerror = () => {
        if (current === worker.current) stop(failure)
      }
      current.onmessage = ({ data }) => {
        if (current !== worker.current) return
        if (data.interval) setSamples(prev => [...prev, {
          run: data.run, direction: data.phase, mbps: data.speed, ...data.interval,
        }])
        if (data.phase === 'error' || data.phase === 'complete') stop(data)
        else setState(data)
      }
      current.postMessage(Object.freeze({ ...settings }))
    } catch {
      stop(failure)
    }
  }

  const action = running ? 'Cancel' : phase === 'idle' ? 'Start' : phase === 'complete' ? 'Test again' : 'Retry'
  return <>
    <AppHeader>
      <div class="server"><Icon name="server" />{location.host}</div>
      <button ref={advanced} class="advanced" disabled={running} aria-haspopup="dialog" onClick={() => setEditing(true)}>
        <Icon name="settings" />Advanced
      </button>
    </AppHeader>
    {editing && <Advanced settings={settings} close={() => { setEditing(false); advanced.current?.focus() }} apply={next => {
      setSettings(next)
      if (next !== settings) { setState({ phase: 'idle' }); setSamples([]) }
    }} />}
    <article class="quick-panel">
      <div class="quick-speed" data-phase={phase}>
        <span role="status">{status}</span>
        <div class="quick-reading"><span>{format(speed)}</span><small>Mbps</small></div>
      </div>
      <SpeedChart spec={settings} samples={samples} run={state.run} />
      <button class={running ? 'quick-action' : 'quick-action primary'} onClick={running ? () => stop({ phase: 'cancelled' }) : start}>
        <Icon name={running ? 'cancel' : phase === 'idle' ? 'play' : 'retry'} />{action}
      </button>
      <div class="quick-feedback">
        {running && <Timing state={state} settings={settings} />}
        {message && <p role="alert">{message}</p>}
        {summary && <div class="timing">Median of {rows.length} completed {rows.length === 1 ? 'run' : 'runs'}</div>}
      </div>
      <dl>
        {Object.entries(labels).map(([name, label]) => <div key={name} class={name}>
          <dt><Icon name={name} />{label}</dt>
          <dd>{format(name === phase ? state.speed : results[name])}
            <small>{name === 'download' || name === 'upload' ? 'Mbps' : 'ms'}</small>
          </dd>
        </div>)}
      </dl>
      {settings.runs > 1 && rows.length > 0 && <History rows={rows} />}
    </article>
  </>
}

const root = document.querySelector('main')
if (location.pathname === '/native') {
  root.textContent = 'Opening WiFi Test…'
  import('./native.jsx').then(({ Native }) => {
    root.textContent = ''
    render(<Native />, root)
  }).catch(() => { root.textContent = 'Cannot open native controls. Reopen WiFi Test from the Mac app.' })
} else {
  root.classList.add('quick')
  render(<App />, root)
}
