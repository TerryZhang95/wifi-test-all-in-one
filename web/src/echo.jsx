/** @jsxImportSource preact */
import { t, runLabel } from './i18n.js'
import { directions } from './settings.js'

export function EchoResults({ task }) {
  const report = task.echo
  if (report?.method !== 'udp-echo-qa' || !report.idle || !Array.isArray(report.loaded)) return null
  const ms = value => !task.pathChanged && Number.isFinite(value) ? value.toFixed(2) : '—'
  const phase = t('Phase', '阶段')
  const median = t('Median (ms)', '中位数 (ms)')
  const change = t('From idle (ms)', '较空闲变化 (ms)')
  const replies = t('Replies / planned', '回复 / 计划')
  return <div class="table-scroll" role="region" tabIndex={0} aria-label={t('UDP echo experiment', 'UDP 回显实验')}>
    <table>
      <caption>{t('Test build · UDP application RTT', '测试版 · UDP 应用层往返时间')}</caption>
      <thead><tr>{[phase, median, change, replies].map(title => <th scope="col" key={title}>{title}</th>)}</tr></thead>
      <tbody>{[report.idle, ...report.loaded].map((w, i) => w && <tr key={i}>
        <th scope="row">{i ? runLabel(w.run) + ' · ' + directions[w.direction] : t('Idle', '空闲')}</th>
        <td data-label={median}>{ms(w.medianMs)}</td>
        <td data-label={change}>{ms(w.deltaMs)}</td>
        <td data-label={replies}>{w.replies} / {w.planned}</td>
      </tr>)}</tbody>
    </table>
  </div>
}
