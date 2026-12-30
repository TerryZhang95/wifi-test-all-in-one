# WiFi Test for Linux / Linux 使用说明

## Start on Linux

Use the **amd64** archive for an x86-64 computer or **arm64** for AArch64. The target is a glibc desktop such as Debian 12 or Ubuntu 24.04. Check the archive with `sha256sum -c SHA256SUMS` in the download folder. Extract it into your home directory and keep the files together. The archive includes the Go host, iPerf3, a launcher, the app icon, build metadata and licenses. No root account, system iPerf3 or background service is required.

From the extracted directory, run one of these commands.

| Command | Effect |
| --- | --- |
| `./wifi-test` | Open the idle graphical launcher. Requires a desktop, Python 3 and Tk (`python3-tk` on Debian). Select native or quick mode, then start. |
| `./wifi-test --native-control` | Print a local browser URL. Open it on this computer and keep the terminal running. No Python required. |
| `./wifi-test --quick` | Serve the browser quick test on 127.0.0.1 port 8080. Add `--share` only to share it on a trusted LAN. |
| `python3 -I menu.py` | Add this folder to the current user's applications menu. Run `python3 -I menu.py --remove` before moving or deleting it. |

The native dashboard listens on 127.0.0.1 port 17865 or a free loopback port. Starting it leaves the iPerf3 server off. To check the installation, select **Server**, start on **127.0.0.1** port **5201**, then switch to **Client** and run TCP or UDP against that same address and port. Server and client can run together. Local traffic stays on the computer.

For Wi-Fi measurements, use a separate wired server on the same trusted LAN. Select its LAN IPv4 address explicitly and enter that address and port on the client. Allow the selected TCP port and, for UDP, the same UDP port. The iPerf3 listener and shared quick test have no access password. Keep them off the public internet. Linux has no Bonjour discovery. Local detection matches visible IPv4 iPerf3 sockets in /proc. For a separate server use the executable name `iperf3` and `-4`. Other users' processes and IPv6 wildcard sockets may be invisible.

Stop the launcher, close its window or press Ctrl+C in the terminal to close the dashboard and its managed processes. A browser tab can close independently. External servers stay running.

## Data and optional tools

Native results are individual JSON files in `$XDG_DATA_HOME/wifi-test/Results`, defaulting to `~/.local/share/wifi-test/Results`. Named settings are in the parent directory's `Profiles.json`. Review addresses and notes before sharing files. Removing the menu entry or application keeps these data.

- `iputils-ping` and permitted ICMP replies enable idle and loaded RTT. Blocked or insufficient replies leave the value unavailable.
- `iw` and the wireless driver determine which signal, transmit rate, channel, band and width readings are available. Some drivers expose only signal via /proc/net/wireless. The app does not scan for networks or store SSID or BSSID. Inspect the saved timeline alongside throughput samples. Loopback does not measure Wi-Fi.
- Opening a result folder needs `xdg-utils` and a file manager. Deletion uses `gio trash` from `libglib2.0-bin`. If Trash is unavailable, the app has no permanent-delete fallback.

## 中文快速上手

用 `uname -m` 查看架构。x86_64 选 amd64，aarch64 选 arm64。在压缩包所在目录执行 `sha256sum -c SHA256SUMS`，解压到自己的目录，保留完整文件夹。运行无需管理员权限，也不用另装 iPerf3。

1. 有桌面、Python 3 和 Tk 时运行 `./wifi-test`，选择语言和模式后启动。也可以直接运行 `./wifi-test --native-control`，在本机浏览器打开终端打印的地址。此时尚未启动 iPerf3 服务端。
2. 本机验证时，在服务端选择 `127.0.0.1` 和端口 `5201` 并启动。切回客户端，使用相同地址和端口测试 TCP 或 UDP。回环结果不代表 Wi-Fi 速度。测无线性能时建议另一台电脑有线连接，在服务端明确选择局域网地址，客户端手填对端地址和端口。Linux 暂不支持 Bonjour。
3. 浏览器快测使用 `./wifi-test --quick`，仅在可信局域网共享时加 `--share`。共享快测和 iPerf3 服务端均无需密码。请勿将端口暴露在公网。
4. 关闭启动器或在终端按 Ctrl+C 会停止应用管理的进程。关闭浏览器标签页不会停服，独立启动的 iPerf3 不受影响。
5. 结果默认在 `~/.local/share/wifi-test/Results`，配置保存在上一级目录。设置了绝对路径的 `XDG_DATA_HOME` 时会使用该目录。无线信息取决于驱动和 `iw`，延迟取决于 `ping` 和 ICMP 权限。打开文件夹需要 `xdg-open`，移到回收站需要 `gio trash`。缺失读数会留空。
6. 运行 `python3 -I menu.py` 添加当前用户的菜单入口。升级、移动或删除目录之前运行 `python3 -I menu.py --remove`，换到新目录再添加。移除程序会保留测试记录。

## Build and verify / 构建与验证

Use a clean full checkout with Go 1.26.12 or newer, a Node.js version supported by the locked Vite dependency, npm, Python 3.11+, curl, tar, make and GCC. On Debian install `build-essential` and the optional packages above. From the repository root, substitute the desired architecture below. Building amd64 on arm64 also needs `gcc-x86-64-linux-gnu` and `libc6-dev-amd64-cross`. Use the corresponding aarch64 compiler and arm64 headers for the reverse direction.

```sh
arch=amd64
python3 packaging/linux/build.py "$arch"
IPERF3="$PWD/bin/linux-engines/$arch/iperf3" go test -tags desktop ./...
xvfb-run -a python3 -m unittest discover -s packaging/linux -p test_launcher.py
```

Run tests on the matching architecture. The graphical test requires Tk, Xvfb and xauth. Extract the archive from `output/WiFi-Test-<version>-linux-<arch>/` and run `python3 packaging/linux/smoke.py /path/to/extracted-folder` on Linux with working Trash. This runs loopback transfers, restarts the dashboard, checks a saved profile and deletes a temporary result using an isolated data directory.

The engine build checks the source and license against packaging/iperf3.json. Set `IPERF_ARCHIVE` to a local source tarball for offline engine builds. For a split build, run with `--engine-only` on Linux and copy the entire `bin/linux-engines/<arch>` directory to the same commit on the packaging machine. Use `--reuse-engine` only with your own trusted output. The checksum detects changes during transfer and does not authenticate the compiler or builder.


## Verification scope / 验证范围

Debian 12 ARM64 in a virtual machine is the primary test environment. The x86-64 checks use QEMU user-mode emulation on the same kernel. Use native hardware for performance testing. During development we observed intermittent crashes in the emulated x86-64 iPerf3 process with QEMU 7.2. The same engine completed loopback transfers with QEMU 10.0.2. Desktop integration, available radio fields and Wi-Fi throughput still need checks on the intended hardware and distribution.

开发验证使用 Debian 12 ARM64 虚拟机，x86-64 通过 QEMU 用户模式运行。旧版 QEMU 7.2 下曾观察到进程异常退出，换用 10.0.2 后同一引擎完成回环测试。实际无线指标、文件管理器集成和性能仍需在目标机器上核实。
