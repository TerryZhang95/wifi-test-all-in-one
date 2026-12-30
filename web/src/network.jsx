/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks'
import { validAddress } from './native.js'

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
    <label class="check"><input type="checkbox" checked={enabled} onChange={e => {
      setPeers([])
      setError('')
      setEnabled(e.target.checked)
    }} />Find servers with Bonjour</label>
    {enabled && <>
      {error ? <p role="alert">{error} Check Local Network access or enter the address above.</p> :
        peers.length ? <label>Nearby servers
          <select value="" onChange={e => {
            const { address, port } = peers[Number(e.target.value)]
            choose({ address, port })
            setEnabled(false)
          }}>
            <option value="" disabled>Select a server</option>
            {peers.map(({ name, address, port }, i) =>
              <option key={address + ':' + port} value={i}>{name} · {address}:{port}</option>)}
          </select>
        </label> : <p>Searching… Check that the other Mac is sharing, or enter its address above.</p>}
    </>}
  </div>
}
