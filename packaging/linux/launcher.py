"""Optional Linux desktop launcher. Only the WiFi Test host opens listeners."""

import os
from pathlib import Path
import queue
import re
import subprocess
import sys
import threading
import time
import webbrowser

try:
    import tkinter as tk
except ImportError:
    tk = None

HERE = Path(__file__).resolve().parent
NO_GUI = ("The launcher needs Python 3 with Tk and a graphical session. "
          "Use ./wifi-test --native-control or ./wifi-test --quick in a terminal.\n"
          "启动器需要支持 Tk 的 Python 3 和图形桌面。也可在终端运行 "
          "./wifi-test --native-control 或 ./wifi-test --quick。")


def command(mode, share):
    args = [str(HERE / "wifi-test")]
    if mode == "native":
        args.append("--native-control")
    elif mode == "quick":
        args.append("--quick")
        if share:
            args.append("--share")
    else:
        raise ValueError(mode)
    return args + ["--parent-stdin"]


def ready_url(line, mode):
    if mode == "quick":
        return line == "http://127.0.0.1:8080/"
    match = re.fullmatch(r"http://127\.0\.0\.1:([0-9]{1,5})/native", line)
    return mode == "native" and match is not None and 0 < int(match[1]) < 65536


def open_browser(url, result):
    # Some browser handlers block until the browser exits. Never block Tk.
    try:
        result.put(webbrowser.open(url))
    except (OSError, webbrowser.Error):
        result.put(False)


