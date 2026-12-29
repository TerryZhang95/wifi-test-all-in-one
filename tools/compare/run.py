"""Run serial, detached Chrome and iPerf3 loopback trials on macOS."""

import json
import os
import pathlib
import re
import subprocess as sp
import sys
import tempfile
import time
import urllib.request
from contextlib import contextmanager, nullcontext

from tcp import process, tcp

HERE = pathlib.Path(__file__).resolve().parent
RAW = pathlib.Path(os.getenv("RAW", "output/compare"))
CHROME = os.getenv("CHROME", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome")
CLIENT = pathlib.Path(os.getenv("CLIENT", HERE / "browser.js"))
SOURCE = pathlib.Path(os.getenv("ROOT", ".")) / "web/src"
PORTS = {
    "mac": 18204,
    "wifi": 18202,
    "wifi1": 18202,
    "wifiAuto": 18202,
    "xhr": 18202,
    "fetch": 18202,
    "lsDefault": 18203,
    "classicPHP": 18203,
    "classicGo": 18205,
    "ls1": 18203,
    "ls3": 18203,
}


def read(url):
    with urllib.request.urlopen(url, timeout=3) as r:
        return json.load(r)


def sample(pid, port, server):
    rows = sp.check_output(["ps", "-axo", "pid=,ppid=,%cpu=,rss="], text=True).splitlines()
    data = {int(i): (int(p), float(cpu), int(mem)) for i, p, cpu, mem in (r.split() for r in rows)}
    family = {pid}
    for _ in range(6):
        family.update(i for i, (p, c, m) in data.items() if p in family)
    net = sp.check_output(["netstat", "-an", "-p", "tcp"], text=True).splitlines()
    local = [
        r.split()[3]
        for r in net
        if "ESTABLISHED" in r and len(r.split()) > 4 and r.split()[4] == "127.0.0.1." + str(port)
    ]
    return {
        "cpu": sum(data[i][1] for i in family),
        "rssKiB": sum(data[i][2] for i in family),
        "local": local,
        "server": data[server.pid][1:] if server else None,
    }


def browser(mode, directory, server):
    port = PORTS[mode]
    url = f"http://127.0.0.1:{port}/"
    parity = mode in ("classicPHP", "classicGo")
    if parity:
        url += "index-classic.html"
    default = mode in ("wifi", "mac")
    with (
        tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile,
        process(
            [
                CHROME,
                "--headless",
                "--disable-background-networking",
                "--no-first-run",
                "--no-default-browser-check",
                "--no-proxy-server",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
                "--remote-debugging-port=0",
                "--user-data-dir=" + profile,
                url,
            ]
        ) as chrome,
    ):
        endpoint = pathlib.Path(profile) / "DevToolsActivePort"
        for _ in range(60):
            if endpoint.exists():
                break
            time.sleep(0.1)
        time.sleep(0.75)
        addr = "http://127.0.0.1:" + endpoint.read_text().splitlines()[0]
        ws = next(
            p["webSocketDebuggerUrl"]
            for p in read(addr + "/json/list")
            if p["type"] == "page" and p["url"].startswith(url)
        )

        def evaluate(code):
            return json.loads(
                sp.check_output(["node", HERE / "eval.mjs", ws], input=code, timeout=6, text=True)
            )

        if parity or mode == "lsDefault":
            cmd = """(()=>{const b=document.getElementById('startStopBtn')
                if(!b || !location.pathname.endsWith('/index-classic.html'))return false
                if(PARITY){
                  if(SPEEDTEST_SERVERS.length || s._settings.telemetry_level!=='off' ||
                     s._settings.getIp_ispInfo!==false)return false
                  s.setParameter("overheadCompensationFactor",1)
                }
                setTimeout(()=>{
                  const t=performance.now(), phases={}
                  b.click()
                  const update=s.onupdate
                  if(PARITY)s.onupdate=function(d){
                    update.call(s,d)
                    phases[d.testState]??=performance.now()-t
                  }
                  const done=s.onend
                  s.onend=function(aborted){
                    done.call(s,aborted)
                    window.__result={upload:Number(I('ulText').textContent),
                      download:Number(I('dlText').textContent),wallMs:performance.now()-t,
                      settings:s._settings,phases,aborted,ulStatus:uiData.ulStatus,dlStatus:uiData.dlStatus}
                  }
                },800)
                return true})()""".replace("PARITY", json.dumps(parity))
        elif default:
            cmd = """(()=>{const b=document.querySelector('article button')
                if(b?.innerText.trim()!=='Start')return false
                setTimeout(()=>{const t=performance.now()
                  const obs=new MutationObserver(()=>{
                    if(document.querySelector('article button')?.innerText.trim()==='Test again'){
                      window.__duration=performance.now()-t
                      obs.disconnect()
                    }
                  })
                  obs.observe(document.body,{subtree:true,childList:true,characterData:true})
                  b.click()
                },800)
                return true})()"""
        else:
            source = ""
            if mode in ("wifi1", "wifiAuto"):
                header, script = (SOURCE / "measure.js").read_text().split("\n", 1)
                if not header.startswith("import ") or "./settings.js" not in header:
                    raise ValueError("Check the measurement module import before running wifi1")
                source = (SOURCE / "settings.js").read_text() + "\n" + script
            js = CLIENT.read_text().strip().removesuffix(";")
            cmd = f"void ({js})({json.dumps(mode)},{json.dumps(source)});true"
        if not evaluate(cmd):
            raise RuntimeError("page did not initialize")
        start = time.monotonic()
        wait = 21 if parity else (24 if default else (29 if mode == "lsDefault" else 13))
        with (directory / "resources.jsonl").open("w") as log:
            for i in range(1, wait + 1):
                time.sleep(max(0, start + i - time.monotonic()))
                print(json.dumps(sample(chrome.pid, port, server)), file=log, flush=True)
        if default:
            result = evaluate("({text:document.body.innerText,wallMs:window.__duration})")
            if "Complete" not in result["text"]:
                raise RuntimeError(result)
            for name in ["Download", "Upload"]:
                result[name.lower()] = float(
                    re.search(name + r"\n([\d.]+)Mbps", result["text"]).group(1)
                )
        else:
            result = evaluate("window.__result")
            if not result and (parity or mode == "lsDefault"):
                time.sleep(12)
                result = evaluate("window.__result")
        if not result or result.get("error") or result.get("aborted") or not result.get("upload"):
            (directory / "failed.json").write_text(json.dumps(result))
            raise RuntimeError(str(result)[:600])
        if parity and (not float(result["ulStatus"]) or not float(result["dlStatus"])
                       or result["settings"]["overheadCompensationFactor"] != 1):
            raise RuntimeError(result)
        return result


@contextmanager
def stats(name, directory):
    key = (
        "IPERF_CONTAINER"
        if name.startswith("docker")
        else ("LS_CONTAINER" if name.startswith("ls") or name == "classicPHP" else "GO_CONTAINER")
    )
    if name == "classicGo":
        key = "CLASSIC_CONTAINER"
    if name == "mac" or name.startswith("native") or not os.getenv(key):
        yield
        return
    with (directory / "container.jsonl").open("w") as log:
        p = sp.Popen(["docker", "stats", "--format", "{{json .}}", os.environ[key]], stdout=log)
        try:
            yield
        finally:
            p.terminate()
            p.wait(timeout=5)


def trial(key):
    if not re.fullmatch(r"[1-9][0-9]*-[a-zA-Z0-9]+", key):
        raise ValueError("Expected ROUND-MODE")
    mode = key.split("-")[1]
    if mode not in PORTS and mode not in (
        "native1",
        "native3",
        "nativeR",
        "docker1",
        "docker3",
        "dockerR",
    ):
        raise ValueError("Unknown trial mode")
    directory = RAW / key
    directory.mkdir()
    with stats(mode, directory):
        if mode in PORTS:
            with (
                process([os.environ["APP"], "-addr", "127.0.0.1:18204"])
                if mode == "mac"
                else nullcontext()
            ) as server:
                row = browser(mode, directory, server)
        else:
            row = tcp(mode, directory)
    (directory / "result.json").write_text(json.dumps(row))
    print(
        key, row.get("upload", row.get("mbps")), row.get("download"), row.get("wallMs"), flush=True
    )


if __name__ == "__main__":
    RAW.mkdir(parents=True, exist_ok=True)
    if not sys.argv[1:]:
        raise SystemExit("Supply trial keys such as 1-docker1 1-wifi1 1-ls1")
    for key in sys.argv[1:]:
        trial(key)
