/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from './display.jsx'
import { directions, estimate } from './settings.js'
import { active, applySettings, protocolDefaults, localAddress, localControl, observe, rememberedPeer, selfTest, serverRequest, summary, validAddress, validBitrate, validPort } from './native.js'
import { describe, Display, exportResult, History } from './results.jsx'
import { Discovery, LocalServers, useNetwork } from './network.jsx'
import logo from './wifi.svg'
import './native.css'

const phases = {
  idle: 'Ready', error: 'Unable to listen', starting: 'Connecting…', listening: 'Waiting for a connection', connected: 'Connected',
}
const options = {
  direction: ['Direction', Object.keys(directions)], streams: ['TCP streams', [1, 3]],
  duration: ['Duration per direction', [5, 10, 30]], warmup: ['Warm-up per direction', [0, 1]], runs: ['Runs', [1, 3]],
}

function readPeer(addresses) {
  try {
    const peer = JSON.parse(localStorage.getItem('lastPeer'))
    return rememberedPeer(peer, addresses)
  } catch { /* Storage may be disabled. */ }
  return { address: '', port: 5201 }
}

function seconds(settings) {
  return estimate({ ...settings, pause: 5 }) + (settings.latency ? 5 : 0)
}

function Settings({ value, apply, close }) {
  const dialog = useRef()
  const [draft, setDraft] = useState(value)
  const udp = draft.protocol === 'udp'
  const valid = !udp || validBitrate(draft.bitrate)
  useEffect(() => { dialog.current.showModal() }, [])
  return <dialog ref={dialog} onClose={close} aria-labelledby="settings-title">
    <form onSubmit={e => {
      e.preventDefault()
      if (!valid) return
      apply(draft)
      dialog.current.close()
    }}>
      <div class="heading">
        <h2 id="settings-title">{draft.protocol.toUpperCase()} settings</h2>
        <button type="button" class="restore" onClick={() => setDraft(protocolDefaults[draft.protocol])}>Restore defaults</button>
      </div>
      <div class="fields">
        {udp && <>
          <div class="udp-target">
            <label>Target Mbps
              <input name="bitrate" inputMode="numeric" value={draft.bitrate} aria-invalid={!valid}
                aria-describedby="target-help" onInput={e => setDraft({ ...draft, bitrate: e.target.value })} />
            </label>
            {[10, 50, 100].map(bitrate => <button type="button" key={bitrate}
              aria-pressed={Number(draft.bitrate) === bitrate} onClick={() => setDraft({ ...draft, bitrate })}>
              {bitrate}
            </button>)}
          </div>
          <p id="target-help" role={valid ? undefined : 'alert'}>{valid ?
            'One UDP stream. Choose a preset or enter 1–1000 Mbps.' :
            'Enter a whole target speed from 1 to 1000 Mbps.'}</p>
        </>}
        {Object.entries(options).filter(([key]) => key !== 'streams' || !udp).map(([name, [label, choices]]) =>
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
        <button disabled={!valid}>Apply</button>
      </div>
    </form>
  </dialog>
}

function ServerFields({ host, addresses, update, advertise, setAdvertise, disabled }) {
  return <div class="bind">
    <label>Network interface
      <select disabled={disabled} value={host.address || ''} onChange={e => update({ address: e.target.value })}>
        {!host.address && <option value="" disabled>Choose an interface</option>}
        {addresses.map(a => <option key={a.address} value={a.address}>{a.address.startsWith('127.') ? 'This Mac only (Loopback)' : a.name} · {a.address}</option>)}
      </select>
    </label>
    <label>Server port<input disabled={disabled} inputMode="numeric" value={host.port}
      onInput={e => update({ port: e.target.value })} /></label>
    {host.address && !host.address.startsWith('127.') && <label class="check">
      <input type="checkbox" checked={advertise} disabled={disabled}
        onChange={e => setAdvertise(e.target.checked)} />Advertise with Bonjour
    </label>}
  </div>
}

function ServerStatus({ task, address, port, offline, stopping }) {
  const [message, setMessage] = useState('')
  const open = !offline && !stopping && ['listening', 'connected'].includes(task.phase)
  const external = !offline && task.externalServer
  const endpoint = address + ':' + port
  async function copy() {
    try {
      await navigator.clipboard.writeText(endpoint)
      setMessage('Copied')
    } catch { setMessage('Select the address and press ⌘C.') }
  }
  return <div class="listener">
    <div class={open ? 'signal open' : 'signal'}><Icon name="server" /></div>
    <h2 role="status">{offline ? 'Disconnected' : stopping ? 'Stopping server…' : task.phase === 'starting' ? 'Starting server…' :
      external ? 'External iPerf3 server detected' : task.phase === 'complete' ? 'Server stopped after 10 minutes of inactivity' :
      task.phase === 'cancelled' ? 'Server stopped' : task.phase === 'idle' ? 'Ready to listen' : phases[task.phase]}</h2>
    {open && task.advertise && !task.discoveryError && <p>Bonjour sharing on</p>}
    {open && task.peer && <p>Client · {task.peer}</p>}
    {(open || external) ? <>
      <code>{endpoint}</code>
      <button class="advanced" onClick={copy}>Copy address</button>
      <p role="status">{message}</p>
    </> : !stopping && task.phase !== 'starting' && <p>Check the address and port before restarting.</p>}
  </div>
}

export function Native({ engine }) {
  const transport = useMemo(() => engine ?? localControl(), [engine])
  const adapter = useRef()
  const [{ info, current, pending, offline, error }, setConnection] = useState({ pending: true })
  const [server, setServer] = useState(false)
  const [client, setClient] = useState({ address: '', port: 5201 })
  const [leaving, setLeaving] = useState(null)
  const restored = useRef(false)
  const [host, setHost] = useState({ port: 5201 })
  const [protocol, setProtocol] = useState('tcp')
  const [preferences, setPreferences] = useState(protocolDefaults)
  const settings = preferences[protocol]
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
    if (!restored.current) {
      restored.current = true
      if (current?.spec?.role !== 'client') setClient(readPeer(addresses))
    }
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
    setServer(role === 'server' && active(current.phase))
    if (role === 'server') {
      setHost({ address, port })
      setAdvertise(!!current.advertise)
    } else {
      setClient({ address, port })
      setProtocol(params.protocol || 'tcp')
      setPreferences(previous => applySettings(previous, params))
      setNote(current.note ?? '')
    }
  }, [current?.id])
  useEffect(() => {
    if (error && !offline) setNotice(error)
  }, [error, offline])
  useEffect(() => {
    if (!current?.id || current.spec?.role !== 'client' || current.selfTest || !summary(current).complete) return
    const { address, port } = current.spec
    try { localStorage.setItem('lastPeer', JSON.stringify({ address, port })) } catch { /* Optional. */ }
  }, [current?.id, current?.phase])

  // Switch only after the host has stopped and reaped this listener. A
  // lost HTTP response can be reconciled by the next status poll.
  useEffect(() => {
    if (!leaving || pending || offline) return
    setLeaving(null)
    if (running || current?.id !== leaving) return
    change()
    setServer(false)
  }, [leaving, pending, offline, running, current?.id])

  function change() {
    setNotice('')
    setModified(true)
    setInvalid('')
  }
  function update(values) {
    change()
    setClient({ ...client, ...values })
  }
  const hosting = running && current.spec.role === 'server'
  const serverAction = !hosting ? 'Start listening' : pending ? 'Stopping…' :
    current.phase === 'starting' ? 'Starting…' : 'Listening'
  const startLabel = server ? (task.externalServer ? 'Check again' : 'Start server') :
    task.phase === 'complete' ? 'Test again' : 'Start test'
  const fields = <ServerFields host={host} addresses={addresses} disabled={locked}
    update={values => { change(); setHost({ ...host, ...values }) }}
    advertise={advertise} setAdvertise={value => { change(); setAdvertise(value) }} />

  function startServer() {
    if (locked) return
    change()
    setServer(true)
    const request = serverRequest(host, addresses, advertise)
    if (!request) return setInvalid('Choose a network interface and a port from 1024 to 65535.')
    adapter.current.start(request)
  }
  function switchToClient() {
    if (pending || offline || !server) return
    if (hosting) {
      setLeaving(current.id)
      adapter.current.cancel()
      return
    }
    change()
    setServer(false)
  }
  function start(e) {
    e.preventDefault()
    if (locked) return
    if (server) return startServer()
    if (!validAddress(address)) return setInvalid('Enter the server’s local IPv4 address.')
    if (!validPort(port)) return setInvalid('Enter a port from 1024 to 65535.')
    setInvalid('')
    setNotice('')
    adapter.current.start({ role: 'client', address, port: Number(port), ...settings, note: note.trim() })
  }

  return <div class="native">
    <header>
      <h1><img src={logo} width="40" height="40" alt="" />WiFi Test</h1>
      <span>iPerf3{info?.engineVersion && ' ' + info.engineVersion}</span>
    </header>
    {!current ? <article class="loading" role="status">{error || 'Connecting to WiFi Test…'}</article> :
      !info.available ? <article class="loading" role="alert">{info.error} Install WiFi Test for Apple Silicon and reopen the app.
        To run an HTTP quick test, choose browser mode in the Mac app.</article> : <>
        {info.roles?.includes('server') !== false && <div class="roles modes" role="group" aria-label="This Mac">
          <button disabled={pending || offline || (running && !hosting)} aria-pressed={!server}
            onClick={switchToClient}>Client<span>{hosting ? 'Stop server and switch' : 'Connect to a server'}</span></button>
          <button disabled={locked || !addresses.length} aria-pressed={server}
            title="Start listening on this Mac. Only allow connections on a trusted network."
            onClick={startServer}>Server<span>{serverAction} · {host.address || 'Select IP'}:{host.port}</span></button>
        </div>}
        <article class={running ? 'workspace busy' : 'workspace'}>
          <form class="configuration" onSubmit={start}>
            {server ? <>
              <h2>iPerf3 server</h2>
              <p>{hosting ? 'Stop the server to change its settings.' : 'Choose an interface and port before starting.'} Use Ethernet when available.</p>
            </> : <>
              <div class="roles protocols" role="group" aria-label="Protocol">
                {['tcp', 'udp'].map(key => <button type="button" key={key} disabled={locked}
                  aria-pressed={key === protocol} onClick={() => {
                    if (key === protocol) return
                    change()
                    setProtocol(key)
                  }}>{key.toUpperCase()}</button>)}
              </div>
              <div class="protocol-settings">
                <button type="button" disabled={locked} aria-haspopup="dialog" class="advanced" onClick={() => setEditing(true)}>
                  <Icon name="settings" />{protocol.toUpperCase()} settings
                </button>
                <p>{describe(settings)}</p>
                <p>{settings.duration} s each · {settings.warmup} s warm-up · {settings.runs} {settings.runs === 1 ? 'run' : 'runs'} · RTT {settings.latency ? 'on' : 'off'}</p>
              </div>
            </>}
            {server ? fields : <div class="endpoint">
              <label>Server IPv4
                <input disabled={locked} placeholder="192.168.1.50" value={address} autoComplete="off"
                  onInput={e => {
                    const input = e.target.value.trim()
                    const pair = input.match(/^([\d.]+):(\d+)$/)
                    update(pair ? { address: pair[1], port: pair[2] } : { address: input })
                  }} />
              </label>
              <label>Port<input disabled={locked} inputMode="numeric" value={port} onInput={e => update({ port: e.target.value })} /></label>
            </div>}
            {!server && <>
              {!locked && transport.localServers && <LocalServers engine={transport} choose={update}
                stopped={current.spec?.role === 'server' && current.phase === 'cancelled'} />}
              {!locked && transport.browse && <Discovery engine={transport} choose={update} />}
              <label>Note (optional)<input disabled={locked} placeholder="Add a test note" maxLength="240"
                value={note} onInput={e => { change(); setNote(e.target.value) }} /></label>
              <div class="route">
                <b>{self ? 'Local connection' : task.path || (validAddress(address) && preview?.path) || 'This Mac'} → {address ? address + ':' + port : 'Server'}</b>
                <p>About {seconds(settings)} s</p>
              </div>
            </>}
            {task.discoveryError && <p role="alert">{task.discoveryError}</p>}
            {server && !task.externalServer && <p>{!self && 'Use a trusted network. Other devices may connect. '}The server stops after 10 minutes of inactivity.</p>}
            {self && <p class="warning">{server ? 'Only this Mac can connect. To allow another device, select a LAN address.' : 'This address is on this Mac. To measure Wi-Fi, enter the other Mac’s IP and port.'}</p>}
            {(invalid || error || notice || task.error) && <p role="alert">{invalid || error || notice || task.error}</p>}
            {task.phase === 'error' && !server && udp && <p>Check that both TCP and UDP can reach this port.</p>}
            {running ? <button type="button" disabled={pending || offline} onClick={() => adapter.current.cancel()}>
              <Icon name="cancel" />{pending ? 'Stopping…' : server ? 'Stop server' : 'Cancel'}
            </button> : <button type="submit" disabled={locked}>
              <Icon name="play" />{pending ? (server ? 'Starting server…' : 'Checking server…') : startLabel}
            </button>}
          </form>
          {server ? <ServerStatus stopping={hosting && pending} key={task.id} task={task} address={address} port={port} offline={offline} /> : <Display task={task} offline={offline} wifi={self ? null : task.wifi ?? preview?.wifi} />}
        </article>
        {current.saveError && <div class="save-error">
          <p role="alert">Unable to save this test. {current.saveError}</p>
          <button class="advanced" onClick={() => exportResult(current)}>Export JSON</button>
        </div>}
        {!server && transport.history && <History engine={transport} refresh={running ? null : current.savedAt || current.id} />}
      </>}
    {editing && !locked && <Settings value={settings} apply={next => {
      change()
      setPreferences(previous => applySettings(previous, next))
    }} close={() => setEditing(false)} />}
    {info && <footer>WiFi Test {info.version} · Native iPerf3</footer>}
  </div>
}