class Launcher:
    def __init__(self, root):
        self.root = root
        self.process = None
        self.url = ""
        self.error = ""
        self.stopping = self.closing = self.light = False
        self.mode = tk.StringVar(root, "native")
        self.share = tk.BooleanVar(root, False)
        locale = os.getenv("LC_ALL") or os.getenv("LC_MESSAGES") or os.getenv("LANG", "")
        self.chinese = locale.lower().startswith("zh")
        root.title("WiFi Test All-in-One")
        root.protocol("WM_DELETE_WINDOW", self.close)
        root.columnconfigure(0, weight=1)
        root.configure(padx=24, pady=20)
        header = tk.Frame(root)
        header.grid(sticky="ew", pady=(0, 16))
        header.columnconfigure(0, weight=1)
        self.title = tk.Label(header, text="WiFi Test", font=("sans", 17, "bold"), compound="left")
        self.title.grid(row=0, column=0, sticky="w")
        try:
            icon = tk.PhotoImage(file=str(HERE / "wifi-test.png"))
            root.iconphoto(True, icon)
            self.logo = icon.subsample(max(1, round(icon.width() / 40)))
            self.title.configure(image=self.logo, text="  WiFi Test")
        except tk.TclError:
            pass
        self.language = tk.Button(header, command=self.toggle_language)
        self.language.grid(row=0, column=1, padx=8)
        self.theme = tk.Button(header, command=self.toggle_theme)
        self.theme.grid(row=0, column=2)

        self.native = tk.Radiobutton(root, variable=self.mode, value="native", command=self.change_mode)
        self.quick = tk.Radiobutton(root, variable=self.mode, value="quick", command=self.change_mode)
        self.sharing = tk.Checkbutton(root, variable=self.share, command=self.render)
        for widget in (self.native, self.quick, self.sharing):
            widget.grid(sticky="ew")
        self.hint = tk.Label(root, anchor="w", justify="left", wraplength=400)
        self.hint.grid(sticky="ew", pady=(8, 16))
        self.action = tk.Button(root, font=("sans", 12, "bold"), command=self.toggle)
        self.action.grid(sticky="ew")
        self.status = tk.Label(root, anchor="w", justify="left", wraplength=400)
        self.status.grid(sticky="ew", pady=(16, 8))
        self.addresses = tk.Listbox(root, height=3, width=44, font="TkFixedFont", activestyle="dotbox")
        self.addresses.grid(sticky="nsew")
        root.rowconfigure(self.addresses.grid_info()["row"], weight=1)
        self.reopen = tk.Button(root, command=self.open)
        self.reopen.grid(sticky="ew", pady=(8, 0))
        self.render()
        self.action.focus_set()

    def toggle_language(self):
        self.chinese = not self.chinese
        self.render()

    def toggle_theme(self):
        self.light = not self.light
        self.render()

    def change_mode(self):
        self.share.set(False)
        self.error = ""
        self.render()

    def render(self):
        def t(en, zh):
            return zh if self.chinese else en

        active = self.process is not None
        quick = self.mode.get() == "quick"
        shared = quick and self.share.get()
        # Sample Gate colors from web/src/theme.css, including keyboard focus.
        if self.light:
            bg, fg, muted, edge, accent, error = "#F2F4EE", "#141612", "#5B6254", "#72786C", "#415D00", "#A3222B"
        else:
            bg, fg, muted, edge, accent, error = "#0B0B0A", "#F5F7F1", "#A0A797", "#7E8476", "#BFFB0D", "#FF9895"
        for widget in (self.root, self.title.master, self.title, self.hint, self.status):
            widget.configure(bg=bg)
        self.title.configure(fg=fg)
        self.language.configure(text=t("中文", "English"))
        self.theme.configure(text=t("Dark", "深色") if self.light else t("Light", "浅色"))
        for widget in (self.language, self.theme, self.native, self.quick, self.sharing, self.action, self.reopen):
            widget.configure(bg=bg, fg=fg, activebackground=accent, activeforeground=bg,
                             disabledforeground=muted, highlightcolor=accent, highlightthickness=2,
                             highlightbackground=edge, relief="flat", padx=12, pady=8)
        for widget in (self.native, self.quick, self.sharing):
            widget.configure(anchor="w", selectcolor=bg, highlightbackground=bg,
                             state="disabled" if active else "normal")
        self.native.configure(text=t("Native iPerf3", "原生 iPerf3"))
        self.quick.configure(text=t("Browser quick test", "浏览器快测"))
        (self.quick if quick else self.native).configure(fg=accent, disabledforeground=fg)
        self.sharing.configure(text=t("Share quick test on the LAN", "在局域网共享快测"),
                               state="normal" if quick and not active else "disabled")
        hint = t("Only this device can open the page.", "仅本机可以打开页面。")
        if shared:
            hint = t("Other devices can run tests. Share only on a trusted network.",
                     "其他设备可以运行快测。请仅在可信网络中共享。")
        elif not quick:
            hint = t("The dashboard is local. Start an iPerf3 server from the dashboard when needed.",
                     "控制面板仅限本机访问。需要时可在面板中启动 iPerf3 服务。")
        self.hint.configure(fg=muted, text=hint)
        label = t("Start dashboard", "启动控制面板")
        if quick:
            label = t("Start sharing", "开始共享") if shared else t("Start quick test page", "启动快测页面")
        if not active:
            self.action.configure(bg="#BFFB0D", fg="#0B0B0A", activebackground="#D2FF50",
                                  activeforeground="#0B0B0A", highlightbackground="#0B0B0A")
        self.action.configure(text=t("Stop", "停止") if active else label, pady=12,
                              state="disabled" if self.stopping else "normal")
        status = t("Ready", "准备就绪")
        if self.stopping:
            status = t("Stopping…", "正在停止…")
        elif self.url:
            status = t("Sharing on the LAN", "正在局域网共享") if shared else t("Running locally", "正在本机运行")
        elif active:
            status = t("Starting…", "正在启动…")
        if self.error:
            status = t("Could not open the browser. Copy the local address below.",
                       "无法打开浏览器，请复制下方本机地址。") if self.url else self.error
        self.status.configure(text=status, fg=error if self.error else fg)
        self.addresses.configure(bg=bg, fg=fg, highlightcolor=accent, highlightbackground=edge,
                                 selectbackground=accent, selectforeground=bg, relief="flat")
        self.reopen.configure(text=t("Open in browser", "在浏览器中打开"),
                              state="normal" if self.url and not self.stopping else "disabled")

    def toggle(self):
        if self.process is None:
            self.start()
        else:
            self.stop()

    def start(self):
        if self.process or self.closing:
            return
        try:
            self.process = subprocess.Popen(command(self.mode.get(), self.share.get()),
                                            stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                            stderr=subprocess.PIPE)
        except OSError as exc:
            self.error = f"Cannot start WiFi Test. / 无法启动 WiFi Test。 {exc}"
            self.render()
            return
        # Drain both pipes without blocking the UI or mixing diagnostics with URLs.
        for stream in (self.process.stdout, self.process.stderr):
            os.set_blocking(stream.fileno(), False)
        self.output = self.diagnostics = b""
        self.error = ""
        self.deadline = time.monotonic() + 10
        self.render()
        self.root.after(50, self.poll)

    def open(self):
        if not self.url or self.stopping:
            return
        self.error = ""
        self.browser = queue.SimpleQueue()
        url = self.url + ("#lang=zh-Hans" if self.chinese else "#lang=en")
        threading.Thread(target=open_browser, args=(url, self.browser), daemon=True).start()
        self.render()

    def poll(self):
        child = self.process
        exited = child.poll() is not None
        self.diagnostics = (self.diagnostics + (child.stderr.read() or b""))[-1024:]
        self.output += child.stdout.read() or b""
        while not exited and not self.stopping and b"\n" in self.output:
            raw, self.output = self.output.split(b"\n", 1)
            line = raw.decode("utf-8", "replace")
            if not self.url:
                if not ready_url(line, self.mode.get()):
                    self.stop()
                    self.error = "Invalid local address. / 本机地址无效。"
                    break
                self.url = line
                self.addresses.insert("end", line)
                self.open()
            elif self.share.get() and line.startswith("http://"):
                self.addresses.insert("end", line)
        if exited:
            if not self.stopping:
                self.error = self.diagnostics.decode("utf-8", "replace").strip() or (
                    "WiFi Test stopped unexpectedly. / WiFi Test 意外停止。")
            child.stdin.close()
            child.stdout.close()
            child.stderr.close()
            self.process = None
            self.url = ""
            self.stopping = False
            self.share.set(False)
            self.addresses.delete(0, "end")
            if self.closing:
                self.root.destroy()
            else:
                self.render()
            return
        if self.stopping:
            if time.monotonic() > self.deadline:
                child.kill()
        elif not self.url and time.monotonic() > self.deadline:
            self.stop()
            self.error = "Startup timed out. / 启动超时。"
        elif self.url and not self.browser.empty() and not self.browser.get():
            self.error = "browser"
            self.render()
        self.root.after(100, self.poll)

    def stop(self):
        if not self.process or self.stopping:
            return
        self.error = ""
        self.stopping = True
        # EOF also reaches the host if the launcher crashes or loses its display.
        self.process.stdin.close()
        self.deadline = time.monotonic() + 8
        self.render()

    def close(self):
        self.closing = True
        if self.process:
            self.stop()
        else:
            self.root.destroy()


def main():
    if tk is None:
        sys.exit(NO_GUI)
    try:
        root = tk.Tk()
    except tk.TclError:
        sys.exit(NO_GUI)
    app = Launcher(root)
    try:
        root.mainloop()
    finally:
        if app.process:
            app.process.stdin.close()


if __name__ == "__main__":
    main()
