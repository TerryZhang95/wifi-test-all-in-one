/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { validAddress, validPort } from './native.js'
import { directions } from './settings.js'
import './profiles.css'

function specFor(settings, client) {
  const { protocol, direction, duration, streams, warmup, runs, latency, bitrate } = settings
  return { role: 'client', address: client.address, port: Number(client.port), protocol, direction,
    duration, streams, warmup, runs, latency, bitrate }
}

export function Profiles({ engine, settings, client, disabled, apply }) {
  const dialog = useRef()
  const trigger = useRef()
  const [message, setMessage] = useState('')
  const [items, setItems] = useState([])
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const generation = useRef(0)

  // The native host persists profiles even if its dashboard port changes.
  // Loading the list must never apply settings or start a test.
  async function refresh() {
    const id = ++generation.current
    try {
      const data = await engine.profiles()
      if (id === generation.current) {
        setItems(data.profiles)
        setError('')
      }
    } catch (e) {
      if (id === generation.current) setError(e.message)
    }
  }

  useEffect(() => {
    if (!engine.profiles) return
    refresh()
    function resume() { if (!dialog.current?.open) refresh() }
    window.addEventListener('focus', resume)
    return () => { ++generation.current; window.removeEventListener('focus', resume) }
  }, [engine])
  useEffect(() => { if (disabled) dialog.current?.close() }, [disabled])
  if (!engine.profiles) return null

  const active = items.find(p => p.id === selected)
  const spec = specFor(settings, client)
  const matches = active && Object.entries(active.spec).every(([key, value]) =>
    (key === 'address' && !value) || spec[key] === value)
  const full = items.length >= 3
  const locked = disabled || !!busy
  function useProfile(id) {
    const entry = items.find(p => p.id === id)
    if (!entry || locked) return
    const { role, address, port, ...values } = entry.spec
    setSelected(id)
    setMessage('Applied “' + entry.name + '”.')
    apply({ settings: values, client: { address: address || client.address, port } })
    setError('')
  }
  async function mutate(op, entry) {
    if (locked) return
    if (op !== 'delete') {
      if (client.address && !validAddress(client.address)) return setError('Check the server IPv4 address.')
      if (!validPort(client.port)) return setError('Enter a port from 1024 to 65535.')
    }
    if (entry && !confirm(op === 'delete' ? 'Delete profile “' + entry.name + '”?' :
      'Replace “' + entry.name + '” with the current client settings?')) return
    ++generation.current
    setBusy(op)
    setMessage('')
    setError('')
    try {
      const data = op === 'delete' ? await engine.deleteProfile(entry.id) :
        await engine.saveProfile({ id: entry?.id, name: entry?.name ?? name.trim(), spec: specFor(settings, client) })
      setItems(data.profiles)
      if (op === 'delete') {
        setMessage('Deleted “' + entry.name + '”.')
        requestAnimationFrame(() => dialog.current?.querySelector('input, h2')?.focus())
      } else {
        setMessage(op === 'create' ? 'Profile saved.' : 'Profile replaced.')
        dialog.current?.close()
      }
    } catch (e) {
      if (e.rejected) await refresh()
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  return <div class="profile-picker">
    {items.length > 0 && <select aria-label="Use profile" disabled={locked} value={matches ? selected : ''}
      onChange={e => useProfile(e.currentTarget.value)}>
      <option value="" disabled>Use profile</option>
      {items.map(p => <option key={p.id} value={p.id}>{p.name} · {p.spec.protocol.toUpperCase()}</option>)}
    </select>}
    <button ref={trigger} type="button" class="advanced" aria-haspopup="dialog" disabled={locked} onClick={() => {
      setName('')
      setMessage('')
      dialog.current.showModal()
      dialog.current.querySelector('input')?.focus()
      refresh()
    }}>{full ? 'Manage profiles' : 'Save profile'}</button>
    <span class="profile-feedback" role="status">{message}</span>
    {error && !dialog.current?.open && <p role="alert">{error}</p>}
    <dialog ref={dialog} class="profile-dialog" aria-labelledby="profile-title"
      onCancel={e => { if (busy) e.preventDefault() }} onClose={() => {
        setError('')
        trigger.current?.focus()
      }}>
      <div class="heading">
        <h2 id="profile-title" tabIndex="-1">Saved profiles ({items.length}/3)</h2>
        <button type="button" class="restore" disabled={!!busy} onClick={() => dialog.current.close()}>Close</button>
      </div>
      <div class="profile-body">
        {!full && <div class="profile-create">
          <label>Profile name<input value={name} maxLength="40" disabled={locked}
            onInput={e => setName(e.currentTarget.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault()
                if (name.trim()) mutate('create')
              }
            }} /></label>
          <button type="button" class="primary" disabled={locked || !name.trim()} onClick={() => mutate('create')}>
            {busy === 'create' ? 'Saving…' : 'Save'}
          </button>
        </div>}
        {error && <p role="alert">{error}</p>}
        <p role="status">{busy === 'delete' ? 'Deleting…' : busy === 'replace' ? 'Replacing…' : message}</p>
        {items.map(({ id, name, spec }) => <div key={id} class="profile-entry">
          <b>{name}</b>
          <span>{spec.protocol.toUpperCase()} · {directions[spec.direction]} · {spec.duration} s × {spec.runs}
            {spec.protocol === 'udp' ? ' · ' + spec.bitrate + ' Mbps' :
              ' · ' + spec.streams + (spec.streams === 1 ? ' stream' : ' streams')}</span>
          <code>{spec.address ? spec.address + ':' + spec.port : 'Port ' + spec.port}</code>
          <div>
            <button type="button" aria-label={'Replace ' + name} disabled={locked}
              onClick={() => mutate('replace', { id, name })}>Replace</button>
            <button type="button" class="danger" aria-label={'Delete ' + name} disabled={locked}
              onClick={() => mutate('delete', { id, name })}>Delete</button>
          </div>
        </div>)}
      </div>
    </dialog>
  </div>
}
