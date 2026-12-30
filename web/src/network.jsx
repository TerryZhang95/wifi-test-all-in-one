/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { messageText, t } from './i18n.js'
import { sameEndpoint, validAddress } from './native.js'

export function useNetwork(engine, address, enabled) {
  const [preview, setPreview] = useState()
  const target = validAddress(address) ? address : ''
  useEffect(() => {
    if (!enabled || !engine.network) return
    let timer, closed = false
    async function refresh() {
      let data
      try { data = await engine.network(target) }
      catch { data = { path: 'Unknown' } }
      if (closed) return
      setPreview({ target, ...data })
      timer = setTimeout(refresh, 5000)
    }
    timer = setTimeout(refresh, 200)
    return () => { closed = true; clearTimeout(timer) }
  }, [engine, enabled, target])
  return enabled && preview?.target === target ? preview : null
}

export function Discovery({ engine, choose }) {
  const toggle = useRef()
  const [enabled, setEnabled] = useState(false)
  const [peers, setPeers] = useState([])
  const [error, setError] = useState('')
  useEffect(() => {
    if (!enabled) return
    let timer, closed = false
    async function refresh() {
      try {
        const data = await engine.peers()
        if (closed) return
        setPeers(data.peers ?? [])
        setError(data.error ?? '')
        timer = setTimeout(refresh, 2400)
      } catch (e) {
        if (!closed) { setPeers([]); setError(e.message) }
      }
    }
    const started = engine.browse(true)
    started.then(() => { if (!closed) refresh() }, e => { if (!closed) setError(e.message) })
    return () => {
      closed = true
      clearTimeout(timer)
      engine.browse(false).catch(() => {})
    }
  }, [enabled, engine])
  return <div class="discovery">
    <label class="check"><input ref={toggle} type="checkbox" checked={enabled} onChange={e => {
      setPeers([])
      setError('')
      setEnabled(e.target.checked)
    }} />{t('Find servers with Bonjour', '通过 Bonjour 查找服务端')}</label>
    {enabled && <>
      {error ? <p role="alert">{messageText(error)} {t('Check Local Network access or enter the address above.',
        '请检查本地网络访问权限，或在上方手动输入地址。')}</p> :
        peers.length ? <div class="local-servers" role="group" aria-label={t('Nearby servers', '附近的服务端')}>
          <p role="status">{t('Nearby servers', '附近的服务端')} · {peers.length}</p>
          {peers.map(({ name, address, port }) => <div key={address + ':' + port}>
            <div class="peer-name"><b>{name}</b><code>{address}:{port}</code></div>
            <button type="button" aria-label={t('Use ', '使用 ') + address + ':' + port} onClick={() => {
              choose({ address, port })
              setEnabled(false)
              toggle.current.focus()
            }}>{t('Use', '使用')}</button>
          </div>)}
        </div> : <p role="status">{t('Searching… Check that the other Mac is sharing, or enter its address above.',
          '正在搜索… 请确认另一台 Mac 已通过 Bonjour 发布服务，或在上方手动输入地址。')}</p>}
    </>}
  </div>
}

// A local listener does not need Bonjour. Reading the host's socket list
// does not use a connection, including when the server accepts only one.
export function LocalServers({ engine, choose, managed }) {
  const [result, setResult] = useState()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let timer, closed = false, checking = false
    async function refresh() {
      clearTimeout(timer)
      if (document.hidden || closed || checking) return
      checking = true
      let data
      try { data = await engine.localServers() }
      catch { data = { unavailable: true } }
      checking = false
      if (closed) return
      setResult(data)
      timer = setTimeout(refresh, 5000)
    }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    return () => {
      closed = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [engine, revision])
  const servers = (result?.servers ?? []).filter(server => !sameEndpoint(server, managed))
  const failure = result?.unavailable ? t('Could not check iPerf3 on this Mac.', '无法检查本机的 iPerf3 服务。') :
    result?.error && messageText(result.error)
  if (managed && !servers.length && !failure) return null
  return <div class="local-servers" role="group" aria-label={t('External iPerf3 servers', '其他程序启动的 iPerf3 服务')}>
    <div>
      <p role={failure ? 'alert' : 'status'}>{!result ? t('Checking this Mac…', '正在检查本机…') : failure ||
        (servers.length ? t('External iPerf3 on this Mac', '本机的外部 iPerf3 服务') :
          t('No local iPerf3 listener', '本机没有正在监听的 iPerf3 服务'))}</p>
      <button type="button" class="advanced" aria-label={t('Refresh local servers', '刷新本机服务端列表')} aria-disabled={!result}
        onClick={() => {
          if (!result) return
          setResult(undefined)
          setRevision(n => n + 1)
        }}>{t('Refresh', '刷新')}</button>
    </div>
    {servers.map(({ address, port }) => <div key={address + ':' + port}>
      <code>{address}:{port}</code>
      <button type="button" class="advanced" aria-label={t('Use ', '使用 ') + address + ':' + port}
        onClick={() => choose({ address, port })}>{t('Use', '使用')}</button>
    </div>)}
  </div>
}
