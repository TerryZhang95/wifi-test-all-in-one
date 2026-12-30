/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from './i18n.js'
import { serverInfo } from './measure.js'
import { choices, defaults, directions, estimate, supported } from './settings.js'

function option(key, value) {
  switch (key) {
    case 'direction': return directions[value]
    case 'blockBytes': return !value ? t('Auto', '自动') : value === 1048576 ? '1 MiB' : value / 1024 + ' KiB'
    case 'interval': return value < 1000 ? value + ' ms' : value / 1000 + ' s'
    case 'runs': return value
    default: return value + t(' s', ' 秒')
  }
}

export function Advanced({ settings, apply, close }) {
  const fields = {
    direction: t('Direction', '方向'), duration: t('Duration per direction', '单向测试时长'),
    blockBytes: t('Transfer block size', '传输块大小'), interval: t('Report interval', '采样间隔'),
    warmup: t('Warm-up per direction', '单向预热时间'), runs: t('Runs', '测试轮数'), pause: t('Pause between runs', '轮间暂停'),
  }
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
        <h2 tabIndex="-1" id="advanced-title">{t('Advanced', '高级设置')}</h2>
        <button type="button" class="restore" onClick={() => setDraft(defaults)}>{t('Restore defaults', '恢复默认设置')}</button>
      </div>
      <div class="fields">
        {failed ? <p role="alert">{t('Cannot load server limits. Check the connection and reopen Advanced.', '无法获取服务端的参数限制，请检查连接并重新打开高级设置。')}</p>
          : !info ? <p role="status">{t('Checking server limits…', '正在检查服务端的参数限制…')}</p>
          : Object.entries(fields).map(([key, label]) => {
            if (key === 'pause' && draft.runs === 1) return null
            const available = options[key].includes(draft[key])
            return <div key={key}>
              <label>{label}
                <select name={key} value={draft[key]} aria-invalid={!available}
                  aria-describedby={available ? undefined : 'advanced-invalid'}
                  onChange={e => setDraft({ ...draft, [key]: key === 'direction' ? e.target.value : Number(e.target.value) })}>
                  {!available && <option value={draft[key]} disabled>{t('Unavailable', '不可用')}</option>}
                  {options[key].map(n => <option key={n} value={n}>{option(key, n)}</option>)}
                </select>
              </label>
              {key === 'blockBytes' && draft.blockBytes > 0 &&
                <p>{t('HTTP payload or server write size. Wi-Fi frame size is controlled by the network stack.', '此设置控制 HTTP 载荷或服务端写入的数据量。Wi-Fi 帧大小由网络协议栈决定。')}</p>}
            </div>
          })}
        {info && !valid && <p id="advanced-invalid" role="alert">{t('Change unavailable options to match this server.', '请将不可用的选项改为服务端支持的值。')}</p>}
      </div>
      <div class="actions">
        <output>{t(`About ${estimate(draft)} s`, `约 ${estimate(draft)} 秒`)}</output>
        <button type="button" onClick={() => ref.current.close()}>{t('Cancel', '取消')}</button>
        <button class="primary" disabled={!valid} type="submit">{t('Apply', '应用')}</button>
      </div>
    </form>
  </dialog>
}
