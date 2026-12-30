/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from './display.jsx'
import { directions, estimate } from './settings.js'
import { active, defaults, localAddress, localControl, observe, selfTest, summary, validAddress, validBitrate, validPort } from './native.js'
import { describe, Display, exportResult, History } from './results.jsx'
import { Discovery, useNetwork } from './network.jsx'
import logo from './wifi.svg'
import './native.css'

const phases = {
  idle: 'Ready', error: 'Unable to listen', starting: 'Connecting…', listening: 'Waiting for a connection', connected: 'Connected',
}
const options = {
  direction: ['Direction', Object.keys(directions)], streams: ['TCP streams', [1, 3]],
  duration: ['Duration per direction', [5, 10, 30]], warmup: ['Warm-up per direction', [0, 1]], runs: ['Runs', [1, 3]],
}

function readPeer() {
  try {
    const peer = JSON.parse(localStorage.getItem('lastPeer'))
    if (peer && typeof peer.address === 'string' && validAddress(peer.address) && validPort(peer.port)) return peer
  } catch { /* Storage may be disabled. */ }
  return { address: '', port: 5201 }
}

function seconds(settings) {
  return estimate({ ...settings, pause: 5 }) + (settings.latency ? 5 : 0)
}

function Settings({ value, apply, close }) {
  const dialog = useRef()
  const [draft, setDraft] = useState(value)
  useEffect(() => { dialog.current.showModal() }, [])
  return <dialog ref={dialog} onClose={close} aria-labelledby="settings-title">
    <form onSubmit={e => { e.preventDefault(); apply(draft); dialog.current.close() }}>
      <div class="heading">
        <h2 id="settings-title">Test settings</h2>
        <button type="button" class="restore" onClick={() => setDraft({ ...defaults, protocol: value.protocol, bitrate: value.protocol === 'udp' ? 10 : 0 })}>Restore defaults</button>
      </div>
      <div class="fields">
        {Object.entries(options).filter(([key]) => key !== 'streams' || draft.protocol === 'tcp').map(([name, [label, choices]]) =>
          <label key={name}>{label}
            <select name={name} value={draft[name]} onChange={e =>
              setDraft({ ...draft, [name]: name === 'direction' ? e.target.value : Number(e.target.value) })}>
              {choices.map(v => <option key={v} value={v}>{directions[v] ?? (['duration', 'warmup'].includes(name) ? v + ' s' : v)}</option>)}
            </select>
          </label>)}
        <label>Measure latency<input type="checkbox" checked={draft.latency}
          onChange={e => setDraft({ ...draft, latency: e.target.checked })} /></label>
        <p>Ping the server before and during transfers. Adds about 5 s to the test.</p>
        {draft.runs > 1 && <p>Includes a 5 s pause between runs. Results show the median for each direction.</p>}
      </div>
      <div class="actions">
        <output>About {seconds(draft)} s</output>
        <button type="button" onClick={() => dialog.current.close()}>Cancel</button>
        <button>Apply</button>
      </div>
    </form>
  </dialog>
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
    {open && task.advertise && !task.discoveryError && <p>Bonjour sharing on</p>}
    {open && task.peer && <p>Client · {task.peer}</p>}
    {open ? <>
      <code>{endpoint}</code>
      <button class="advanced" onClick={copy}>Copy address</button>
      <p role="status">{message}</p>
    </> : <p>Start the server, then enter its address on the Mac you want to test.</p>}
  </div>
}

