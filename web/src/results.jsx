/** @jsxImportSource preact */
import { usePlatform } from './platform.js'
import { useEffect, useRef, useState } from 'preact/hooks'
import { active, comparisonIssues, localTime, receiverRow, reusableSettings, summary } from './native.js'
import { allHistoryIDs, exportStem, historyPage, matchesFilters, removeRecords, selectRecords } from './history.js'
import { samplesCSV } from './sample-csv.js'
import { Filters, issueText } from './history-filters.jsx'
import { EchoResults } from './echo.jsx'
import './measurements.css'
import './history.css'
import './wifi-report.css'
import { messageText, pathLabel, runLabel, t } from './i18n.js'
import { directions } from './settings.js'
import { Icon, format } from './display.jsx'
import { ComparisonChart, SpeedChart } from './chart.jsx'

const phases = {
  idle: ['Ready', '就绪'],
  latency: ['Measuring idle latency', '正在测量空闲延迟'],
  starting: ['Connecting…', '正在连接…'],
  warmup: ['Warming up', '正在预热'],
  pause: ['Between runs', '轮次间暂停'],
  cancelled: ['Cancelled', '已取消'],
  error: ['Incomplete', '未完成'],
  complete: ['Complete', '已完成'],
}

function phaseLabel(phase) {
  return t(...(phases[phase] ?? phases.error))
}

function metric(value, unit) {
  return value == null ? '—' : value + (unit ?? '')
}

const categories = [
  ['phy', 'PHY', '无线制式'], ['band', 'Band', '频段'], ['channel', 'Channel', '信道'],
  ['width', 'Width', '信道宽度', ' MHz'], ['frequency', 'Frequency', '频率', ' MHz'],
]
const readings = [
  ['rssi', 'RSSI', '信号强度 RSSI', ' dBm'], ['noise', 'Noise', '噪声', ' dBm'],
  ['snr', 'SNR', '信噪比 SNR', ' dB'], ['txRate', 'Tx Link Rate', '发送链路速率', ' Mbps'],
  ['rxRate', 'Rx Link Rate', '接收链路速率', ' Mbps'],
]

function RadioSummary({ report }) {
  const fields = [
    ['min', t('Min', '最小值')], ['avg', t('Avg', '平均值')],
    ['max', t('Max', '最大值')], ['count', t('Samples', '样本数')],
  ]
  const available = readings.filter(([key]) => report[key]?.count > 0)
  const start = localTime(report.firstAt)
  const end = localTime(report.lastAt)
  const sameDay = start.slice(0, 10) === end.slice(0, 10)
  return <>
    <div class="radio-period">
      {report.sampleCount} {t(report.sampleCount === 1 ? 'sample' : 'samples', '个样本')}
      {report.firstAt && <> · {start}{end !== start && report.lastAt && ' – ' + (sameDay ? end.slice(11) : end)}</>}
    </div>
    {categories.filter(([key]) => Array.isArray(report[key]) && report[key].length).map(([key, en, zh, unit]) => <div key={key}>{t(en, zh)}
      <b>{report[key].map(v => metric(v, unit)).join(t(', ', '、'))}</b>
    </div>)}
    {available.length > 0 && <div class="table-scroll">
      <table aria-label={t('Wi-Fi sample statistics', 'Wi-Fi 采样统计')}>
        <thead><tr><th scope="col">{t('Metric', '指标')}</th>
          {fields.map(([field, label]) => <th key={field} scope="col">{label}</th>)}</tr></thead>
        <tbody>{available.map(([key, en, zh, unit]) => {
          const stats = report[key]
          return <tr key={key}>
            <th scope="row">{t(en, zh)} ({unit.trim()})</th>
            {fields.map(([field, label]) =>
              <td key={field} data-label={label}>
                {stats?.count > 0 && Number.isFinite(stats[field]) ? Number(stats[field].toFixed(2)) : '—'}
              </td>)}
          </tr>
        })}</tbody>
      </table>
    </div>}
  </>
}

