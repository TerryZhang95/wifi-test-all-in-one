/** @jsxImportSource preact */
import { render } from 'preact'
import './style.css'
import { t, messageText } from './i18n.js'
import { useEffect, useRef, useState } from 'preact/hooks'
import { SpeedChart } from './chart.jsx'
import { Icon, format } from './display.jsx'
import { Advanced } from './advanced.jsx'
import { defaults, directions } from './settings.js'
import { medians } from './measure.js'
import { AppHeader } from './header.jsx'
import './quick.css'
import { installWebViewSupport } from './webview.js'

if (import.meta.env.VITE_ANDROID_WEBVIEW === '1') installWebViewSupport(window)

function labels() {
  return { download: directions.download, upload: directions.upload, latency: t('Latency', '延迟'), jitter: t('Jitter', '抖动') }
}

function quickStatus(phase, results, summary) {
  if (phase === 'complete') {
    const direction = results.download == null ? directions.upload : directions.download
    return direction + (summary ? t(' · Median', ' · 中位数') : t(' · Complete', ' · 已完成'))
  }
  return {
    idle: t('Ready', '就绪'), latency: t('Testing latency', '正在测量延迟'),
    download: t('Downloading', '正在下载'), upload: t('Uploading', '正在上传'),
    pause: t('Paused', '轮间暂停'), error: t('Incomplete', '未完成'), cancelled: t('Cancelled', '已取消'),
  }[phase]
}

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
    return <div class="timing">{t(`Run ${run + 1} of ${settings.runs} in ${remaining} s`, `${remaining} 秒后开始第 ${run + 1} 轮，共 ${settings.runs} 轮`)}</div>
  }
  return <div class="timing">
    {settings.runs > 1 && <span>{t(`Run ${run} of ${settings.runs}`, `第 ${run} 轮，共 ${settings.runs} 轮`)}</span>}
    {phase !== 'latency' && (measuredAt == null ? (settings.warmup ? t('Warming up…', '正在预热…') : t('Starting…', '正在启动…'))
      : <><progress value={progress} max="1" aria-label={labels()[phase] + t(' progress', '进度')} /> {Math.floor(progress * 100)}%</>)}
  </div>
}

function History({ rows }) {
  return <div class="table-scroll" role="region" tabIndex="0" aria-label={t('Completed runs', '已完成的轮次')}><table>
    <caption>{t('Completed runs', '已完成的轮次')}</caption>
    <thead><tr><th>{t('Run', '轮次')}</th>{Object.entries(labels()).map(([key, label]) =>
      <th key={key}>{label}<br />{key === 'download' || key === 'upload' ? 'Mbps' : 'ms'}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}><th scope="row">{i + 1}</th>
      {Object.keys(labels()).map(key => <td key={key}>{format(row[key])}</td>)}</tr>)}</tbody>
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
  const status = quickStatus(phase, results, summary)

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

  const action = running ? t('Cancel', '取消') : phase === 'idle' ? t('Start', '开始测试')
    : phase === 'complete' ? t('Test again', '重新测试') : t('Retry', '重试')
  return <>
    <AppHeader>
      <div class="server"><Icon name="server" />{location.host}</div>
      <button ref={advanced} class="advanced" disabled={running} aria-haspopup="dialog" onClick={() => setEditing(true)}>
        <Icon name="settings" />{t('Advanced', '高级设置')}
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
        {message && <p role="alert">{messageText(message)}</p>}
        {summary && <div class="timing">{t(`Median of ${rows.length} completed ${rows.length === 1 ? 'run' : 'runs'}`, `已完成 ${rows.length} 轮的中位数`)}</div>}
      </div>
      <dl>
        {Object.entries(labels()).map(([name, label]) => <div key={name} class={name}>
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
// Render the same root component so Preact retains test workers, drafts,
// selected records and in-flight requests while switching language.
function mount(Component) {
  root.textContent = ''
  const draw = () => render(<Component />, root)
  window.addEventListener('wifi-test-language', draw)
  draw()
}
if (location.pathname === '/native') {
  root.textContent = t('Opening WiFi Test…', '正在打开 WiFi Test…')
  import('./native.jsx').then(({ Native }) => mount(Native)).catch(() => {
    root.textContent = t('Cannot open native controls. Reopen WiFi Test from the app.', '无法打开控制面板，请从应用重新打开 WiFi Test。')
  })
} else {
  root.classList.add('quick')
  mount(App)
}
