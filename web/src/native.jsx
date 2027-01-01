/** @jsxImportSource preact */
import { Platform, capabilities, initialInterface, usePlatform } from './platform.js'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Icon } from './display.jsx'
import { directions, estimate } from './settings.js'
import { active, applySettings, protocolDefaults, localAddress, localControl, observe, clientUsingListener, selfTest, serverRequest, validAddress, validBitrate, validPort } from './native.js'
import { connectLink, qrPath, validEndpoint } from './connect.js'
import { Profiles } from './profiles.jsx'
import { Display, exportResult, History } from './results.jsx'
import { Discovery, LocalServers, useNetwork } from './network.jsx'
import { AppHeader } from './header.jsx'
import { messageText, pathLabel, t } from './i18n.js'
import './native.css'

const options = {
  direction: ['Direction', '方向', Object.keys(directions)],
  streams: ['TCP streams', 'TCP 并行流数', [1, 3]],
  duration: ['Duration per direction', '单向测试时长', [5, 10, 30]],
  warmup: ['Warm-up per direction', '单向预热时间', [0, 1]],
  runs: ['Runs', '测试轮数', [1, 3]],
}

function seconds(settings) {
  return estimate({ ...settings, pause: 5 }) + (settings.latency ? 5 : 0)
}

function Settings({ value, apply, close, mobile }) {
  const dialog = useRef()
  const [draft, setDraft] = useState(value)
  const udp = draft.protocol === 'udp'
  const valid = !udp || validBitrate(draft.bitrate)
  useEffect(() => {
    const modal = dialog.current
    modal.showModal()
    modal.querySelector('input, select').focus()
  }, [])
  return <dialog ref={dialog} onClose={close} aria-labelledby="settings-title">
    <form onSubmit={e => {
      e.preventDefault()
      if (!valid) return
      apply(draft)
      dialog.current.close()
    }}>
      <div class="heading">
        <h2 id="settings-title">{draft.protocol.toUpperCase()} {t('settings', '设置')}</h2>
        <button type="button" class="restore" onClick={() => setDraft({ ...protocolDefaults[draft.protocol], latency: !mobile })}>{t('Restore defaults', '恢复默认设置')}</button>
      </div>
      <div class="fields">
        {udp && <>
          <div class="udp-target">
            <label>{t('Target Mbps', '目标速率 (Mbps)')}
              <input name="bitrate" inputMode="numeric" value={draft.bitrate} aria-invalid={!valid}
                aria-describedby="target-help" onInput={e => setDraft({ ...draft, bitrate: e.target.value })} />
            </label>
            {[10, 50, 100].map(bitrate => <button type="button" key={bitrate}
              aria-pressed={valid && Number(draft.bitrate) === bitrate} onClick={() => setDraft({ ...draft, bitrate })}>
              {bitrate}
            </button>)}
          </div>
          <p id="target-help" role={valid ? undefined : 'alert'}>{valid ?
            t('One UDP stream. Choose a preset or enter 1–1000 Mbps.', 'UDP 使用 1 条并行流。请选择预设值，或输入 1–1000 Mbps。') :
            t('Enter a whole target speed from 1 to 1000 Mbps.', '目标速率必须是 1–1000 之间的整数，单位为 Mbps。')}</p>
        </>}
        {Object.entries(options).filter(([key]) => key !== 'streams' || !udp).map(([name, [en, zh, choices]]) =>
          <label key={name}>{t(en, zh)}
            <select name={name} value={draft[name]} onChange={e =>
              setDraft({ ...draft, [name]: name === 'direction' ? e.target.value : Number(e.target.value) })}>
              {choices.map(v => <option key={v} value={v}>{directions[v] ?? (['duration', 'warmup'].includes(name) ? v + t(' s', ' 秒') : v)}</option>)}
            </select>
          </label>)}
        {!mobile && <><label>{t('Measure latency', '测量延迟')}<input type="checkbox" checked={draft.latency}
          onChange={e => setDraft({ ...draft, latency: e.target.checked })} /></label>
        <p>{t('Ping the server before and during transfers. Adds about 5 s to the test.',
          '在传输前和传输期间向服务端发送 ping 请求。测试时间会增加约 5 秒。')}</p></>}
        {draft.runs > 1 && <p>{t('Includes a 5 s pause between runs. Results show the median for each direction.',
          '每轮之间暂停 5 秒，结果显示各方向的中位数。')}</p>}
      </div>
      <div class="actions">
        <output>{t('About ', '约 ')}{seconds(draft)}{t(' s', ' 秒')}</output>
        <button type="button" onClick={() => dialog.current.close()}>{t('Cancel', '取消')}</button>
        <button class="primary" disabled={!valid}>{t('Apply', '应用')}</button>
      </div>
    </form>
  </dialog>
}

