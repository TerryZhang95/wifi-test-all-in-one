"""Correlate two mobile results using one host monotonic clock."""
from html import escape
import math


def host_intervals(events):
    """Segment the host stream. Never use guest wall clocks to align clients."""
    groups = {}
    group = None
    for stamp, event in events:
        data = event.get('data') or {}
        kind = event.get('event')
        if kind == 'start':
            info = data['test_start']
            direction = 'download' if info['reverse'] else 'upload'
            if direction in groups:
                raise ValueError('duplicate direction')
            group = groups[direction] = dict(protocol=info['protocol'].lower(), rows=[])
        elif group is not None and kind == 'interval':
            value = data['sum']
            if value.get('omitted') or value['seconds'] <= 0:
                continue
            rows = group['rows']
            if not rows:
                group['origin'] = stamp - value['end']
            rows.append((group['origin'] + value['start'], group['origin'] + value['end'],
                         value['bytes'] if value.get('sender') is False else None))
        elif group is not None and kind == 'end':
            group['receiver'] = data.get('sum_received')
            group = None
    return groups


def window(a, b):
    """Only count complete receiver intervals that exactly tile the shared window."""
    if not a or not b:
        return None, None
    start, end = max(a[0][0], b[0][0]), min(a[-1][1], b[-1][1])
    if end <= start:
        return 0, None
    total = 0
    for group in (a, b):
        cursor = start
        for left, right, size in group:
            if right <= start or left >= end:
                continue
            if left != cursor or right > end or right <= left or size is None or size < 0:
                return end - start, None
            cursor = right
            total += size
        if cursor != end:
            return end - start, None
    return end - start, total * 8 / (end - start) / 1e6


def summarize(session, protocol, clients):
    ids = set()
    result = dict(session=session, protocol=protocol, environment="android-emulator", errors=[], clients={}, overlap={})
    windows = {}
    for name, (port, record, events) in clients.items():
        report = result['clients'][name] = dict(port=port, phase='missing', receiverMbps={}, windows={})
        if record is None:
            continue
        spec = record['spec']
        if record['id'] in ids or spec['port'] != port or spec['address'] != '10.0.2.2' or spec['protocol'] != protocol:
            raise ValueError('duplicate or mismatched client record')
        ids.add(record['id'])
        report['phase'] = record['phase']
        report['id'] = record['id']
        if protocol == 'udp':
            report['targetMbps'] = spec.get('bitrate')
        if record.get('error'):
            report['error'] = record['error']
        report['samples'] = len(record.get('samples') or [])
        if record.get('pathChanged'):
            report['phase'] = 'path-changed'
            continue
        groups = host_intervals(events)
        seen = set()
        for item in record.get('results') or []:
            direction = item['direction']
            if item['run'] != 1 or direction in seen or direction not in ('download','upload'):
                raise ValueError('invalid direction or round')
            seen.add(direction)
            if (item['seconds'] <= 0 or item['bytes'] < 0 or
                    not math.isclose(item['mbps'], item['bytes']*8/item['seconds']/1e6, rel_tol=1e-5)):
                raise ValueError('invalid receiver arithmetic')
            report['receiverMbps'][direction] = item['mbps']
            group = groups.get(direction)
            if not group or not group.get('receiver') or group['protocol'] != protocol:
                continue
            if direction == 'upload' and item['bytes'] != group['receiver']['bytes']:
                raise ValueError('mismatched receiver byte count')
            intervals = group['rows']
            if report['phase'] == 'complete' and intervals:
                windows[name, direction] = intervals
                report['windows'][direction] = dict(startMonotonic=intervals[0][0], endMonotonic=intervals[-1][1])
    for direction in ('download','upload'):
        seconds, rate = window(windows.get(('A',direction)), windows.get(('B',direction)))
        result['overlap'][direction] = {'estimatedSeconds': seconds, 'receiverMbps': rate}
    return result