function Radio({ task, wifi, detail }) {
  const path = task.selfTest ? 'Local Self-Test' : task.path
  const source = task.wifiReport?.source || wifi?.source || task.wifiSamples?.find(s => s.wifi?.source)?.wifi.source
  const label = {
    synthetic: t('Synthetic samples', '合成样本'),
    emulator: t('Emulator readings', '模拟器读数'),
    device: t('Device readings', '设备读数'),
  }[source]
  const title = t('Wi-Fi environment', 'Wi-Fi 环境')
  return <section class="radio" aria-label={title}>
    <div class="radio-heading">
      <h3>{title}{label && ' · ' + label}</h3>
      {path && <span>{t('Test path', '测试路径')} · {pathLabel(path)}</span>}
    </div>
    {detail && task.wifiReport?.sampleCount > 0 ? <RadioSummary report={task.wifiReport} /> :
      wifi ? [...categories, ...readings].filter(([key]) => wifi[key] != null).map(([key, en, zh, unit]) =>
        <div key={key}>{t(en, zh)}<b>{metric(wifi[key], unit)}</b></div>) :
        <span class="radio-empty">{detail ? t('No Wi-Fi samples recorded', '本次测试未记录 Wi-Fi 样本') :
          t('Wi-Fi readings unavailable', '无法获取 Wi-Fi 读数')}</span>}
  </section>
}

function exportSamples(record) {
  download(exportStem(record) + '.csv', samplesCSV(record), 'text/csv;charset=utf-8')
}

export function exportResult(record) {
  if (!confirm(t('The file includes network addresses and your note. Download a JSON copy?',
    '文件包含网络地址和备注。要下载 JSON 副本吗？'))) return
  download(exportStem(record) + '.json', JSON.stringify(record, null, 2), 'application/json')
}

function download(filename, content, type) {
  if (window.WiFiTestAndroid?.exportFile) return window.WiFiTestAndroid.exportFile(filename, content)
  const share = window.webkit?.messageHandlers?.wifiExport
  if (share) return share.postMessage({ name: filename, content })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([content], { type }))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function Latency({ task }) {
  if (!task.spec.latency) return null
  const values = task.results?.filter(r => r.run === task.run) ?? []
  const ms = v => task.pathChanged || !Number.isFinite(v) ? '—' : format(v) + ' ms'
  return <div class="rtt">
    <div>{t('Idle RTT', '空闲往返延迟')} <b>{ms(task.idleMs)}</b></div>
    <div>{t('Loaded RTT', '负载往返延迟')}{task.spec.runs > 1 && task.run ? ' · ' + runLabel(task.run) : ''}
      <div class="rtt-values">
        {['download', 'upload'].filter(d => task.spec.direction === 'both' || d === task.spec.direction).map(d =>
          <b key={d}><span class="result-sr">{directions[d]}</span>
            <span aria-hidden="true">{d === 'download' ? '↓' : '↑'}</span> {ms(values.find(r => r.direction === d)?.loadedMs)}
          </b>)}
      </div>
    </div>
  </div>
}

function ResultTable({ task }) {
  const udp = task.spec.protocol === 'udp'
  if (!task.results?.length) return null
  const rtt = t('RTT (ms)', '往返延迟 (ms)')
  const loss = t('Lost / total', '丢包数 / 总包数')
  const jitter = t('Jitter (ms)', '抖动 (ms)')
  const { bitrate, streams } = task.spec
  return <div class="table-scroll">
    <table>
      <caption>{t('Receiver results', '接收端结果')}{udp ? t(` · ${bitrate} Mbps target`, ` · 目标速率 ${bitrate} Mbps`) :
        streams > 1 && t(` · ${streams} TCP streams`, ` · ${streams} 条 TCP 并行流`)}</caption>
      <thead><tr><th scope="col">{t('Run', '轮次')}</th><th scope="col">Mbps</th>{task.spec.latency && <th scope="col">{rtt}</th>}
        {udp && <><th scope="col">{loss}</th><th scope="col">{jitter}</th></>}</tr></thead>
      <tbody>{task.results.map(r => <tr key={r.run + r.direction}>
        <th scope="row">{t(String(r.run), runLabel(r.run))} {directions[r.direction]}</th>
        <td data-label="Mbps">{format(r.mbps)}</td>{task.spec.latency && <td data-label={rtt}>{format(task.pathChanged ? null : r.loadedMs)}</td>}
        {udp && <><td data-label={loss}><span>{r.lostPercent === 100 && <b>{t('All lost', '全部丢失')} · </b>}
          {r.lostPackets ?? '—'} / {r.packets ?? '—'}<br />{metric(r.lostPercent == null ? null : format(r.lostPercent), '%')}
        </span></td><td data-label={jitter}>{r.jitterMs == null ? '—' : r.jitterMs.toFixed(3)}</td></>}
      </tr>)}</tbody>
    </table>
  </div>
}

