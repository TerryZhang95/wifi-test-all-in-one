/** @jsxImportSource preact */
import { useState } from 'preact/hooks'
import { t, pathLabel } from './i18n.js'
import { directions } from './settings.js'
import { validAddress } from './native.js'
import { historyFilters } from './history.js'

const initial = { from: '', to: '', protocol: '', phase: '', address: '', note: '' }

export function Filters({ apply, disabled, count }) {
  const [draft, setDraft] = useState(initial)
  const [invalid, setInvalid] = useState('')
  function field(name) {
    return { name: 'history-' + name, value: draft[name], disabled, 'aria-invalid': invalid === name,
      'aria-describedby': invalid === name ? 'filter-error' : undefined,
      onInput: e => {
        setInvalid('')
        setDraft({ ...draft, [name]: e.currentTarget.value })
      } }
  }
  function submit(event) {
    event.preventDefault()
    const address = draft.address.trim()
    const error = address && !validAddress(address) ? 'address' :
      draft.from && draft.to && draft.from > draft.to ? 'to' : ''
    setInvalid(error)
    if (error) event.currentTarget.elements.namedItem('history-' + error)?.focus()
    else apply(historyFilters(draft))
  }
  return <details class="history-filters">
    <summary>{t('Filter tests', '筛选测试')}{count > 0 && t(` · ${count} active`, ` · 已应用 ${count} 项`)}</summary>
    <form onSubmit={submit}>
      <label>{t('Saved from', '保存日期从')}<input type="date" {...field('from')} /></label>
      <label>{t('Through', '至（含当天）')}<input type="date" {...field('to')} /></label>
      <label>{t('Server IPv4 filter', '服务器 IPv4 筛选')}<input {...field('address')} placeholder="192.168.1.50" autoComplete="off" /></label>
      <label>{t('Protocol', '协议')}<select {...field('protocol')}>
        <option value="">{t('All protocols', '全部协议')}</option>
        <option value="tcp">TCP</option><option value="udp">UDP</option>
      </select></label>
      <label>{t('Status', '状态')}<select {...field('phase')}>
        <option value="">{t('All outcomes', '全部状态')}</option>
        <option value="complete">{t('Complete', '已完成')}</option>
        <option value="error">{t('Incomplete', '未完成')}</option>
        <option value="cancelled">{t('Cancelled', '已取消')}</option>
      </select></label>
      <label>{t('Note contains', '备注包含')}<input {...field('note')} maxLength="240" /></label>
      <div>
        <button type="submit" disabled={disabled}>{t('Apply filters', '应用筛选')}</button>
        <button type="button" disabled={disabled} onClick={() => {
          setDraft(initial)
          setInvalid('')
          apply({})
        }}>{t('Reset filters', '清除筛选')}</button>
      </div>
      {invalid && <p id="filter-error" role="alert">{invalid === 'to' ?
        t('Choose an end date on or after the starting date.', '结束日期不能早于开始日期。') :
        t('Enter a complete IPv4 address.', '请输入完整的 IPv4 地址。')}</p>}
    </form>
  </details>
}

const labels = {
  path: ['Network path', '网络路径'], address: ['Server', '服务器'], port: ['Port', '端口'],
  protocol: ['Protocol', '协议'], streams: ['Streams', '并行流数'], duration: ['Duration', '测试时长'],
  warmup: ['Warm-up', '预热时间'], direction: ['Direction', '方向'], runs: ['Runs', '轮数'],
  bitrate: ['Target rate', '目标速率'], latency: ['Latency measurement', '延迟测量'],
}

export function issueText({ index, reason, expected, actual }) {
  const prefix = t(`#${index + 1} · `, `第 ${index + 1} 条 · `)
  const problem = {
    pathSource: t('Different network path sources', '网络路径来源不同'),
    incomplete: t('Test incomplete', '测试未完成'), selfTest: t('Local self-test', '本机自测'),
    pathChanged: t('Network path changed', '网络路径已改变'), unknown: t('Unknown network path', '路径未知'),
  }[reason]
  if (problem) return prefix + problem
  function format(value) {
    if (value == null) return '—'
    if (reason === 'path') return pathLabel(value)
    if (reason === 'direction') return directions[value]
    if (reason === 'protocol') return value.toUpperCase()
    if (reason === 'latency') return value ? t('On', '开') : t('Off', '关')
    if (reason === 'duration' || reason === 'warmup') return value + t(' s', ' 秒')
    if (reason === 'bitrate') return value + ' Mbps'
    return value
  }
  return prefix + t(...labels[reason]) + t(` differs (${format(expected)} vs ${format(actual)})`,
    `不同（${format(expected)} 与 ${format(actual)}）`)
}