export function Native({ engine }) {
  const transport = useMemo(() => engine ?? localControl(), [engine])
  const adapter = useRef()
  const [{ info, current, pending, offline, error }, setConnection] = useState({ pending: true })
  const [server, setServer] = useState(false)
  const [client, setClient] = useState(readPeer)
  const [host, setHost] = useState({ port: 5201 })
  const [settings, setSettings] = useState(defaults)
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')
  const [advertise, setAdvertise] = useState(false)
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
  const preview = useNetwork(transport, address, !!info?.available && !server && !offline && task.phase === 'idle')
  const udp = settings.protocol === 'udp'
  const self = task.spec.role === 'client' ? selfTest(task, addresses) : localAddress(address, addresses, server)

  useEffect(() => {
    const control = observe(transport, setConnection)
    adapter.current = control
    function resume() { if (!document.hidden) control.resume() }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
      control.close()
    }
  }, [transport])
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
    if (role === 'server') {
      setHost({ address, port })
      setAdvertise(!!current.advertise)
    } else {
      setClient({ address, port })
      setSettings({ ...defaults, ...params })
      setNote(current.note ?? '')
    }
  }, [current?.id])
  useEffect(() => {
    if (error && !offline) setNotice(error)
  }, [error, offline])
  useEffect(() => {
    if (!current?.id || current.spec?.role !== 'client' || !summary(current).complete) return
    const { address, port } = current.spec
    try { localStorage.setItem('lastPeer', JSON.stringify({ address, port })) } catch { /* Optional. */ }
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
    if (!server && udp && !validBitrate(settings.bitrate)) return setInvalid('Enter a whole target speed from 1 to 1000 Mbps.')
    adapter.current.start(server ? { role: 'server', address, port: Number(port), advertise: !self && advertise }
      : { role: 'client', address, port: Number(port), ...settings,
        bitrate: udp ? Number(settings.bitrate) : 0, note: note.trim() })
  }

  return <div class="native">
    <header>
      <h1><img src={logo} width="40" height="40" alt="" />WiFi Test</h1>
      <span>iPerf3{info?.engineVersion && ' ' + info.engineVersion}</span>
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
            {server ? <p>For best results, connect this Mac by Ethernet.</p> : <>
              <div class="roles protocols" role="group" aria-label="Protocol">
                {['tcp', 'udp'].map(protocol => <button type="button" key={protocol} disabled={locked}
                  aria-pressed={protocol === settings.protocol} onClick={() => {
                    if (settings.protocol === protocol) return
                    change()
                    setSettings({ ...settings, protocol, streams: 1, bitrate: protocol === 'udp' ? 10 : 0 })
                  }}>{protocol.toUpperCase()}</button>)}
              </div>
              {udp && <div class="udp-target">
                <label>Target Mbps<input inputMode="numeric" disabled={locked} placeholder="1–1000" value={settings.bitrate}
                  onInput={e => { change(); setSettings({ ...settings, bitrate: e.target.value }) }} /></label>
                {[10, 50, 100].map(bitrate => <button type="button" class="advanced" key={bitrate} disabled={locked}
                  aria-pressed={Number(settings.bitrate) === bitrate}
                  onClick={() => { change(); setSettings({ ...settings, bitrate }) }}>{bitrate}</button>)}
              </div>}
            </>}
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
              {!locked && transport.browse && <Discovery engine={transport} choose={update} />}
              <label>Note (optional)<input disabled={locked} placeholder="Add a test note" maxLength="240"
                value={note} onInput={e => { change(); setNote(e.target.value) }} /></label>
              <div class="route">
                <b>{self ? 'Local Self-Test' : task.path || (validAddress(address) && preview?.path) || 'This Mac'} → {address ? address + ':' + port : 'Server'}</b>
                <p>{describe(settings)}</p>
                <p>{settings.runs} {settings.runs === 1 ? 'run' : 'runs'} · About {seconds(settings)} s{settings.latency && ' · RTT on'}</p>
              </div>
            </>}
            {server && !self && <label class="check"><input type="checkbox" checked={advertise} disabled={locked}
              onChange={e => { change(); setAdvertise(e.target.checked) }} />Advertise with Bonjour</label>}
            {task.discoveryError && <p role="alert">{task.discoveryError}</p>}
            {server && <p>Use a trusted network. Other devices may connect. The server stops after 10 minutes of inactivity.</p>}
            {self && <p class="warning">Same Mac · Self-test only. This path bypasses Wi-Fi.</p>}
            {(invalid || error || notice || task.error) && <p role="alert">{invalid || error || notice || task.error}</p>}
            {task.phase === 'error' && !server && udp && <p>Check that both TCP and UDP can reach this port.</p>}
            {running ? <button type="button" disabled={pending || offline} onClick={() => adapter.current.cancel()}>
              <Icon name="cancel" />{pending ? 'Stopping…' : server ? 'Stop server' : 'Cancel'}
            </button> : <button type="submit" disabled={locked}>
              <Icon name="play" />{pending ? 'Starting…' : server ? 'Start server' : task.phase === 'complete' ? 'Test again' : 'Start test'}
            </button>}
          </form>
          {server ? <ServerStatus key={task.id} task={task} address={address} port={port} offline={offline} /> : <Display task={task} offline={offline} wifi={self ? null : task.wifi ?? preview?.wifi} />}
        </article>
        {current.saveError && <div class="save-error">
          <p role="alert">Unable to save this test. {current.saveError}</p>
          <button class="advanced" onClick={() => exportResult(current)}>Export JSON</button>
        </div>}
        {!server && transport.history && <History engine={transport} refresh={running ? null : current.savedAt || current.id} />}
      </>}
    {editing && !locked && <Settings value={settings} apply={next => { change(); setSettings(next) }} close={() => setEditing(false)} />}
    {info && <footer>WiFi Test {info.version} · Native iPerf3</footer>}
  </div>
}