function Warning({ children }) {
  return <p class="warning">
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
      <path d="M12 3 2 21h20L12 3ZM12 9v5m0 2v2" />
    </svg>
    <span>{children}</span>
  </p>
}

function PhaseMark({ phase }) {
  if (phase === 'complete') return <svg class="result-mark" aria-hidden="true" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
    <path d="m4 12 5 5L20 6" />
  </svg>
  return <span aria-hidden="true" class="result-mark" />
}

export function Display({ task, offline, wifi, detail = false }) {
  const { radio } = usePlatform()
  const { phase, run, direction, elapsed, mbps, spec } = task
  const { values, complete } = summary(task)
  const reading = complete ? values : receiverRow(task, run || 1)
  const live = !offline && phase === 'running'
  const status = offline ? t('Disconnected', '连接已断开')
    : live ? (direction === 'download' ? t('Downloading', '正在下载') : t('Uploading (sender)', '正在上传（发送端）'))
    : complete ? t('Receiver throughput', '接收端吞吐量') + (spec.runs > 1 ? t(` · Median of ${spec.runs} runs`, ` · ${spec.runs} 轮中位数`) : '')
    : phaseLabel(phase === 'complete' ? 'error' : phase)
  const state = offline || (phase === 'complete' && !complete) ? 'error' : phase
  const measuring = !offline && active(phase)
  return <div class="measurements">
    <div class="progress">
      <span class="result-state" data-phase={state} role="status">
        <PhaseMark phase={state} />{status}
        {measuring && <span>{t(`Run ${run || 1} of ${spec.runs}`, `第 ${run || 1} 轮，共 ${spec.runs} 轮`)}
          {phase === 'pause' && t(' · 5 s pause', ' · 暂停 5 秒')}
          {phase === 'warmup' && direction && ' · ' + directions[direction]}
        </span>}
      </span>
      {task.selfTest && !detail && <span class="record-local">{pathLabel('Local Self-Test')}</span>}
      {live && <span class="result-elapsed">
        <progress aria-label={t('Direction progress', '当前方向的测试进度')} value={elapsed ?? 0} max={spec.duration} />
        {Math.floor(elapsed ?? 0)} / {spec.duration} {t('s', '秒')}
      </span>}
      {phase === 'complete' && !complete && <span role="alert">{t('Missing receiver results. Try again.', '缺少接收端结果，请重试。')}</span>}
    </div>
    {task.pathSource === 'emulator' && <Warning>{t('Emulator path', '模拟器路径')} · {pathLabel(task.path || 'Unknown')}</Warning>}
    {task.selfTest && detail && <Warning>{t('Local Self-Test · Traffic bypasses Wi-Fi.', '本机自测 · 测试流量不经过 Wi-Fi。')}</Warning>}
    {task.pathChanged && <Warning>{t('Network path changed. Latency and comparisons are unavailable.',
      '网络路径已改变，无法显示延迟或计算对比差值。')}</Warning>}
    <dl class={detail ? 'readings' : 'readings instrument-readings'}>
      {['download', 'upload'].map(key => {
        const current = live && direction === key && reading[key] == null
        const speed = reading[key] ?? (current ? mbps : null)
        return <div key={key} class={key} data-live={current}>
          <dt><Icon name={key} />{directions[key]}</dt>
          <dd><span class="value" data-measured={Number.isFinite(speed)}>{format(speed)}</span><small class="unit">Mbps</small></dd>
        </div>
      })}
    </dl>
    <SpeedChart task={task} spec={spec} samples={task.samples} run={run} native />
    <Latency task={task} />
    <EchoResults task={task} />
    {task.spec.latency && complete && !task.pathChanged && (task.idleMs == null || task.results.some(r => r.loadedMs == null)) &&
      <p>{t('— indicates unavailable RTT. Check whether the server allows ping.',
        '“—”表示无法获取往返延迟。请检查服务端是否允许 ping。')}</p>}
    {(detail || spec.protocol === 'udp' || spec.runs > 1) && <ResultTable task={task} />}
    {(radio || wifi || task.wifiSamples?.length > 0) && <Radio task={task} wifi={wifi} detail={detail} />}
  </div>
}