def html(reports):
    def fmt(number):
        return '—' if number is None else f'{number:.3f}'

    headings = ['Session / 会话', 'Protocol / 协议', 'Direction / 方向', 'A / 状态', 'A Mbps',
                'B / 状态', 'B Mbps', 'Overlap / 重叠 (s)', 'Aligned total / 对齐合计 (Mbps)']
    statuses = {'complete': '完成', 'error': '失败', 'cancelled': '已取消',
                'missing': '未收到记录', 'path-changed': '路径已变'}
    rows, issues = [], []
    for report in reports:
        session = report['session']
        protocol = report['protocol'].upper()
        target = report['clients']['A'].get('targetMbps')
        if target:
            protocol += f' · {target} Mbps'
        for name, client in report['clients'].items():
            if client.get('error'):
                issues.append(f"{session} · {name} · {client['error']}")
        for detail in report.get('errors', []):
            issues.append(f'{session} · {detail}')
        for direction, window_data in report['overlap'].items():
            fields = [session, protocol, 'Download / 下载' if direction == 'download' else 'Upload / 上传']
            for name in 'AB':
                client = report['clients'][name]
                phase = client['phase']
                fields += [phase + ' / ' + statuses.get(phase, '未知'), fmt(client['receiverMbps'].get(direction))]
            fields += [fmt(window_data['estimatedSeconds']), fmt(window_data['receiverMbps'])]
            rows.append('<tr>' + ''.join(
                f'<td data-label="{label}">{escape(value)}</td>' for label, value in zip(headings, fields)
            ) + '</tr>')
    notes = ''
    if issues:
        notes = '<h2>Test messages · 测试消息</h2><ul>' + ''.join(
            '<li>' + escape(detail) + '</li>' for detail in issues
        ) + '</ul>'
    return """<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Concurrent tests · 并发测试</title><style>
:root{color-scheme:dark light;font:100%/1.5 system-ui;--bg:#0b0b0a;--fg:#f5f7f1;--rule:#494a47;--key:#bffb0d}
@media(prefers-color-scheme:light){:root{--bg:#fff;--fg:#141612;--rule:#bcbeb6;--key:#415d00}}
body{margin:2.5vw;background:var(--bg);color:var(--fg);overflow-wrap:anywhere}
h1{font-size:clamp(1.375rem,3vw,2rem);letter-spacing:-.02em}h2{font-size:1.125rem}
p{margin:.25rem 0}div{margin:1.5rem 0;overflow:auto}
div:focus-visible{outline:2px solid var(--key);outline-offset:2px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:.9375rem}
td,th{padding:.625rem .5rem;text-align:right;border-bottom:1px solid var(--rule);white-space:nowrap}
td:first-child,th:first-child{text-align:left}td:first-child{font-family:ui-monospace,monospace}
th{color:var(--key);white-space:normal;overflow-wrap:normal;vertical-align:bottom}
td:nth-child(8){font-weight:700}tr:nth-child(even) td{border-bottom-width:2px}
@media(max-width:45rem){
  table,tbody,tr{display:block}thead{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden}
  tr{border-top:2px solid var(--key);padding:.75rem 0}td,td:first-child{display:flex;gap:.5rem;
    justify-content:space-between;white-space:normal;min-width:0;text-align:right;padding:.375rem .25rem}
  td:before{content:attr(data-label);text-align:left;font:normal .875rem/1.5 system-ui}
  tr:nth-child(even) td{border-bottom-width:1px}
}
</style><h1>Concurrent tests · 并发测试</h1>
<p>Emulator checks only. Overlap is estimated on the host. Totals require aligned receiver bytes.</p>
<p lang="zh-CN">仅用于模拟器功能验证。按主机时间估算重叠区间。接收字节无法对齐时合计留空。</p>
<div tabindex="0" role="region" aria-label="Results / 测试结果"><table><thead><tr>""" + ''.join(
        '<th scope="col">' + h + '</th>' for h in headings
    ) + '</tr></thead><tbody>' + ''.join(rows) + '</tbody></table></div>' + notes + '</html>'
