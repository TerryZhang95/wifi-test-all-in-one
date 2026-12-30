/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { Gauge, Icon, format } from './display.jsx'
import { directions, estimate } from './settings.js'
import { active, defaults, localAddress, localControl, observe, receiverRow, selfTest, summary, validAddress, validPort } from './native.js'
import logo from './wifi.svg'
import './native.css'

const phases = {
  idle: 'Ready', starting: 'Connecting…', listening: 'Waiting for a connection', connected: 'Connected',
  warmup: 'Warming up', pause: 'Between runs', cancelled: 'Cancelled', error: 'Incomplete', complete: 'Complete',
}
const options = {
  direction: ['Direction', Object.keys(directions)], streams: ['TCP streams', [1, 3]],
  duration: ['Duration per direction', [5, 10, 30]], warmup: ['Warm-up per direction', [0, 1]], runs: ['Runs', [1, 3]],
}

function read(key, fallback, persistent = false) {
  try {
    return JSON.parse((persistent ? localStorage : sessionStorage).getItem(key)) ?? fallback
  } catch { return fallback }
}

function save(key, value, persistent = false) {
  try {
    (persistent ? localStorage : sessionStorage).setItem(key, JSON.stringify(value))
  } catch { /* Private browsing may disable storage. Keep the live result available. */ }
}

function describe(spec) {
  return `${directions[spec.direction]} · ${spec.streams} TCP stream${spec.streams === 1 ? '' : 's'}`
}

function Settings({ value, apply, close }) {
  const dialog = useRef()
  const [draft, setDraft] = useState(value)
  useEffect(() => { dialog.current.showModal() }, [])
  return <dialog ref={dialog} onClose={close} aria-labelledby="settings-title">
    <form onSubmit={e => { e.preventDefault(); apply(draft); dialog.current.close() }}>
      <div class="heading">
        <h2 id="settings-title">Test settings</h2>
        <button type="button" class="restore" onClick={() => setDraft(defaults)}>Restore defaults</button>
      </div>
      <div class="fields">
        {Object.entries(options).map(([name, [label, choices]]) =>
          <label key={name}>{label}
            <select name={name} value={draft[name]} onChange={e =>
              setDraft({ ...draft, [name]: name === 'direction' ? e.target.value : Number(e.target.value) })}>
              {choices.map(v => <option key={v} value={v}>{directions[v] ?? (['duration', 'warmup'].includes(name) ? v + ' s' : v)}</option>)}
            </select>
          </label>)}
        {draft.runs > 1 && <p>Includes a 5 s pause between runs. Results show the median for each direction.</p>}
      </div>
      <div class="actions">
        <output>About {estimate({ ...draft, pause: 5 })} s</output>
        <button type="button" onClick={() => dialog.current.close()}>Cancel</button>
        <button>Apply</button>
      </div>
    </form>
  </dialog>
}