function UDPStats({ row }) {
  const loss = metric(row.lostPercent == null ? null : format(row.lostPercent), '%')
  const jitter = metric(row.jitterMs?.toFixed(3), ' ms')
  return <small>{runLabel(row.run)} · {t(`${loss} loss · ${jitter} jitter`, `丢包率 ${loss} · 抖动 ${jitter}`)}</small>
}

function Compare({ records, filters }) {
  const issues = comparisonIssues(records)
  const match = !issues.length
  const baseline = summary(records[0]).values
  return <section class="comparison" aria-label={t('Compare saved tests', '对比已保存的测试')}>
    <h3>{t('Compare tests', '测试对比')}</h3>
    <p>{match ? t('Changes in Mbps from the first selected test.', '差值以首个选中的测试为基准，单位为 Mbps。') :
      t('Side by side only. Differences are unavailable.', '仅并排显示，无法计算差值。')}</p>
    {!match && <ul>{issues.map(issue => <li key={issue.index + issue.reason}>{issueText(issue)}</li>)}</ul>}
    {match && <ComparisonChart key={records[0].id} records={records} />}
    <div class="table-scroll" role="region" aria-label={t('Saved test comparison', '历史测试对比')} tabIndex={0}>
      <table>
        <caption class="result-sr">{match ? t('Saved test results and changes from test #1', '已保存的测试结果及相对第 1 条记录的差值') :
          t('Saved test results', '已保存的测试结果')}</caption>
        <thead><tr><th scope="col">{t('Saved', '保存时间')}</th><th scope="col">{t('Test', '测试设置')}</th>
          <th scope="col">{directions.download} (Mbps)</th><th scope="col">{directions.upload} (Mbps)</th></tr></thead>
        <tbody>{records.map((r, index) => {
          const { values } = summary(r)
          return <tr key={r.id}>
            <th scope="row"><b>#{index + 1} · </b><time dateTime={r.savedAt}>{localTime(r.savedAt)}</time>
              {!index && <small>{t('Baseline', '基准')}</small>}
              {!matchesFilters(r, filters) && <small class="filtered-out">{t('Outside filters', '筛选范围外')}</small>}
              <small>{r.note || <code>{r.fileName}</code>}</small>
            </th>
            <td>{r.pathSource === 'emulator' && t('Emulator · ', '模拟器 · ')}{pathLabel(r.selfTest ? 'Local Self-Test' : r.path)} · <code>{r.spec.address}:{r.spec.port}</code><br />
              {r.spec.protocol === 'udp' ? t(`UDP · ${r.spec.bitrate} Mbps target`, `UDP · 目标速率 ${r.spec.bitrate} Mbps`) :
                t(`TCP × ${r.spec.streams}`, `TCP · ${r.spec.streams} 条并行流`)}
            </td>
            {['download', 'upload'].map(key => {
              const delta = values[key] - baseline[key]
              return <td key={key}><b>{format(values[key])}</b>
                {match && r !== records[0] && Number.isFinite(delta) && <div>{delta > 0 && '+'}{delta.toFixed(2)}</div>}
                {r.spec.protocol === 'udp' && r.results?.filter(row => row.direction === key).map(row =>
                  <UDPStats key={row.run} row={row} />)}
              </td>
            })}
          </tr>
        })}</tbody>
      </table>
    </div>
  </section>
}

