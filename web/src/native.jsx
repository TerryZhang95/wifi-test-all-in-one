/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from './display.jsx'
import { directions, estimate } from './settings.js'
import { active, applySettings, protocolDefaults, localAddress, localControl, observe, clientUsingListener, selfTest, serverRequest, validAddress, validBitrate, validPort } from './native.js'
import { Profiles } from './profiles.jsx'
import { Display, exportResult, History } from './results.jsx'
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
      external ? 'External iPerf3 server detected' : ['complete', 'cancelled'].includes(task.phase) ? 'Server stopped' : task.phase === 'idle' ? 'Ready to listen' : phases[task.phase]}</h2>
    {open && task.advertise && !task.discoveryError && <p>Bonjour sharing on</p>}
    {open && task.peer && <p>Client · {task.peer}</p>}
    {(open || external) ? <>
      <code>{endpoint}</code>
      <button class="advanced" onClick={copy}>Copy address</button>
      <p role="status">{message}</p>
    </> : null}
  </div>
}

// Keep both observers mounted across tab changes. Switching views never
// cancels a running test or takes ownership of an external listener.
function useRole(transport, role, enabled = true) {
  const adapter = useRef()
  const [connection, setConnection] = useState({ pending: true })
  useEffect(() => {
    if (!enabled) return
    const control = observe(transport, setConnection, setTimeout, role)
    adapter.current = control
    function resume() { if (!document.hidden) control.resume() }
    window.addEventListener('focus', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      window.removeEventListener('focus', resume)
      document.removeEventListener('visibilitychange', resume)
      control.close()
    }
  }, [transport, role, enabled])
  const running = !!connection.current && active(connection.current.phase)
  return { ...connection, running, locked: connection.pending || connection.offline || running, adapter }
}

function ManagedServer({ listener, choose, stop, protectedTest, disabled }) {
  const { address, port } = listener.current.spec
  const endpoint = address + ':' + port
  const open = !listener.offline && !listener.pending && listener.current.phase !== 'starting'
  return <section class="managed-server" aria-label="Server on this Mac">
    <div>
      <b role="status">{listener.offline ? 'Server disconnected' : listener.pending ? 'Stopping server…' :
        listener.current.phase === 'starting' ? 'Starting server…' :
        listener.current.phase === 'connected' ? 'Server connected' : 'Server listening'}</b>
      <code>{endpoint}</code>
    </div>
    <div>
      <button type="button" class="advanced" disabled={disabled || !open} aria-label={'Use ' + endpoint}
        onClick={() => choose({ address, port })}>Use</button>
      <button type="button" class="advanced" disabled={!open || protectedTest} onClick={stop}>Stop server</button>
    </div>
  </section>
}