function exportResult(record) {
  if (!confirm('The JSON file includes network addresses and your location note. Download it?')) return
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' }))
  link.download = 'WiFi-Test-' + record.savedAt.replaceAll(':', '-') + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function History({ records }) {
  return <section class="history">
    <h2>Recent tests</h2>
    <p>Up to 20 results in this tab. A different control port has separate history.</p>
    {records.map(record => {
      const { spec, savedAt, note, self, id } = record
      const { values, rows } = summary(record)
      return <details key={id}>
        <summary>
          {self && 'Self-test · '}{note && note + ' · '}{spec.address}:{spec.port}
          <span>↓ {format(values.download)}　↑ {format(values.upload)} Mbps</span>
        </summary>
        <p>{new Date(savedAt).toLocaleString()} · {describe(spec)} · {spec.duration} s each · {spec.warmup} s warm-up</p>
        <table>
          <thead><tr><th>Run</th><th>Download (Mbps)</th><th>Upload (Mbps)</th></tr></thead>
          <tbody>{rows.map(({ download, upload }, i) =>
            <tr key={i}><th scope="row">{i + 1}</th><td>{format(download)}</td><td>{format(upload)}</td></tr>)}</tbody>
        </table>
        <button class="advanced" onClick={() => exportResult(record)}>Export JSON</button>
      </details>
    })}
  </section>
}

function Display({ task, offline }) {
  const { phase, run, direction, elapsed, mbps, spec } = task
  const { values, complete } = summary(task)
  const reading = complete ? values : active(phase) ? receiverRow(task, run || 1) : {}
  const live = !offline && phase === 'running'
  const speed = live ? mbps : complete ? values.download ?? values.upload : null
  const status = offline ? 'Disconnected' : live ? (direction === 'download' ? 'Downloading' : 'Uploading')
    : complete ? (values.download == null ? 'Upload' : 'Download') + (spec.runs > 1 ? ' · Median' : ' · Complete')
    : phase === 'complete' ? 'Incomplete' : phases[phase]
  return <div class="measurements">
    <Gauge status={status} speed={speed} missing={phase !== 'idle' && speed == null} />
    <div class="progress">
      {!offline && active(phase) && <>
        Run {run || 1} of {spec.runs}
        {live && <><progress aria-label="Direction progress" value={elapsed ?? 0} max={spec.duration} />
          {Math.floor(elapsed ?? 0)} / {spec.duration} s</>}
        {phase === 'pause' && ' · 5 s pause'}
        {phase === 'warmup' && direction && ' · ' + directions[direction]}
      </>}
      {complete && 'Receiver throughput' + (spec.runs > 1 ? ' · Median of 3 runs' : '')}
      {phase === 'complete' && !complete && <span role="alert">Missing receiver results. Try again.</span>}
    </div>
    <dl>
      {['download', 'upload'].map(key => <div key={key} class={key}>
        <dt><Icon name={key} />{directions[key]}</dt>
        <dd>{format(reading[key] ?? (live && direction === key ? mbps : null))}<small>Mbps</small></dd>
      </div>)}
    </dl>
  </div>
}

function ServerStatus({ task, address, port, offline }) {
  const [message, setMessage] = useState('')
  const open = !offline && ['listening', 'connected'].includes(task.phase)
  const endpoint = address + ':' + port
  async function copy() {
    try {
      await navigator.clipboard.writeText(endpoint)
      setMessage('Copied')
    } catch { setMessage('Select the address and press ⌘C.') }
  }
  return <div class="listener">
    <div class={open ? 'signal open' : 'signal'}><Icon name="server" /></div>
    <h2 role="status">{offline ? 'Disconnected' : task.phase === 'starting' ? 'Starting server…' :
      task.phase === 'complete' ? 'Server stopped after 10 minutes of inactivity' :
      task.phase === 'cancelled' ? 'Server stopped' : task.phase === 'idle' ? 'Ready to listen' : phases[task.phase]}</h2>
    {open && task.peer && <p>Client · {task.peer}</p>}
    {open ? <>
      <code>{endpoint}</code>
      <button class="advanced" onClick={copy}>Copy address</button>
      <p role="status">{message}</p>
    </> : <p>Start the server, then enter its address on the Mac you want to test.</p>}
  </div>
}

export function Native({ engine }) {
  const adapter = useRef()
  const [{ info, current, pending, offline, error }, setConnection] = useState({ pending: true })
  const [server, setServer] = useState(false)
  const [client, setClient] = useState(() => read('lastPeer', { address: '', port: 5201 }, true))
  const [host, setHost] = useState({ port: 5201 })
  const [settings, setSettings] = useState(defaults)
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')
  const startingNote = useRef(null)
  const [records, setRecords] = useState(() => read('nativeHistory', []))
  const [invalid, setInvalid] = useState('')
  const [modified, setModified] = useState(false)
  const [notice, setNotice] = useState('')
  const addresses = info?.addresses ?? []
  const running = current && active(current.phase)
  const locked = pending || offline || running
  const target = server ? host : client
  const { address = '', port } = target
  const task = !modified && !(pending && !running) && current?.spec?.role === (server ? 'server' : 'client')
    ? current : { phase: 'idle', spec: settings }
  const self = task.spec.role === 'client' ? selfTest(task, addresses) : localAddress(address, addresses, server)

  useEffect(() => {
    const control = observe(engine ?? localControl(), setConnection)
    adapter.current = control
    function resume() { if (!document.hidden) control.resume() }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
      control.close()
    }
  }, [engine])
  useEffect(() => {
    if (!info || running) return
    const first = addresses.find(a => !a.address.startsWith('127.')) ?? addresses[0]
    if (host.address === undefined && first) setHost({ ...host, address: first.address })
    else if (host.address && !addresses.some(a => a.address === host.address)) {
      setHost({ ...host, address: '' })
      if (server) setInvalid('The network address changed. Choose an interface again.')
    }
  }, [info, running])
  useEffect(() => {
    if (!current?.spec?.role || !current.id) return
    setNotice('')
    const { address, port, role, ...params } = current.spec
    setModified(false)
    setInvalid('')
    setEditing(false)
    setServer(role === 'server')
    if (role === 'server') setHost({ address, port })
    else {
      setClient({ address, port })
      setSettings({ ...defaults, ...params })
      const saved = read('nativeNote', {})
      const location = startingNote.current ?? (saved.id === current.id ? saved.note : '')
      startingNote.current = null
      save('nativeNote', { id: current.id, note: location })
      setNote(location)
    }
  }, [current?.id])
  useEffect(() => {
    if (error && !offline) {
      startingNote.current = null
      setNotice(error)
    }
  }, [error, offline])
  useEffect(() => {
    if (!current?.id || current.spec?.role !== 'client' || current.phase !== 'complete' || !summary(current).complete) return
    const { address, port } = current.spec
    save('lastPeer', { address, port }, true)
    if (records.some(record => record.id === current.id)) return
    const saved = read('nativeNote', {})
    const record = {
      ...current, savedAt: new Date().toISOString(), note: saved.id === current.id ? saved.note : '',
      self: selfTest(current, addresses), version: info.version, revision: info.revision, engineVersion: info.engineVersion,
    }
    const next = [record, ...records].slice(0, 20)
    setRecords(next)
    save('nativeHistory', next)
  }, [current?.id, current?.phase])

  function change() {
    setNotice('')
    setModified(true)
    setInvalid('')
  }
  function update(values) {
    change()
    const commit = server ? setHost : setClient
    commit({ ...target, ...values })
  }
  function start(e) {
    e.preventDefault()
    if (locked) return
    if (server && !addresses.some(a => a.address === address)) return setInvalid('Choose a network interface.')
    if (!validAddress(address)) return setInvalid('Enter the server’s local IPv4 address.')
    if (!validPort(port)) return setInvalid('Enter a port from 1024 to 65535.')
    setInvalid('')
    setNotice('')
    startingNote.current = server ? null : note.trim()
    adapter.current.start(server ? { role: 'server', address, port: Number(port) }
      : { role: 'client', address, port: Number(port), ...settings })
  }

  return <div class="native">
    <header>
      <h1><img src={logo} width="40" height="40" alt="" />WiFi Test</h1>
      <span>iPerf3{info?.engineVersion && ' ' + info.engineVersion}{!server && ' · TCP'}</span>
    </header>
    {!current ? <article class="loading" role="status">{error || 'Connecting to WiFi Test…'}</article> :
      !info.available ? <article class="loading" role="alert">{info.error} Install WiFi Test for Apple Silicon and reopen the app.
        To run an HTTP quick test, choose browser mode in the Mac app.</article> : <>
        {info.roles?.includes('server') !== false && <div class="roles" role="group" aria-label="This Mac">
          <button disabled={locked} aria-pressed={!server} onClick={() => { change(); setServer(false) }}>Test this Mac</button>
          <button disabled={locked} aria-pressed={server} onClick={() => { change(); setServer(true) }}>Allow connections</button>
        </div>}
        <article class={running ? 'workspace busy' : 'workspace'}>
          <form class="configuration" onSubmit={start}>
            <div class="title">
              <h2>{server ? 'iPerf3 server' : 'Test connection'}</h2>
              {!server && <button type="button" disabled={locked} aria-haspopup="dialog" class="advanced" onClick={() => setEditing(true)}>
                <Icon name="settings" />Settings
              </button>}
            </div>
            <p>{server ? 'For best results, connect this Mac by Ethernet.' : 'Enter the address shown on the other Mac.'}</p>
            <div class={server ? 'bind' : 'endpoint'}>
              {server ? <label>Network interface
                <select disabled={locked} value={address} onChange={e => update({ address: e.target.value })}>
                  {!address && <option value="" disabled>Choose an interface</option>}
                  {addresses.map(a => <option key={a.address} value={a.address}>{a.name} · {a.address}</option>)}
                </select>
              </label> : <label>Server IPv4
                <input disabled={locked} placeholder="192.168.1.50" value={address} autoComplete="off"
                  onInput={e => {
                    const input = e.target.value.trim()
                    const pair = input.match(/^([\d.]+):(\d+)$/)
                    update(pair ? { address: pair[1], port: pair[2] } : { address: input })
                  }} />
              </label>}
              <label>Port<input disabled={locked} inputMode="numeric" value={port} onInput={e => update({ port: e.target.value })} /></label>
            </div>
            {!server && <>
              <label>Location (optional)<input disabled={locked} placeholder="e.g. Living room" maxLength="80"
                value={note} onInput={e => { change(); setNote(e.target.value) }} /></label>
              <div class="route">
                <b>This Mac ↔ {address || 'Server'}</b>
                <p>{describe(settings)}</p>
                <p>{settings.runs} {settings.runs === 1 ? 'run' : 'runs'} · About {estimate({ ...settings, pause: 5 })} s</p>
              </div>
            </>}
            {server && <p>Use a trusted network. Other devices may connect. The server stops after 10 minutes of inactivity.</p>}
            {self && <p class="warning">Same Mac · Self-test only. This path bypasses Wi-Fi.</p>}
            {(invalid || error || notice || task.error) && <p role="alert">{invalid || error || notice || task.error}</p>}
            {running ? <button type="button" disabled={pending || offline} onClick={() => adapter.current.cancel()}>
              <Icon name="cancel" />{pending ? 'Stopping…' : server ? 'Stop server' : 'Cancel'}
            </button> : <button type="submit" disabled={locked}>
              <Icon name="play" />{pending ? 'Starting…' : server ? 'Start server' : task.phase === 'complete' ? 'Test again' : 'Start test'}
            </button>}
          </form>
          {server ? <ServerStatus key={task.id} task={task} address={address} port={port} offline={offline} /> : <Display task={task} offline={offline} />}
        </article>
        {!server && records.length > 0 && <History records={records} />}
      </>}
    {editing && !locked && <Settings value={settings} apply={next => { change(); setSettings(next) }} close={() => setEditing(false)} />}
    {info && <footer>WiFi Test {info.version}{!server && ' · Native TCP'}</footer>}
  </div>
}