function Record({ record, toggle, checked, compared, compare, limit, disabled, action, reuse }) {
  const { mobile, windows, linux } = usePlatform()
  const [open, setOpen] = useState(false)
  const { spec, savedAt, note, selfTest, id, fileName } = record
  const { values, complete } = summary(record)
  const preset = open && reusableSettings(spec)
  const phase = record.phase === 'complete' && !complete ? 'error' : record.phase
  const time = localTime(savedAt)
  const trash = linux ? '回收站' : '废纸篓'
  return <div class="record">
    <div class="record-row" data-checked={checked}>
      <label class="compare-check"><input type="checkbox" aria-label={t('Select ', '选择 ') + fileName} checked={checked}
        disabled={disabled} onChange={toggle} /></label>
      <div class="record-meta">
        <div class="record-identity">
          <time dateTime={savedAt}><span class="result-sr">{t('Saved ', '保存时间 ')}</span>{time}</time>
          <span class="record-protocol">{spec.protocol === 'udp' ? 'UDP' : 'TCP'}</span>
          <span class="result-state" data-phase={phase}><PhaseMark phase={phase} />{phaseLabel(phase)}</span>
          {record.pathSource === 'emulator' && <span class="record-local">{t('Emulator', '模拟器')}</span>}
          {selfTest && <span class="record-local">{t('Self-test', '本机自测')}</span>}
        </div>
        <div class="record-speeds">
          {['download', 'upload'].map(key => <span key={key}>
            <span class="result-sr">{directions[key]}</span>
            <Icon name={key} /><b>{format(values[key])}</b> Mbps
          </span>)}
          <code>{spec.address}:{spec.port}</code>
        </div>
        {note && <p>{note}</p>}<code>{fileName}</code>
      </div>
      <div class="record-actions">
        <button class="advanced" aria-expanded={open} aria-controls={open ? 'detail-' + id : undefined} onClick={() => setOpen(!open)}>{open ? t('Close', '收起') : t('View', '查看')}</button>
        <button class="advanced" aria-label={t('Compare ', '对比 ') + fileName} aria-pressed={compared}
          disabled={disabled || (!compared && limit)} onClick={compare}>{compared && '✓ '}{t('Compare', '对比')}</button>
        {!mobile && <button class="advanced" disabled={disabled} onClick={() => action('reveal', id)}>
          {linux ? t('Open folder', '打开文件夹') : windows ? t('Show in Explorer', '在资源管理器中显示') : t('Show in Finder', '在访达中显示')}</button>}
        <button class="advanced danger" disabled={disabled} onClick={() => {
          if (confirm(mobile ? t(`Permanently delete ${fileName} saved on ${time}?`, `永久删除 ${time} 保存的 ${fileName} 吗？`) :
            windows ? t(`Move ${fileName} saved on ${time} to the Recycle Bin?`, `将 ${time} 保存的 ${fileName} 移到回收站吗？`) :
            t(`Move ${fileName} saved on ${time} to the Trash? Exported copies will be kept.`,
            `要将 ${time} 保存的 ${fileName} 移到${trash}吗？已导出的副本将保留。`))) action('remove', id)
        }}>{t('Delete', '删除')}</button>
      </div>
    </div>
    {open && <div class="record-detail" id={'detail-' + id}>
      <p>{t('Started', '开始时间')} <time dateTime={record.startedAt}>{localTime(record.startedAt)}</time>
        {t(` · ${spec.duration} s per direction · ${spec.warmup} s warm-up`, ` · 每个方向 ${spec.duration} 秒 · 预热 ${spec.warmup} 秒`)}</p>
      {record.error && <p role="alert">{messageText(record.error)}</p>}
      <Display task={record} wifi={record.wifi} detail />
      <div class="record-exports">
        <button class="advanced" disabled={!reuse || !preset || disabled}
          onClick={() => reuse(preset)}>{t('Use these settings', '使用这次设置')}</button>
        <button class="advanced" onClick={() => exportResult(record)}>{t('Export JSON', '导出 JSON')}</button>
        <button class="advanced" disabled={!record.samples?.length && !record.wifiSamples?.length}
          onClick={() => exportSamples(record)}>{t('Export CSV', '导出 CSV')}</button>
      </div>
    </div>}
  </div>
}

const emptySelection = { selected: new Set(), across: false }

