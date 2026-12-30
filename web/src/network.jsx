/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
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
    }} />Find servers with Bonjour</label>
    {enabled && <>
      {error ? <p role="alert">{error} Check Local Network access or enter the address above.</p> :
        peers.length ? <div class="local-servers" role="group" aria-label="Nearby servers">
          <p role="status">Nearby servers · {peers.length}</p>
          {peers.map(({ name, address, port }) => <div key={address + ':' + port}>
            <div class="peer-name"><b>{name}</b><code>{address}:{port}</code></div>
            <button type="button" aria-label={'Use ' + address + ':' + port} onClick={() => {
              choose({ address, port })
              setEnabled(false)
              toggle.current.focus()
            }}>Use</button>
          </div>)}
        </div> : <p role="status">Searching… Check that the other Mac is sharing, or enter its address above.</p>}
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
      catch { data = { error: 'Could not check iPerf3 on this Mac.' } }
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
  if (managed && !servers.length && !result?.error) return null
  return <div class="local-servers" role="group" aria-label="External iPerf3 servers">
    <div>
      <p role={result?.error ? 'alert' : 'status'}>{!result ? 'Checking this Mac…' : result.error ||
        (servers.length ? 'External iPerf3 on this Mac' : 'No local iPerf3 listener')}</p>
      <button type="button" class="advanced" aria-label="Refresh local servers" aria-disabled={!result}
        onClick={() => {
          if (!result) return
          setResult(undefined)
          setRevision(n => n + 1)
        }}>Refresh</button>
    </div>
    {servers.map(({ address, port }) => <div key={address + ':' + port}>
      <code>{address}:{port}</code>
      <button type="button" class="advanced" aria-label={'Use ' + address + ':' + port}
        onClick={() => choose({ address, port })}>Use</button>
    </div>)}
  </div>
}