export function Native({ engine }) {
  const transport = useMemo(() => engine ?? localControl(), [engine])
  const test = useRole(transport, 'client')
  const info = test.info
  const canHost = !!info?.available && info.roles?.includes('server') !== false
  const listener = useRole(transport, 'server', canHost)
  const [server, setServer] = useState(false)
  const [client, setClient] = useState({ address: '', port: 5201 })
  const [host, setHost] = useState({ port: 5201 })
  const [protocol, setProtocol] = useState('tcp')
  const [preferences, setPreferences] = useState(protocolDefaults)
  const settings = preferences[protocol]
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')
  const [advertise, setAdvertise] = useState(false)
  const [invalid, setInvalid] = useState('')
  const [modified, setModified] = useState(true)
  const [hostModified, setHostModified] = useState(false)
  const [notice, setNotice] = useState('')
  const addresses = server ? listener.info?.addresses ?? [] : info?.addresses ?? []
  const { current, pending, offline, error, running, locked, adapter } = server ? listener : test
  const { address = '', port } = server ? host : client
  const task = current?.id && (running || !(server ? hostModified : modified)) && !(pending && !running)
    ? current : { phase: 'idle', spec: settings }
  const preview = useNetwork(transport, address, !!info?.available && !server && !offline && task.phase === 'idle')
  const self = task.spec.role === 'client' ? selfTest(task, addresses) : localAddress(address, addresses, server)
  const managed = listener.running ? listener.current.spec : null
  const protectedTest = !!managed && clientUsingListener(test, managed)
  const seenStatus = useRef(false)

  useEffect(() => {
    if (!listener.info || listener.running) return
    const available = listener.info.addresses ?? []
    const first = available.find(a => !a.address.startsWith('127.')) ?? available[0]
    if (host.address === undefined && first) setHost({ ...host, address: first.address })
    else if (host.address && !available.some(a => a.address === host.address)) {
      setHost({ ...host, address: '' })
      if (server) setInvalid('The network address changed. Choose an interface again.')
    }
  }, [listener.info, listener.running])

  useEffect(() => {
    const snapshot = listener.current
    if (!snapshot?.id) return
    setHostModified(false)
    setHost({ address: snapshot.spec.address, port: snapshot.spec.port })
    setAdvertise(!!snapshot.advertise)
  }, [listener.current?.id])

  useEffect(() => {
    const snapshot = test.current
    if (!snapshot) return
    // Reattach to an active transfer, but never prefill from an old result.
    const initial = !seenStatus.current
    seenStatus.current = true
    if (!snapshot.id || (initial && !test.running)) return
    const { address, port, role, ...params } = snapshot.spec
    setModified(false)
    setEditing(false)
    setClient({ address, port })
    setProtocol(params.protocol || 'tcp')
    setPreferences(previous => applySettings(previous, params))
    setNote(snapshot.note ?? '')
  }, [test.current?.id, !!test.current])
  useEffect(() => {
    if (error && !offline) setNotice(error)
  }, [error, offline])

  function clearMessage() {
    setNotice('')
    setInvalid('')
  }
  function change() {
    clearMessage()
    setModified(true)
  }
  function update(values) {
    change()
    setClient({ ...client, ...values })
  }
  function editServer() {
    clearMessage()
    setHostModified(true)
  }
  const startLabel = server ? (task.externalServer ? 'Check again' : 'Start server') :
    task.phase === 'complete' ? 'Test again' : 'Start test'
  const fields = <ServerFields host={host} addresses={addresses} disabled={locked}
    update={values => { editServer(); setHost({ ...host, ...values }) }}
    advertise={advertise} setAdvertise={value => { editServer(); setAdvertise(value) }} />

  function startServer() {
    if (listener.locked) return
    editServer()
    const request = serverRequest(host, listener.info.addresses ?? [], advertise)
    if (!request) return setInvalid('Choose a network interface and a port from 1024 to 65535.')
    listener.adapter.current.start(request)
  }
  function stopServer() {
    if (managed && !protectedTest) listener.adapter.current.cancel()
  }
  function showServer() {
    if (server) return
    clearMessage()
    setServer(true)
    if (listener.current?.phase === 'idle') startServer()
  }
  function start(e) {
    e.preventDefault()
    if (locked) return
    if (server) return startServer()
    if (!validAddress(address)) return setInvalid('Enter the server’s local IPv4 address.')
    if (!validPort(port)) return setInvalid('Enter a port from 1024 to 65535.')
    clearMessage()
    test.adapter.current.start({ role: 'client', address, port: Number(port), ...settings, note: note.trim() })
  }

  return <div class="native">
    <header>
      <h1><img src={logo} width="40" height="40" alt="" />WiFi Test</h1>
      <span>iPerf3{info?.engineVersion && ' ' + info.engineVersion}</span>
    </header>
    {!current ? <article class="loading" role="status">{error || 'Connecting to WiFi Test…'}</article> :
      !info.available ? <article class="loading" role="alert">{info.error} Install WiFi Test for Apple Silicon and reopen the app.
        To run an HTTP quick test, choose browser mode in the Mac app.</article> : <>
        {canHost && <div class="roles modes" role="group" aria-label="This Mac">
          <button aria-pressed={!server} onClick={() => { clearMessage(); setServer(false) }}>
            Client{test.running && <span>Testing</span>}
          </button>
          <button disabled={!listener.current} aria-pressed={server}
            title={managed ? 'View the running server' : listener.current?.phase === 'idle'
              ? 'Start listening on ' + (host.address || 'this Mac') + ':' + host.port + '. Use a trusted network.'
              : 'View server settings'}
            onClick={showServer}>Server{managed && <span>{listener.current.phase === 'starting' ? 'Starting…' : 'Running'}</span>}</button>
        </div>}
        <article class={running ? 'workspace busy' : 'workspace'}>
          <form class="configuration" onSubmit={start}>
            {server ? <>
              <h2>iPerf3 server</h2>
              {managed && <p>{protectedTest ? 'Finish or cancel the client test before stopping this server.' :
                'Stop the server to change its settings.'}</p>}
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
              {managed && <ManagedServer listener={listener} choose={update} disabled={locked}
                protectedTest={protectedTest} stop={stopServer} />}
              {listener.error && <p role="alert">{listener.error}</p>}
              {!locked && transport.localServers && <LocalServers key={managed ? listener.current.id : 'external'}
                engine={transport} choose={update} managed={managed} />}
              {!locked && transport.browse && <Discovery engine={transport} choose={update} />}
              {transport.profiles && <Profiles engine={transport} settings={settings} client={client} disabled={locked}
                apply={({ settings, client }) => {
                  change()
                  setProtocol(settings.protocol)
                  setPreferences(previous => applySettings(previous, settings))
                  setClient(client)
                }} />}
              <label>Note (optional)<input disabled={locked} placeholder="Add a test note" maxLength="240"
                value={note} onInput={e => { change(); setNote(e.target.value) }} /></label>
              <div class="route">
                <b>{self ? 'Local connection' : task.path || (validAddress(address) && preview?.path) || 'This Mac'} → {address ? address + ':' + port : 'Server'}</b>
              </div>
            </>}
            {task.discoveryError && <p role="alert">{task.discoveryError}</p>}
            {server && !task.externalServer && !self && <p class="warning">Use a trusted network. Other devices may connect.</p>}
            {self && <p class="warning">{server ? 'Only this Mac can connect. To allow another device, select a LAN address.' : 'Local test only. Traffic bypasses Wi-Fi.'}</p>}
            {(invalid || error || notice || task.error) && <p role="alert">{invalid || error || notice || task.error}</p>}
            {task.phase === 'error' && !server && protocol === 'udp' && <p>Check that both TCP and UDP can reach this port.</p>}
            {running ? <button type="button" disabled={pending || offline || (server && protectedTest)}
              onClick={server ? stopServer : () => adapter.current.cancel()}>
              <Icon name="cancel" />{pending ? 'Stopping…' : server ? 'Stop server' : 'Cancel'}
            </button> : <button type="submit" disabled={locked}>
              <Icon name="play" />{pending ? (server ? 'Starting server…' : 'Checking server…') : startLabel}
            </button>}
          </form>
          {server ? <ServerStatus stopping={running && pending} key={task.id} task={task} address={address} port={port} offline={offline} /> : <Display task={task} offline={offline} wifi={task.wifi ?? preview?.wifi} />}
        </article>
        {!server && current.saveError && <div class="save-error">
          <p role="alert">Unable to save this test. {current.saveError}</p>
          <button class="advanced" onClick={() => exportResult(current)}>Export JSON</button>
        </div>}
        {!server && transport.history && <History engine={transport} refresh={running ? null : current.savedAt || current.id} />}
      </>}
    {editing && !server && !locked && <Settings value={settings} apply={next => {
      change()
      setPreferences(previous => applySettings(previous, next))
    }} close={() => setEditing(false)} />}
  </div>
}
