/** @jsxImportSource preact */
import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { gaugeMax } from './gauge.js'
import logo from './wifi.svg'
import './style.css'

const icons = {
  download: 'M12 3v14m-6-6 6 6 6-6M5 21h14',
  upload: 'M12 17V3m-6 6 6-6 6 6M5 21h14',
  latency: 'M2 12h4l4-9 4 18 4-9h4',
  jitter: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  server: 'M3 4h18v6H3zM3 14h18v6H3zM7 7h1m-1 10h1',
  play: 'M6 4v16l14-8Z',
  cancel: 'M5 5h14v14H5Z',
  retry: 'M4 5v6h6M4 11a8.3 8.3 0 1 1 1.8 6',
}

function Icon({ name }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill={['play', 'cancel'].includes(name) ? 'currentColor' : 'none'}
    stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <path d={icons[name]} />
  </svg>
}

const labels = { download: 'Download', upload: 'Upload', latency: 'Latency', jitter: 'Jitter' }
const phases = { idle: 'Ready', latency: 'Testing latency', download: 'Downloading', upload: 'Uploading',
  complete: 'Download · Complete', error: 'Incomplete', cancelled: 'Cancelled' }

function format(value) {
  if (value == null) return '—'
  return value.toFixed(value >= 1000 ? 0 : value >= 10 ? 1 : 2)
}

function Gauge({ phase, speed, max = 1000 }) {
  const reading = format(speed ?? 0)
  const fraction = Number(reading) / max
  const arc = 'M 52.92 293.34 A 160 160 0 1 1 347.08 293.34'
  return <section class="dial" aria-label="Speed test">
    <svg viewBox="-14 0 428 322" role="meter" aria-label="Throughput in Mbps"
      aria-valuemin="0" aria-valuemax={max} aria-valuenow={reading}>
      <defs>
        <linearGradient id="spectrum">
          <stop stop-color="#14caca" /><stop offset=".48" stop-color="#3575ff" /><stop offset="1" stop-color="#8951ed" />
        </linearGradient>
      </defs>
      <g fill="none" stroke-linecap="round" stroke-width="13">
        <path d={arc} stroke="#e8edfb" />
        <path d={arc} stroke="url(#spectrum)" pathLength="1" stroke-dasharray={`${fraction} 1`}
          stroke-dashoffset="0" opacity={fraction === 0 ? 0 : 1} />
      </g>
      {[0, 1, 2, 3, 4].map(i => {
        const angle = (i - 2) * 56.4 * Math.PI / 180
        return <text key={i} x={200 + 191 * Math.sin(angle)} y={230 - 191 * Math.cos(angle)}
          text-anchor="middle" dominant-baseline="central">{i * max / 4}</text>
      })}
      {Array.from({ length: 61 }, (_, i) => <path key={i}
        transform={`rotate(${(i - 30) * 3.76} 200 230)`} d={i % 5 ? 'M200 90v5' : 'M200 90v10'}
        stroke={i % 5 ? '#cad4eb' : '#8d9dc2'} stroke-width="2" stroke-linecap="round" />)}
    </svg>
    <div class="readout">
      <span class="status" role="status">{phases[phase]}</span>
      <strong class={speed >= 100 ? 'compact' : ''}>{reading}</strong>
      <span>Mbps</span>
    </div>
  </section>
}

function App() {
  const [state, setState] = useState({ phase: 'idle' })
  const worker = useRef(null)
  const { phase, results = {}, message, progress } = state
  const running = ['latency', 'download', 'upload'].includes(phase)
  const speed = phase === 'complete' ? results.download : state.speed

  function stop(next) {
    worker.current?.terminate()
    worker.current = null
    setState(next)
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
    const failure = { phase: 'error', message: 'Cannot run the test. Reload in an up-to-date browser.' }
    try {
      const current = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
      worker.current = current
      setState({ phase: 'latency', progress: 0 })
      current.onerror = current.onmessageerror = () => {
        if (current === worker.current) stop(failure)
      }
      let max = gaugeMax()
      current.onmessage = ({ data }) => {
        if (current !== worker.current) return
        if (data.phase === 'error') return stop(data)
        max = gaugeMax(max, data.speed, data.results.download, data.results.upload)
        const next = { ...data, max }
        if (data.phase === 'complete') stop(next)
        else setState(next)
      }
    } catch {
      stop(failure)
    }
  }

  const action = running ? 'Cancel' : phase === 'idle' ? 'Start' : phase === 'complete' ? 'Test again' : 'Retry'
  return <>
    <header>
      <h1><img src={logo} width="40" height="40" alt="" />WiFi Test</h1>
      <div class="server"><Icon name="server" />{location.host}</div>
    </header>
    <article>
      <Gauge phase={phase} max={state.max} speed={speed} />
      <button onClick={running ? () => stop({ phase: 'cancelled' }) : start}>
        <Icon name={running ? 'cancel' : phase === 'idle' ? 'play' : 'retry'} />{action}
      </button>
      {running && phase !== 'latency' && <div class="timing">
        {progress ? <>{labels[phase]} progress <progress value={progress} max="1" aria-label={labels[phase] + ' progress'} /> {Math.floor(progress * 100)}%</> : 'Warming up…'}
      </div>}
      {message && <p role="alert">{message}</p>}
      <dl>
        {Object.entries(labels).map(([name, label]) => <div key={name} class={name}>
          <dt><Icon name={name} />{label}</dt>
          <dd>{format(name === phase ? state.speed : results[name])}
            <small>{name === 'download' || name === 'upload' ? 'Mbps' : 'ms'}</small>
          </dd>
        </div>)}
      </dl>
    </article>
    <footer>
      <p>Keep this tab visible. A test can use several gigabytes of data.</p>
      <p>Speeds are measured to your local server. Jitter is HTTP round-trip time variation.</p>
    </footer>
  </>
}

render(<App />, document.querySelector('main'))
