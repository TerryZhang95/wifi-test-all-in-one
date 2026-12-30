/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { serverInfo } from './measure.js'
import { choices, defaults, directions, estimate, supported } from './settings.js'

const fields = {
  direction: 'Direction', duration: 'Duration per direction', blockBytes: 'Transfer block size',
  interval: 'Report interval', warmup: 'Warm-up per direction', runs: 'Runs', pause: 'Pause between runs',
}

function option(key, value) {
  switch (key) {
    case 'direction': return directions[value]
    case 'blockBytes': return !value ? 'Auto' : value === 1048576 ? '1 MiB' : value / 1024 + ' KiB'
    case 'interval': return value < 1000 ? value + ' ms' : value / 1000 + ' s'
    case 'runs': return value
    default: return value + ' s'
  }
}

export function Advanced({ settings, apply, close }) {
  const ref = useRef(null)
  const [draft, setDraft] = useState(settings)
  const [info, setInfo] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    ref.current.showModal()
    ref.current.querySelector('h2').focus()
    let active = true
    serverInfo().then(data => { if (active) setInfo(data) }, () => { if (active) setFailed(true) })
    return () => { active = false }
  }, [])

  const options = info && choices(draft, info)
  const valid = info && supported(draft, info)
  function submit(event) {
    event.preventDefault()
    if (valid) {
      apply(draft)
      ref.current.close()
    }
  }
  return <dialog ref={ref} aria-labelledby="advanced-title" onClose={close}>
    <form onSubmit={submit}>
      <div class="heading">
        <h2 tabIndex="-1" id="advanced-title">Advanced</h2>
        <button type="button" class="restore" onClick={() => setDraft(defaults)}>Restore defaults</button>
      </div>
      <div class="fields">
        {failed ? <p role="alert">Cannot load server limits. Check the connection and reopen Advanced.</p>
          : !info ? <p role="status">Checking server limits…</p>
          : Object.entries(fields).map(([key, label]) => {
            if (key === 'pause' && draft.runs === 1) return null
            const available = options[key].includes(draft[key])
            return <div key={key}>
              <label>{label}
                <select name={key} value={draft[key]} aria-invalid={!available}
                  aria-describedby={available ? undefined : 'advanced-invalid'}
                  onChange={e => setDraft({ ...draft, [key]: key === 'direction' ? e.target.value : Number(e.target.value) })}>
                  {!available && <option value={draft[key]} disabled>Unavailable</option>}
                  {options[key].map(n => <option key={n} value={n}>{option(key, n)}</option>)}
                </select>
              </label>
              {key === 'blockBytes' && draft.blockBytes > 0 &&
                <p>HTTP payload or server write size. Wi-Fi frame size is controlled by the network stack.</p>}
            </div>
          })}
        {info && !valid && <p id="advanced-invalid" role="alert">Change unavailable options to match this server.</p>}
      </div>
      <div class="actions">
        <output>About {estimate(draft)} s</output>
        <button type="button" onClick={() => ref.current.close()}>Cancel</button>
        <button class="primary" disabled={!valid} type="submit">Apply</button>
      </div>
    </form>
  </dialog>
}