// Keep both strings until render so a visible validation error can change language.
const portError = ['Enter a port from 1024 to 65535.', '请输入 1024 到 65535 之间的端口号。']

function FieldError({ id, message }) {
  return message && <p class="field-error" id={id} role="alert">{t(...message)}</p>
}

function ServerFields({ discovery, host, addresses, update, advertise, setAdvertise, disabled, invalid }) {
  return <div class="bind">
    <label>{t('Network interface', '网络接口')}
      <select disabled={disabled} name="interface" aria-invalid={!!invalid.address}
        aria-describedby={invalid.address ? 'interface-error' : undefined} value={host.address || ''} onChange={e => update({ address: e.target.value })}>
        {!host.address && <option value="" disabled>{t('Choose an interface', '选择网络接口')}</option>}
        {addresses.map(a => <option key={a.address} value={a.address}>
          {a.address} · {a.address.startsWith('127.') ? t('This device only (Loopback)', '仅本机（回环）') : a.name}
        </option>)}
      </select>
    </label>
    <FieldError id="interface-error" message={invalid.address} />
    <label>{t('Server port', '服务端端口')}<input name="port" disabled={disabled} inputMode="numeric" value={host.port}
      aria-invalid={!!invalid.port} aria-describedby={invalid.port ? 'server-port-error' : undefined}
      onInput={e => update({ port: e.target.value })} /></label>
    <FieldError id="server-port-error" message={invalid.port} />
    {discovery && host.address && !host.address.startsWith('127.') && <label class="check">
      <input type="checkbox" checked={advertise} disabled={disabled}
        onChange={e => setAdvertise(e.target.checked)} />{t('Advertise with Bonjour', '通过 Bonjour 发布服务')}
    </label>}
  </div>
}

function ServerCode({ link }) {
  const { size, path } = useMemo(() => qrPath(link), [link])
  return <figure class="server-code">
    <svg role="img" aria-label={t('WiFi Test connection QR code', 'WiFi Test 连接二维码')}
      viewBox={`0 0 ${size} ${size}`} shape-rendering="crispEdges">
      <rect width={size} height={size} fill="white" />
      <path d={path} fill="black" />
    </svg>
    <figcaption>{t('Scan to fill in the server address and port in WiFi Test.',
      '扫码在 WiFi Test 应用中填入服务端地址和端口。')}</figcaption>
  </figure>
}

