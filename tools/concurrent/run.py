"""Drive two disposable Android emulators against separate loopback servers."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import ExitStack, contextmanager
from pathlib import Path
import json
import os
import re
import secrets
import shlex
import socket
import subprocess as sp
import threading
import time
import xml.etree.ElementTree as ET

from summary import html, summarize

PACKAGE = 'com.github.terryzhang95.wifitest'
HOST = '10.0.2.2'
FILES = re.compile(r'WiFi-Test-\d{8}-\d{6}(?:-\d+)?\.json')
START = ('Start test', '开始测试', 'Test again', '重新测试', 'Retry', '重试')


def command(args, timeout=10):
    return sp.check_output(args, timeout=timeout, stderr=sp.STDOUT, text=True).strip()


class Client:
    def __init__(self, serial):
        if not re.fullmatch(r'emulator-\d+', serial):
            raise ValueError('only disposable emulator serials are accepted')
        self.serial = serial
        if self.adb('shell', 'getprop', 'ro.kernel.qemu') != '1':
            raise ValueError('expected emulator')
        self.adb('shell', 'run-as', PACKAGE, 'pwd')  # must be a debug build
        self.initial = set()

    def adb(self, *args):
        return command(['adb', '-s', self.serial, *args], timeout=25)

    def records(self):
        listing = self.adb('shell', 'run-as', PACKAGE, 'find', 'files', '-name', "'WiFi-Test-*.json'")
        return {p for p in listing.splitlines() if p.startswith('files/Results/') and FILES.fullmatch(p[14:])}

    def screen(self):
        data = self.adb('exec-out', 'uiautomator', 'dump', '/dev/tty')
        root = ET.fromstring(data[data.index('<?xml'):data.index('</hierarchy>')+len('</hierarchy>')])
        return [n.attrib for n in root.iter('node') if n.get('package') == PACKAGE]

    def find(self, labels, port=None):
        for _ in range(5):
            items = self.screen()
            if port:
                fields = [n.get('text') for n in items if n.get('class','').endswith('EditText')]
                if HOST not in fields or str(port) not in fields:
                    continue
            for n in items:
                if n.get('text') in labels and n.get('clickable') == 'true' and n.get('enabled') == 'true':
                    x, y, r, b = map(int, re.findall(r'-?\d+', n['bounds']))
                    if x < r and y < b:
                        return str((x+r)//2), str((y+b)//2)
        raise RuntimeError(f'{self.serial} could not confirm {labels[0]} and endpoint')

    def prepare(self, port, protocol):
        # Explicitly restart a disposable QA app for known, single-stream defaults.
        uri = f'wifitest://connect?host={HOST}&port={port}'
        self.adb('shell', 'am', 'start', '-S', '-W', '-a', 'android.intent.action.VIEW',
                 '-d', shlex.quote(uri), '-p', PACKAGE)
        if protocol == 'udp':
            self.tap(self.find(('UDP',), port))
            self.tap(self.find(('UDP settings', 'UDP 设置')))
            self.tap(self.find(('10',)))
            self.tap(self.find(('Apply', '应用')))
        self.button = self.find(START, port)
        self.initial = self.records()

    def tap(self, point):
        self.adb('shell', 'input', 'tap', *point)

    def result(self, deadline):
        while time.monotonic() < deadline:
            new = self.records() - self.initial
            if len(new) > 1:
                raise ValueError('ambiguous result set')
            if new:
                try:
                    record = json.loads(self.adb('exec-out', 'run-as', PACKAGE, 'cat', next(iter(new))))
                except json.JSONDecodeError:  # reservation before atomic rename
                    time.sleep(.1)
                    continue
                spec = record['spec']
                if (spec['runs'] != 1 or spec['direction'] != 'both' or spec['duration'] != 10 or
                        spec['warmup'] != 1 or spec['streams'] != 1 or
                        (spec['protocol'] == 'udp' and spec.get('bitrate') != 10)):
                    raise ValueError('unexpected test settings')
                return record
            time.sleep(.5)
        return None


@contextmanager
def listener(binary, port):
    events = []
    with sp.Popen([binary, '-s', '-B', '127.0.0.1', '-p', str(port), '--json-stream',
                   '--forceflush', '--server-max-duration', '35'], stdout=sp.PIPE) as proc:
        def read():
            for line in proc.stdout:
                now = time.monotonic()
                try:
                    event = json.loads(line)
                except json.JSONDecodeError:
                    # A terminated peer can leave a partial line on stdout.
                    events.append((now, {'event': 'truncated'}))
                    break
                events.append((now, event))
        reader = threading.Thread(target=read, daemon=True)
        reader.start()
        try:
            for _ in range(50):
                if proc.poll() is not None:
                    raise RuntimeError(f'listener failed on port {port}')
                # Avoid connecting to a one-shot server just to check readiness.
                if sp.run(['lsof', '-nP', '-a', '-p', str(proc.pid), '-iTCP:'+str(port),
                           '-sTCP:LISTEN'], stdout=sp.DEVNULL, timeout=3).returncode == 0:
                    break
                time.sleep(.05)
            else:
                raise TimeoutError('listener did not become ready')
            yield proc, events
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=3)
            except sp.TimeoutExpired:
                proc.kill()
                proc.wait()
            reader.join(timeout=3)


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def run_pair(clients, protocol, args, folder):
    session = secrets.token_hex(5)
    path = folder / session
    path.mkdir(mode=0o700)
    ports, peers, records = {}, {}, {}
    with ExitStack() as stack, ThreadPoolExecutor(2) as pool:
        for name in clients:
            port = free_port()
            while port in (45299, *ports.values()):
                port = free_port()
            ports[name] = port
            peers[name] = stack.enter_context(listener(args.iperf3, port))
        jobs = [pool.submit(c.prepare, ports[name], protocol) for name, c in clients.items()]
        for job in jobs:
            job.result()
        print(session, protocol, 'ready', ports, flush=True)
        jobs = [pool.submit(clients['A'].tap, clients['A'].button)]
        time.sleep(args.stagger)
        jobs.append(pool.submit(clients['B'].tap, clients['B'].button))
        for job in jobs:
            job.result()
        print(session, 'running', flush=True)
        if args.fault:
            time.sleep(3)
            if args.fault == 'cancel-a':
                clients['A'].tap(clients['A'].find(('Cancel', '取消')))
            else:
                peers['A'][0].terminate()
        deadline = time.monotonic()+45
        jobs = {pool.submit(c.result, deadline): name for name, c in clients.items()}
        failures = []
        # Persist the first finished client before waiting on a slower peer.
        for job in as_completed(jobs):
            name = jobs[job]
            try:
                data = job.result()
                records[name] = data
                if data:
                    (path / (name+'.json')).write_text(json.dumps(data, indent=2))
                else:
                    failures.append(f'{name}: result timeout')
            except (sp.SubprocessError, ValueError, KeyError) as exc:
                failures.append(f'{name}: {type(exc).__name__}')
                records[name] = None
    for name, (_, events) in peers.items():
        # Keep timing evidence but exclude IP addresses and iPerf cookies.
        safe = []
        for stamp, ev in events:
            data = ev.get('data')
            if ev['event'] == 'truncated':
                failures.append(f'{name}: incomplete host log')
            if isinstance(data, dict) and data:
                safe.append([stamp, ev['event'], {key:data[key] for key in ('sum','sum_received','test_start') if key in data}])
        (path / (name+'-host.json')).write_text(json.dumps(safe))
    stats = summarize(session, protocol, {n:(ports[n],records[n],peers[n][1]) for n in clients})
    for name, client in clients.items():
        stats['clients'][name]['serial'] = client.serial
    stats.update(fault=args.fault, staggerSeconds=args.stagger, minimumOverlapSeconds=args.minimum_overlap)
    stats['errors'] = failures
    return stats


def passed(report, fault, minimum):
    a,b = (report['clients'][name]['phase'] for name in 'AB')
    if report['errors'] or b != 'complete' or any(
            c['phase'] == 'complete' and set(c['receiverMbps']) != {'download', 'upload'}
            for c in report['clients'].values()):
        return False
    if fault:
        return a == ('cancelled' if fault == 'cancel-a' else 'error')
    return a == 'complete' and all(w['estimatedSeconds'] is not None and w['estimatedSeconds'] >= minimum
                                   for w in report['overlap'].values())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--serials', required=True, nargs=2, help='two dedicated Android QA emulators')
    parser.add_argument('--iperf3', required=True, type=Path)
    parser.add_argument('--out', type=Path, required=True, help='new private directory')
    parser.add_argument('--rounds', type=int, default=3, choices=range(1,11))
    parser.add_argument('--protocol', choices=['tcp','udp'], default='tcp')
    parser.add_argument('--fault', choices=['stop-a','cancel-a'])
    parser.add_argument('--stagger', type=float, default=0)
    parser.add_argument('--minimum-overlap', type=float, default=8)
    args = parser.parse_args()
    if not args.iperf3.is_absolute() or not os.access(args.iperf3, os.X_OK):
        parser.error('provide an absolute executable path')
    if len(set(args.serials)) != 2 or not 0 <= args.stagger <= 25 or not 0 <= args.minimum_overlap <= 10:
        parser.error('invalid device pair, start delay or overlap')
    clients = {name: Client(serial) for name,serial in zip('AB', args.serials)}
    args.out.mkdir(mode=0o700, parents=True)
    reports = []
    for _ in range(args.rounds):
        report = run_pair(clients, args.protocol, args, args.out)
        report['passed'] = passed(report, args.fault, args.minimum_overlap)
        reports.append(report)
        (args.out/'summary.json').write_text(json.dumps(reports, indent=2)+'\n')
        (args.out/'index.html').write_text(html(reports))
        print(report['session'], {n:c['phase'] for n,c in report['clients'].items()}, report['overlap'], flush=True)
    return 0 if all(r['passed'] for r in reports) else 1


if __name__ == '__main__':
    raise SystemExit(main())