export function History({ engine, refresh, reuse }) {
  const { mobile, windows, linux } = usePlatform()
  const trash = linux ? '回收站' : '废纸篓'
  const [{ records, next, trail, skipped }, setPage] = useState({ records: [], trail: [] })
  const [filters, setFilters] = useState({})
  const filterCount = Object.keys(filters).length
  const [chosen, setChosen] = useState([])
  const [{ selected, across }, setSelection] = useState(emptySelection)
  const [reading, setReading] = useState(false)
  const [writing, setWriting] = useState(false)
  const busy = reading || writing
  const revision = useRef(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(null)
  const work = useRef({ active: false, refresh: false })
  const count = records.filter(r => selected.has(r.id)).length
  const full = count > 0 && count === records.length
  const more = !!next || trail.length > 0

  function select(items, checked) {
    const ids = selectRecords(selected, items, checked)
    setSelection({ selected: ids, across: across && ids.size > 0 })
  }

  // Filter and refresh requests may supersede a slow page read. Keep
  // destructive operations serialized and refresh after a concurrent save.
  async function run(fn) {
    const state = work.current
    if (state.active || reading) return
    state.active = true
    setWriting(true)
    setError('')
    setNotice(null)
    try {
      await fn()
    } catch (e) {
      setError(e.message)
    } finally {
      state.active = false
      setWriting(false)
      if (state.refresh) {
        state.refresh = false
        show([], true)
      }
    }
  }

  async function show(cursors, retainVisible = false) {
    const request = ++revision.current
    setReading(true)
    setError('')
    if (!retainVisible) setNotice(null)
    try {
      const page = await historyPage(engine, cursors, filters)
      if (request !== revision.current) return
      setPage(page)
      setSelection(previous => {
        if (previous.across) return previous
        if (!retainVisible) return emptySelection
        const keep = page.records.filter(r => previous.selected.has(r.id))
        return { selected: new Set(keep.map(r => r.id)), across: false }
      })
    } catch (e) {
      if (request === revision.current) setError(e.message)
    } finally {
      if (request === revision.current) setReading(false)
    }
  }

  useEffect(() => {
    if (work.current.active) work.current.refresh = true
    else show([])
    return () => { ++revision.current }
  }, [engine, refresh, filters])

  function applyFilters(next) {
    if (work.current.active) return
    ++revision.current
    setPage({ records: [], trail: [] })
    setSelection(emptySelection)
    setFilters(next)
  }

  function selectAll() {
    run(async () => {
      setSelection(emptySelection)
      const ids = await allHistoryIDs(engine, filters)
      setSelection({ selected: ids, across: ids.size > 0 })
    })
  }

  function action(name, id) {
    if (name === 'reveal') return run(() => engine.reveal(id))
    const ids = id ? new Set([id]) : new Set(selected)
    if (!ids.size) return
    if (!id && !confirm(mobile ?
      t(`Permanently delete all ${ids.size} selected files?`, `永久删除选中的全部 ${ids.size} 个文件吗？`) :
      windows ? t(`Move all ${ids.size} selected files to the Recycle Bin?`, `将选中的全部 ${ids.size} 个文件移到回收站吗？`) : t(
      `Move ${ids.size} selected test file${ids.size === 1 ? '' : 's'} ${across ? 'across pages' : 'on this page'} to the Trash? Exported copies will be kept.`,
      `要将${across ? '跨页' : '本页'}选中的 ${ids.size} 个测试文件移到${trash}吗？已导出的副本将保留。`))) return
    run(async () => {
      const { removed, failed } = await removeRecords(engine, ids)
      const keep = new Set([...selected].filter(item => !removed.has(item)))
      setSelection({ selected: keep, across: across && keep.size > 0 })
      setChosen(items => items.filter(item => !removed.has(item.id)))
      setPage(page => ({ ...page, records: page.records.filter(item => !removed.has(item.id)) }))
      // Keep counts so a language switch can redraw the outcome without repeating the operation.
      setNotice({ removed: removed.size, total: ids.size, failed: failed.size })
      await show(!id && across ? [] : trail, true)
    })
  }

  const title = t('Test history', '测试历史')
  return <section class="history" aria-label={title}>
    <div class="title">
      <h2>{title}</h2>
      <button class="advanced" disabled={writing} onClick={() => show([])}>{t('Refresh', '刷新')}</button>
      {more && <nav aria-label={t('History pages', '测试历史分页')}>
        <button class="advanced" disabled={busy || !trail.length} onClick={() => show(trail.slice(0, -1))}>{t('Previous', '上一页')}</button>
        <span aria-live="polite">{t(`Page ${trail.length + 1}`, `第 ${trail.length + 1} 页`)}</span>
        <button class="advanced" disabled={busy || !next} onClick={() => show([...trail, next])}>{t('Next', '下一页')}</button>
      </nav>}
    </div>
    <Filters apply={applyFilters} disabled={writing} count={filterCount} />
    {(records.length > 0 || more || selected.size > 0 || chosen.length > 0) && <div class="history-tools">
      <div>
        <label><input type="checkbox" disabled={busy || !records.length} checked={full}
          ref={node => { if (node) node.indeterminate = count > 0 && !full }}
          onChange={e => select(records, e.currentTarget.checked)} />{t('Select page', '全选本页')}</label>
        {full && more && !across && <button class="advanced" disabled={busy} onClick={selectAll}>{filterCount ? t('Select all matches', '全选匹配结果') : t('Select all pages', '全选所有页')}</button>}
        {selected.size > 0 && <div class="selection-actions">
          <span role="status">{t(`${selected.size} selected ${across ? 'across pages' : 'on this page'}`,
            `${across ? '跨页' : '本页'}已选 ${selected.size} 条`)}</span>
          <button class="advanced danger" disabled={busy} onClick={() => action('remove')}>
            {t(`Delete selected (${selected.size})`, `删除所选（${selected.size}）`)}</button>
          <button class="advanced" disabled={busy} onClick={() => setSelection(emptySelection)}>{t('Clear selection', '清空选择')}</button>
        </div>}
        {chosen.length === 1 && !matchesFilters(chosen[0], filters) &&
          <span class="filtered-out">{t('Selected comparison outside filters', '已选对比项在筛选范围外')}</span>}
        {!!chosen.length && <button class="advanced clear-comparison" onClick={() => setChosen([])}>
          {t(`Clear comparison (${chosen.length})`, `清空对比（${chosen.length}）`)}</button>}
      </div>
    </div>}
    {notice && <p role="status">{mobile || windows ?
      t(`Deleted ${notice.removed} of ${notice.total} files.`, `共 ${notice.total} 个文件，已删除 ${notice.removed} 个。`) :
      t(`Moved ${notice.removed} of ${notice.total} to the Trash.`,
      `共 ${notice.total} 个文件，已将 ${notice.removed} 个移到${trash}。`)}</p>}
    {notice?.failed > 0 && <p role="alert">{linux ?
      t(`${notice.failed} failed. Check file permissions and whether gio trash is available.`,
        `${notice.failed} 个文件未能移到回收站。请检查文件权限和 gio trash 是否可用。`) : t(`${notice.failed} failed. Check file permissions and try again.`,
      `${notice.failed} 个文件删除失败。请检查文件权限，然后重试。`)}</p>}
    {error && <p role="alert">{messageText(error)}
      {linux && error === 'Could not access this result. Refresh history or check file permissions.' &&
        t(' Check that xdg-open and a file manager are available.', '请确认 xdg-open 和文件管理器可用。')}</p>}
    {skipped > 0 && <Warning>{t(`Skipped ${skipped} unreadable files.`, `已跳过 ${skipped} 个无法读取的文件。`)}</Warning>}
    {chosen.length > 1 && <Compare records={chosen} filters={filters} />}
    {!records.length && !error && !notice?.failed && <p class="history-empty" role="status">{busy ? t('Loading…', '正在加载…') :
      more ? t('No readable tests on this page.', '本页没有可读取的测试记录。') :
        filterCount ? t('No tests match your filters.', '没有符合筛选条件的测试。') : t('No saved tests yet.', '暂无已保存的测试记录。')}</p>}
    {records.map(record => {
      const compared = chosen.some(r => r.id === record.id)
      return <Record key={record.id} record={record} reuse={reuse} action={action} checked={selected.has(record.id)}
        disabled={busy} toggle={e => select([record], e.currentTarget.checked)}
        compared={compared} limit={chosen.length >= 4}
        compare={() => setChosen(compared ? chosen.filter(r => r.id !== record.id) : [...chosen, record])} />
    })}
  </section>
}
