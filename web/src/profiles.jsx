/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { validAddress, validPort } from './native.js'
import { directions } from './settings.js'
import { messageText, t } from './i18n.js'
import './profiles.css'

function specFor(settings, client) {
  const { protocol, direction, duration, streams, warmup, runs, latency, bitrate } = settings
  return { role: 'client', address: client.address, port: Number(client.port), protocol, direction,
    duration, streams, warmup, runs, latency, bitrate }
}

export function Profiles({ engine, settings, client, disabled, apply, templates = false }) {
  const [list, save, remove] = templates ? [engine.templates, engine.saveTemplate, engine.deleteTemplate] :
    [engine.profiles, engine.saveProfile, engine.deleteProfile]
  const title = templates ? 'template-title' : 'profile-title'
  const capacity = templates ? 12 : 3
  const [renaming, setRenaming] = useState(null)
  const [includeAddress, setIncludeAddress] = useState(true)
  const dialog = useRef()
  const trigger = useRef()
  // Preserve the original name while rendering past feedback in the current language.
  const [feedback, setFeedback] = useState(null)
  const message = feedback && t(...feedback)
  const [items, setItems] = useState([])
  const [selected, setSelected] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [failure, setError] = useState('')
  const error = Array.isArray(failure) ? t(...failure) : failure && messageText(failure)
  const generation = useRef(0)

  // The native host persists profiles even if its dashboard port changes.
  // Loading the list must never apply settings or start a test.
  async function refresh() {
    const id = ++generation.current
    try {
      const data = await list()
      if (id === generation.current) {
        setItems(data.profiles)
        setError('')
      }
    } catch (e) {
      if (id === generation.current) setError(e.message)
    }
  }

  useEffect(() => {
    if (!list) return
    refresh()
    function resume() { if (!dialog.current?.open) refresh() }
    window.addEventListener('focus', resume)
    return () => { ++generation.current; window.removeEventListener('focus', resume) }
  }, [engine, templates])
  useEffect(() => { if (disabled) dialog.current?.close() }, [disabled])
  if (!list) return null

  const active = items.find(p => p.id === selected)
  const spec = specFor(settings, client)
  const matches = active && Object.entries(active.spec).every(([key, value]) =>
    (key === 'address' && !value) || spec[key] === value)
  const full = items.length >= capacity
  const locked = disabled || !!busy
  function useProfile(id) {
    const entry = items.find(p => p.id === id)
    if (!entry || locked) return
    const { role, address, port, ...values } = entry.spec
    setSelected(id)
    setFeedback(['Applied “' + entry.name + '”.', '已应用“' + entry.name + '”。'])
    apply({ settings: values, client: { address: address || client.address, port } })
    setError('')
  }
  async function mutate(op, entry) {
    if (locked) return
    const target = includeAddress ? client : { ...client, address: '' }
    if (op === 'replace' || op === 'create') {
      if (target.address && !validAddress(target.address)) return setError(['Check the server IPv4 address.', '请检查服务端的 IPv4 地址。'])
      if (!validPort(target.port)) return setError(['Enter a port from 1024 to 65535.', '请输入 1024 到 65535 之间的端口号。'])
    }
    if (op === 'delete' && !confirm(t('Delete “' + entry.name + '”?', '确定要删除“' + entry.name + '”吗？'))) return
    if (op === 'replace' && !confirm(t('Replace “' + entry.name + '” with the current client settings?',
      '确定要用当前客户端设置覆盖“' + entry.name + '”吗？'))) return
    ++generation.current
    setBusy(op)
    setFeedback(null)
    setError('')
    try {
      const data = op === 'delete' ? await remove(entry.id) : await save({
        id: entry?.id, name: op === 'replace' ? entry.name : name.trim(),
        spec: op === 'rename' ? entry.spec : specFor(settings, target),
      })
      setItems(data.profiles)
      if (op === 'delete') {
        setFeedback(['Deleted “' + entry.name + '”.', '已删除“' + entry.name + '”。'])
        requestAnimationFrame(() => dialog.current?.querySelector('input, h2')?.focus())
      } else {
        setFeedback(templates ? (op === 'rename' ? ['Template renamed.', '模板已改名。'] : ['Template saved.', '模板已保存。']) :
          op === 'create' ? ['Profile saved.', '配置已保存。'] : ['Profile replaced.', '配置已覆盖。'])
        dialog.current?.close()
      }
    } catch (e) {
      if (e.rejected) {
        await refresh()
        if (renaming) setName('')
        setRenaming(null)
      }
      setError(e.message)
    } finally {
      setBusy('')
    }
  }

  const chooseLabel = templates ? t('Use template', '使用模板') : t('Use profile', '使用配置')
  function saveNamed() {
    if (name.trim()) mutate(renaming ? 'rename' : 'create', renaming)
  }
  return <div class="profile-picker">
    {items.length > 0 && <select aria-label={chooseLabel} disabled={locked} value={matches ? selected : ''}
      onChange={e => useProfile(e.currentTarget.value)}>
      <option value="" disabled>{chooseLabel}</option>
      {items.map(p => <option key={p.id} value={p.id}>{p.name} · {p.spec.protocol.toUpperCase()}</option>)}
    </select>}
    <button ref={trigger} type="button" class="advanced" aria-haspopup="dialog" disabled={locked} onClick={() => {
      setName('')
      setIncludeAddress(true)
      setRenaming(null)
      setFeedback(null)
      dialog.current.showModal()
      requestAnimationFrame(() => dialog.current?.querySelector('.profile-create input, h2')?.focus())
      refresh()
    }}>{templates ? t('Templates', '模板库') : full ? t('Manage profiles', '管理配置') : t('Save profile', '保存配置')}</button>
    <span class="profile-feedback" role="status">{message}</span>
    {error && !dialog.current?.open && <p role="alert">{error}</p>}
    <dialog ref={dialog} class="profile-dialog" aria-labelledby={title}
      onCancel={e => { if (busy) e.preventDefault() }} onClose={() => {
        setError('')
        trigger.current?.focus()
      }}>
      <div class="heading">
        <h2 id={title} tabIndex="-1">{templates ? t('Templates', '模板库') : t('Saved profiles', '已保存的配置')} ({items.length}/{capacity})</h2>
        <button type="button" class="restore" disabled={!!busy} onClick={() => dialog.current.close()}>{t('Close', '关闭')}</button>
      </div>
      <div class="profile-body">
        {templates && !renaming && <label class="check template-address"><input type="checkbox" disabled={locked || !client.address}
          checked={includeAddress && !!client.address} onChange={e => setIncludeAddress(e.currentTarget.checked)} />
          {t('Include address when saving or replacing', '保存或覆盖时包含服务器地址')}</label>}
        {(!full || renaming) && <div class="profile-create">
          <label>{renaming ? t('New name', '新名称') : templates ? t('Template name', '模板名称') : t('Profile name', '配置名称')}<input value={name} maxLength="40" disabled={locked}
            onInput={e => setName(e.currentTarget.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.isComposing) {
                e.preventDefault()
                saveNamed()
              }
            }} /></label>
          <button type="button" class="primary" disabled={locked || !name.trim()} onClick={saveNamed}>
            {busy === 'create' ? t('Saving…', '正在保存…') : renaming ? t('Rename', '确认改名') : t('Save', '保存')}
          </button>
          {renaming && <button type="button" disabled={locked} onClick={() => {
            setRenaming(null)
            setName('')
            setError('')
          }}>{t('Cancel', '取消')}</button>}
        </div>}
        {error && <p role="alert">{error}</p>}
        <p role="status">{busy === 'delete' ? t('Deleting…', '正在删除…') : busy === 'replace' ? t('Replacing…', '正在覆盖…') : message}</p>
        {items.map(({ id, name, spec }) => <div key={id} class="profile-entry">
          <b>{name}</b>
          <span>{spec.protocol.toUpperCase()} · {directions[spec.direction]} · {spec.duration}{t(' s × ', ' 秒 × ')}{spec.runs}{t('', ' 轮')}
            {spec.protocol === 'udp' ? ' · ' + spec.bitrate + ' Mbps' :
              ' · ' + spec.streams + t(spec.streams === 1 ? ' stream' : ' streams', ' 条并行流')}</span>
          <code>{spec.address ? spec.address + ':' + spec.port : t('Port ', '端口 ') + spec.port}</code>
          <div>
            {templates && <button type="button" aria-label={t('Rename ', '改名 ') + name} disabled={locked || !!renaming}
              onClick={() => {
                setRenaming({ id, name, spec })
                setName(name)
                setError('')
                requestAnimationFrame(() => dialog.current?.querySelector('.profile-create input')?.focus())
              }}>{t('Rename', '改名')}</button>}
            <button type="button" aria-label={t('Replace ', '覆盖 ') + name} disabled={locked || !!renaming}
              onClick={() => mutate('replace', { id, name })}>{t('Replace', '覆盖')}</button>
            <button type="button" class="danger" aria-label={t('Delete ', '删除 ') + name} disabled={locked || !!renaming}
              onClick={() => mutate('delete', { id, name })}>{t('Delete', '删除')}</button>
          </div>
        </div>)}
      </div>
    </dialog>
  </div>
}