function ServerStatus({ task, address, port, addresses, offline, pending, running }) {
  const { linux, windows } = usePlatform()
  const [copied, setCopied] = useState(null)
  const open = !offline && !pending && ['listening', 'connected'].includes(task.phase)
  const external = !offline && task.externalServer
  const link = open && connectLink(task, addresses)
  const endpoint = open ? task.spec.address + ':' + task.spec.port : address + ':' + port
  async function copy() {
    try {
      await navigator.clipboard.writeText(endpoint)
      setCopied(true)
    } catch { setCopied(false) }
  }
  const status = offline ? t('Disconnected', '连接已断开') :
    pending && running ? t('Stopping server…', '正在停止服务…') :
    pending || task.phase === 'starting' ? t('Starting server…', '正在启动服务…') :
    external ? t('External iPerf3 server detected', '检测到其他程序启动的 iPerf3 服务') :
    ['complete', 'cancelled'].includes(task.phase) ? t('Server stopped', '服务已停止') :
    task.phase === 'listening' ? t('Waiting for a connection', '等待客户端连接') :
    task.phase === 'connected' ? t('Connected', '已连接') :
    task.phase === 'error' ? t('Unable to listen', '无法监听') : t('Ready to listen', '准备就绪，尚未监听')
  return <section class="listener" aria-label={t('Listener status', '监听状态')}>
    <h2 role="status" class={open ? 'open' : ''}><Icon name="server" />{status}</h2>
    {!offline && !pending && !external && !running && task.phase !== 'error' &&
      <p>{t(<>Choose <strong>Start server</strong> to accept connections. Switching to Client keeps the server running.</>,
        <>点击“<strong>启动服务</strong>”后开始接收连接。切回客户端后，服务会继续运行。</>)}</p>}
    {(open || external) && <>
      <code>{endpoint}</code>
      {open && task.peer && <p>{t('Client', '客户端')} · <code>{task.peer}</code></p>}
      {open && task.advertise && !task.discoveryError && <p>{t('Bonjour sharing on', '已通过 Bonjour 发布服务')}</p>}
      {external && <p>{t('Manage this listener in the app that started it.', '请在启动此服务的应用中管理它。')}</p>}
      <div class="copy-address">
        <button type="button" onClick={copy}>{t('Copy address', '复制地址')}</button>
        <span role="status">{copied !== null && (copied ? t('Copied', '已复制') :
          linux || windows ? t('Select the address and press Ctrl+C.', '请选择地址后按 Ctrl+C 复制。') :
          t('Select the address and press ⌘C.', '请选择地址后按 ⌘C 复制。'))}</span>
      </div>
      {link && <ServerCode link={link} />}
    </>}
  </section>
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

function ManagedServer({ listener, choose, stop, protection, disabled }) {
  const { address, port } = listener.current.spec
  const endpoint = address + ':' + port
  const open = !listener.offline && !listener.pending && listener.current.phase !== 'starting'
  return <section class="managed-server" aria-label={t('Server on this device', '本机')}>
    <div>
      <b role="status" class={open ? 'open' : ''}>
        {listener.offline ? t('Server disconnected', '服务端连接已断开') :
          listener.pending ? t('Stopping server…', '正在停止服务…') :
          listener.current.phase === 'starting' ? t('Starting server…', '正在启动服务…') :
          listener.current.phase === 'connected' ? t('Server connected', '客户端已连接') :
          t('Server listening', '服务端正在监听')}
      </b>
      <code>{endpoint}</code>
    </div>
    <div>
      <button type="button" class="advanced" disabled={disabled || !open} aria-label={t('Use ', '使用 ') + endpoint}
        onClick={() => choose({ address, port })}>{t('Use', '使用')}</button>
      <button type="button" class="advanced" disabled={!open || !!protection}
        aria-describedby={protection ? 'stop-reason' : undefined} onClick={stop}><Icon name="cancel" />{t('Stop server', '停止服务')}</button>
    </div>
    {protection && <p id="stop-reason">{protection}</p>}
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
  const { mobile, discovery } = capabilities(info?.platform)
  const settings = mobile ? { ...preferences[protocol], latency: false } : preferences[protocol]
  const [editing, setEditing] = useState(false)
  const [note, setNote] = useState('')
  const [advertise, setAdvertise] = useState(false)
  const [invalid, setInvalid] = useState({})
  const form = useRef()
  const settingsButton = useRef()
  const [modified, setModified] = useState(true)
  const [hostModified, setHostModified] = useState(false)
  const [notice, setNotice] = useState('')
  const addresses = server ? listener.info?.addresses ?? [] : info?.addresses ?? []
  const { current, pending, offline, error, running, locked, adapter } = server ? listener : test
  const { address = '', port } = server ? host : client
  const task = current?.id && (running || !(server ? hostModified : modified)) && !(pending && !running)
    ? current : { phase: 'idle', spec: settings }
  const preview = useNetwork(transport, address, !mobile && !!info?.available && !server && !offline && task.phase === 'idle')
  const self = task.spec.role === 'client' ? selfTest(task, addresses) : validAddress(address) && localAddress(address, addresses, server)
  const path = self ? 'Local Self-Test' : task.path || (validAddress(address) && preview?.path)
  const managed = listener.running ? listener.current.spec : null
  const protectedTest = !!managed && clientUsingListener(test, managed)
  const protection = protectedTest ? (test.offline || test.pending || !test.current
    ? t('Wait for the client status before stopping this server.', '请等待客户端状态更新后再停止服务。')
    : t('Finish or cancel the client test before stopping this server.', '请先完成或取消客户端测试，再停止服务。')) : ''
  const seenStatus = useRef(false)
  const [linkBusy, setLinkBusy] = useState(false)

  // The native wrapper owns the pending link. Once consumed, it must not
  // be replayed after a language switch, resume or dashboard replacement.
  useLayoutEffect(() => {
    if (!mobile) return
    window.wifiTestConnect = endpoint => {
      if (!test.current) return false
      if (!validEndpoint(endpoint)) return true
      if (test.locked || editing || form.current?.querySelector('dialog[open]')) {
        setLinkBusy(true)
        return true
      }
      setLinkBusy(false)
      update({ address: endpoint.address, port: endpoint.port })
      return true
    }
    return () => { delete window.wifiTestConnect }
  })

  useEffect(() => {
    if (!listener.info || listener.running) return
    const available = listener.info.addresses ?? []
    const first = initialInterface(listener.info.platform, available)
    if (host.address === undefined && first) setHost({ ...host, address: first.address })
    else if (host.address && !available.some(a => a.address === host.address)) {
      setHost({ ...host, address: '' })
      if (server) setInvalid({ address: ['The network address changed. Choose an interface again.', '网络地址已更改，请重新选择网络接口。'] })
    }
  }, [listener.info, listener.running])

  useEffect(() => {
    const snapshot = listener.current
    if (!snapshot?.id) return
    setHostModified(false)
    if (server) clearMessage()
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
    if (!server) clearMessage()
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
    setInvalid({})
  }
  function rejectFields(errors) {
    setInvalid(errors)
    requestAnimationFrame(() => form.current?.querySelector('[aria-invalid=true]')?.focus())
  }
  function change() {
    setLinkBusy(false)
    setNotice('')
    setModified(true)
  }
  function update(values) {
    setLinkBusy(false)
    const next = { ...client, ...values }
    setNotice('')
    setModified(true)
    setInvalid({
      address: !validAddress(next.address) && invalid.address,
      port: !validPort(next.port) && invalid.port,
    })
    setClient(next)
  }
  function applyPreset({ settings, client }) {
    if (test.locked) return
    change()
    setInvalid({})
    setProtocol(settings.protocol)
    setPreferences(previous => applySettings(previous, settings))
    setClient(client)
  }
  function reuse(preset) {
    applyPreset(preset)
    setNote('')
    requestAnimationFrame(() => form.current?.elements.namedItem('address')?.focus())
  }
  function editServer() {
    clearMessage()
    setHostModified(true)
  }
  const startLabel = server ? t('Start server', '启动服务') :
    task.phase === 'complete' ? t('Test again', '重新测试') : t('Start test', '开始测试')
  const fields = <ServerFields discovery={discovery} host={host} addresses={addresses} disabled={locked} invalid={invalid}
    update={values => {
      editServer()
      const next = { ...host, ...values }
      setInvalid({
        address: !next.address && invalid.address,
        port: !validPort(next.port) && invalid.port,
      })
      setHost(next)
    }}
    advertise={advertise} setAdvertise={value => { setNotice(''); setHostModified(true); setAdvertise(value) }} />

  function startServer() {
    if (!server || listener.locked) return
    editServer()
    const request = serverRequest(host, listener.info.addresses ?? [], discovery && advertise)
    if (!request) return rejectFields({
      address: !listener.info.addresses?.some(item => item.address === host.address) && ['Choose a network interface.', '请选择网络接口。'],
      port: !validPort(host.port) && portError,
    })
    listener.adapter.current.start(request)
  }
  function stopServer() {
    if (managed && !protectedTest) listener.adapter.current.cancel()
  }
  function selectRole(showServer) {
    if (server === showServer) return
    clearMessage()
    setServer(showServer)
  }
  function startClient(e) {
    e.preventDefault()
    // A port field can implicitly submit this form on Enter. Only activation
    // of the dedicated Start server button may open a listener.
    if (server || locked) return
    if (!validAddress(address) || !validPort(port)) return rejectFields({
      address: !validAddress(address) && ['Enter the server’s local IPv4 address.', '请输入服务端的局域网 IPv4 地址。'],
      port: !validPort(port) && portError,
    })
    clearMessage()
    test.adapter.current.start({ role: 'client', address, port: Number(port), ...settings, note: note.trim() })
  }

  const destination = address ? <code>{address}:{port}</code> : t('Server', '')
  return <Platform.Provider value={info?.platform ?? 'darwin'}><div class="native">
    <AppHeader><span class="engine-version">iPerf3{info?.engineVersion && ' ' + info.engineVersion}</span></AppHeader>
    {!current ? <article class="loading" role="status">{error ? messageText(error) : t('Connecting to WiFi Test…', '正在连接 WiFi Test…')}</article> :
      !info.available ? <article class="loading" role="alert">{messageText(info.error)}{' '}
        {t('Reinstall WiFi Test and reopen the app.',
          '请重新安装并打开 WiFi Test。')}</article> : <>
        {canHost && <div class="roles modes" role="group" aria-label={t('This device', '本机角色')}>
          <button type="button" aria-pressed={!server} onClick={() => selectRole(false)}>
            {t('Client', '客户端')}{test.offline ? <span>{t('Disconnected', '连接已断开')}</span> : test.running && <span>{t('Testing', '测试中')}</span>}
          </button>
          <button type="button" disabled={!listener.current} aria-pressed={server} onClick={() => selectRole(true)}>
            {t('Server', '服务端')}{listener.offline ? <span>{t('Disconnected', '连接已断开')}</span> :
              managed && <span>{listener.current.phase === 'starting' ? t('Starting…', '正在启动…') : t('Running', '运行中')}</span>}
          </button>
        </div>}
        <article class={running ? 'workspace busy' : 'workspace'}>
          <form ref={form} class="configuration" onSubmit={startClient}>
            {server ? <>
              <h2>{t('iPerf3 server', 'iPerf3 服务端')}</h2>
              {managed && <p id="stop-reason">{protection || t('Stop the server to change its settings.', '如需修改设置，请先停止服务。')}</p>}
            </> : <>
              <div class="roles protocols" role="group" aria-label={t('Protocol', '协议')}>
                {['tcp', 'udp'].map(key => <button type="button" key={key} disabled={locked}
                  aria-pressed={key === protocol} onClick={() => {
                    if (key === protocol) return
                    change()
                    setProtocol(key)
                  }}>{key.toUpperCase()}</button>)}
              </div>
              <div class="protocol-settings">
                <button ref={settingsButton} type="button" disabled={locked} aria-haspopup="dialog" class="advanced" onClick={() => setEditing(true)}>
                  <Icon name="settings" />{protocol.toUpperCase()} {t('settings', '设置')}
                </button>
              </div>
            </>}
            {server ? fields : <div class="endpoint">
              <label>{t('Server IPv4', '服务端 IPv4 地址')}
                <input name="address" disabled={locked} aria-invalid={!!invalid.address}
                  aria-describedby={invalid.address ? 'address-error' : undefined} placeholder="192.168.1.50" value={address} autoComplete="off"
                  onInput={e => {
                    const input = e.target.value.trim()
                    const pair = input.match(/^([\d.]+):(\d+)$/)
                    update(pair ? { address: pair[1], port: pair[2] } : { address: input })
                  }} />
              </label>
              <label>{t('Port', '端口')}<input name="port" disabled={locked} inputMode="numeric" value={port}
                aria-invalid={!!invalid.port} aria-describedby={invalid.port ? 'port-error' : undefined}
                onInput={e => update({ port: e.target.value })} /></label>
              <FieldError id="address-error" message={invalid.address} />
              <FieldError id="port-error" message={invalid.port} />
            </div>}
            {!server && <>
              {managed && <ManagedServer listener={listener} choose={update} disabled={locked}
                protection={protection} stop={stopServer} />}
              {listener.error && <p role="alert">{messageText(listener.error)}</p>}
              {!mobile && !locked && transport.localServers && <LocalServers key={managed ? listener.current.id : 'external'}
                engine={transport} choose={update} managed={managed} />}
              {discovery && !locked && transport.browse && <Discovery engine={transport} choose={update} />}
              <Profiles engine={transport} settings={settings} client={client} disabled={locked} apply={applyPreset} />
              <Profiles templates engine={transport} settings={settings} client={client} disabled={locked} apply={applyPreset} />
              <label>{t('Note (optional)', '备注（可选）')}<input disabled={locked} placeholder={t('Add a test note', '添加测试备注')} maxLength="240"
                value={note} onInput={e => { change(); setNote(e.target.value) }} /></label>
              <div class="route">
                <b>{path ? pathLabel(path) : t('This device', '本机')}</b>
                {destination && <>
                  <span aria-hidden="true">→</span>
                  {destination}
                </>}
              </div>
            </>}
            {task.discoveryError && <p role="alert">{messageText(task.discoveryError)}</p>}
            {linkBusy && <p class="warning" role="status">{t('The app was busy and kept the current address. Open the link again when ready.',
              '收到链接时正在测试或编辑，已保留原地址。请在空闲时重新打开链接。')}</p>}
            {mobile && !addresses.length && <p class="warning">{t('Connect to a local network to start a test.', '请连接局域网后再开始测试。')}</p>}
            {mobile && self && <p class="warning">{t('Enter the address of another device.', '请输入另一台设备的地址。')}</p>}
            {!mobile && (self || (server && address && !task.externalServer)) && <p class="warning">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
                <path d="M12 3 2 21h20L12 3ZM12 10v4m0 3v.2" />
              </svg>
              {self ? (server ? t('Only this device can connect. To allow another device, select a LAN address.',
                '仅限本机连接。如需允许其他设备连接，请选择局域网地址。') :
                t('Local test only. Traffic bypasses Wi-Fi.', '仅限本机自测，流量不经过 Wi-Fi。')) :
                t('Use a trusted network. Other devices may connect.', '其他设备可以连接，请仅在可信网络中使用。')}
            </p>}
            {(error || notice || task.error) && <p role="alert">{messageText(error || notice || task.error)}</p>}
            {task.phase === 'error' && !server && protocol === 'udp' && <p>{t('Check that both TCP and UDP can reach this port.', '请确认 TCP 和 UDP 均可访问此端口。')}</p>}
            {running ? <button type="button" class="stop" aria-describedby={server && managed ? 'stop-reason' : undefined} disabled={pending || offline || (server && protectedTest)}
              onClick={server ? stopServer : () => adapter.current.cancel()}>
              <Icon name="cancel" />{pending ? t('Stopping…', '正在停止…') : server ? t('Stop server', '停止服务') : t('Cancel', '取消')}
            </button> : <button type={server ? 'button' : 'submit'} class="primary" disabled={locked || (mobile && (self || !addresses.length))}
              onClick={server ? startServer : undefined}>
              <Icon name="play" />{pending ? (server ? t('Starting server…', '正在启动服务…') : t('Checking server…', '正在检查服务端…')) : startLabel}
            </button>}
          </form>
          {server ? <ServerStatus addresses={addresses} pending={pending} running={running} key={task.id} task={task} address={address} port={port} offline={offline} /> : <Display task={task} offline={offline} wifi={task.wifi ?? preview?.wifi} />}
        </article>
        {!server && current.saveError && <div class="save-error">
          <p role="alert">{t('Unable to save this test. Export JSON before starting another test.',
            '无法保存本次测试。请在开始新测试前导出 JSON。')} {messageText(current.saveError)}</p>
          <button class="advanced" onClick={() => exportResult(current)}>{t('Export JSON', '导出 JSON')}</button>
        </div>}
        {!server && transport.history && <History engine={transport} reuse={locked ? null : reuse} refresh={running ? null : current.savedAt || current.id} />}
      </>}
    {editing && !server && !locked && <Settings mobile={mobile} value={settings} apply={next => {
      change()
      setPreferences(previous => applySettings(previous, next))
    }} close={() => {
      setEditing(false)
      settingsButton.current?.focus()
    }} />}
  </div></Platform.Provider>
}
