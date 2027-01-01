# Local history, links and emulator checks

[简体中文](#简体中文) · [Native tests](native.md) · [Browser tests](browser.md) · [Android](android.md) · [iOS](ios.md)

## Everyday use

- Filter native history by local save date, IPv4 address, protocol, outcome and note. Filters apply before pagination. Changing them resets deletion checkboxes. Compare retains two to four selections, flags records outside the filters and explains missing differences. The first selected record is the baseline. Unknown or changed paths and different path sources prevent differences.
- **Use these settings** restores the test parameters without the old note or results. Three quick profiles remain in `Profiles.json`. Save up to 12 additional templates in `Templates.json`. Omitting the address keeps the current address on recall. Neither action starts a test.
- After a complete HTTP test, choose **Save in this browser**. This history belongs to one browser and origin, including port. JSON includes raw samples. CSV contains a row per run. Export before clearing site data or leaving a page where storage failed.
- Start a native LAN listener in WiFi Test. Open its QR link in the installed mobile app, verify both fields and start manually. Loopback, external and stopped servers have no code. The link carries only a canonical IPv4 address and a port from 1024 to 65535. A custom URL scheme does not authenticate a peer. Network checks still apply at start.
- Mobile tests identify Wi-Fi or Ethernet only from a unique match to the actual iPerf3 source. Android may report RSSI, frequency, Tx and Rx link rates. Android 9–11 also request Wi-Fi state access. Missing readings stay blank. iOS does not convert relative signal strength to dBm. Keep device data, emulator readings and synthetic fixtures separate.

## Two clients on one Mac

Use disposable Android 16 emulators on a development Mac with `adb`, `lsof`, Python 3, and an absolute path to a trusted iPerf3 3.22.2 executable. Install the standard [debug APK](android.md) on both. Check that both have a directly connected IPv4 subnet containing the host alias `10.0.2.2`. For two instances of the same AVD, launch each with `-read-only -no-snapshot` and a different available even port. Keep both awake and unlocked.

The [driver](../tools/concurrent/run.py) force-stops and relaunches the app on each selected emulator. It fills the endpoint and **presses Start automatically**. It reads new debug records with `run-as`. Use only dedicated test data. Substitute the IDs from `adb devices`, a new output directory for each invocation and your local executable path.

```sh
python3 -m unittest discover -s tools/concurrent -v
python3 tools/concurrent/run.py --serials emulator-5554 emulator-5556 \
  --iperf3 "$IPERF3" --out output/pair-tcp
python3 tools/concurrent/run.py --serials emulator-5554 emulator-5556 \
  --iperf3 "$IPERF3" --out output/pair-udp --protocol udp --rounds 1
```

Default TCP runs three pairs. Both clients measure download then upload, one stream, 1 s warm-up and 10 s measured per direction. UDP uses 10 Mbps per client. Try `--stagger 1`, `--fault cancel-a` or `--fault stop-a` separately. A normal pair needs at least 8 s of estimated overlap per direction by default. Fault checks require the expected outcome on A and a complete B. Each client has its own loopback process and port.

Open `index.html` or read `summary.json`. Each session directory includes two client records when available and the host interval logs. The host uses a monotonic clock to estimate overlap from iPerf3 interval events, excluding warm-up. Event delivery can introduce skew. Totals are blank unless complete receiver intervals exactly cover the common window on both clients. Full-run Mbps values cannot be added to infer aggregate throughput. These checks measure scheduling and recovery in a virtual network. They cannot establish wireless capacity or fairness.

## Optional UDP echo experiment

Standard builds have no echo service or probing. In a separate checkout or test build directory, run the companion and an iPerf3 server in separate terminals. Leave both on loopback. Use the [Android build prerequisites](android.md).

```sh
go run ./tools/echoqa -download-delay 20ms
# Another terminal
"$IPERF3" -s -B 127.0.0.1 -p 25211
# Build an emulator debug APK in a third terminal
WIFI_TEST_ECHO_QA=1 mobile/android/build.sh arm64-v8a
```

Install the APK with `-echoqa` in its filename on a dedicated emulator. Open the link below or type the target, then start a test. Force the standard build by unsetting `WIFI_TEST_ECHO_QA` and rebuilding. The experimental APK uses the same package ID and a private `EchoQA/Results` subdirectory. Keep it off personal devices.

```sh
adb -s emulator-5554 shell am start -a android.intent.action.VIEW \
  -d "'wifitest://connect?host=10.0.2.2&port=25211'"
```

The companion only binds UDP `127.0.0.1:45299`. Delay affects download probes only. Use `-drop-every 2` to simulate loss. Stop both processes with Ctrl+C. The embedded engine accepts loopback for host or simulator fixtures and the host alias on Android emulators. The experiment never targets the throughput port. On iOS use a simulator engine test for loopback. The normal app still rejects local or out-of-subnet targets.

Each probe carries 24 bytes and expects the same payload back. The experiment schedules five idle probes and one per measured second per direction and run. It ignores duplicate, stale or late replies. Each median requires three replies and at least 60% of planned probes. The change is the loaded median minus the idle median. JSON `echo` stores monotonic nanosecond offsets within each window. Missing replies leave RTT blank. A changed source or path invalidates the report. Throughput can still finish.

## 简体中文

### 历史与扫码

- **测试历史** 可组合筛选本地保存日期、IPv4、协议、状态和备注。筛选先于分页。条件变化会重置删除勾选。对比独立保留 2–4 条，以首条为基准，标明筛选外记录。路径未知、切网或来源不一致时只并排显示，并说明原因。
- **使用这次设置** 只恢复参数，不复制旧备注和结果。三组快捷配置保留在 `Profiles.json`，另外可在 `Templates.json` 保存 12 个模板。模板未存地址时沿用表单当前地址。应用后请核对再开始。
- 完成 HTTP 快测后手动选择 **保存到此浏览器**。换浏览器、协议、主机或端口将看到不同历史。JSON 含采样，CSV 每轮一行。存储失败或清理站点数据前，请先导出。
- 在本工具中开启原生局域网服务，使用已安装的移动 App 打开二维码链接。链接只含 IPv4 和 1024–65535 端口。回环地址、外部服务和已停止的服务不显示二维码。自定义链接无法证明服务端身份，请核对后手动开始。启动时仍会校验目标网段。
- 仅当实际源地址唯一匹配接口时才识别 Wi-Fi 或有线网络。Android 可按系统支持情况记录 RSSI、频率及收发链路速率。Android 9–11 额外声明 Wi-Fi 状态权限。缺测留空。iOS 不把相对强度换算成 dBm。模拟器与合成样本会单独标记。

### 双机并发

按[双端命令](#two-clients-on-one-mac)准备两台解锁的 Android 16 模拟器，分别安装普通调试 APK，确认网段覆盖 `10.0.2.2`。同一 AVD 的两个副本用不同偶数端口及 `-read-only -no-snapshot`。将示例中的编号换为 `adb devices` 的实际值，`IPERF3` 指向可信的本机 3.22.2 可执行文件。每次指定新目录。

脚本会重启两个测试 App、填值并自动点击开始，通过 `run-as` 只回收本轮记录。请使用隔离数据。默认三轮 TCP，每端独立分配回环服务，单流先下载后上传，每向预热 1 秒、计量 10 秒。UDP 每端限速 10 Mbps。可分别追加 `--stagger 1`、`--fault cancel-a` 或 `--fault stop-a`，检查错峰、取消和服务退出。

用浏览器打开 `index.html`，或读取 `summary.json`。按主机单调时钟估算共同计量区间，事件送达会有误差。默认每向至少重叠 8 秒。故障用例要求 A 按预期结束，B 正常完成。只有两端接收字节均完整覆盖共同窗口才计算合计，其余留空。结果仅验证虚拟环境下的调度和恢复，不用于评价无线容量和公平性。

### UDP 回显实验

按[回显命令](#optional-udp-echo-experiment)分别启动配套程序、iPerf3 和测试构建。只在专用 Android 模拟器上安装文件名包含 `-echoqa` 的 APK，目标为 `10.0.2.2:25211`。该包与普通版共用应用标识，结果独立保存在 `EchoQA/Results`。iOS 用模拟器引擎驱动验证回环。普通版不启用探测或回包服务。取消环境变量后重新构建即可恢复普通版。

回包端只监听本机 UDP 45299，测试流量端口独立。示例仅给下载探测增加 20 毫秒延迟，可用 `-drop-every 2` 模拟丢包。每个探测及回包各含 24 字节载荷。先测 5 次空闲，正式计量每秒一次，排除预热与暂停。每组至少收到 3 次有效回复，且达到计划数的 60% 才显示中位数。增量为负载中位数减去空闲中位数。JSON 的 `echo` 保留各窗口内的单调时间偏移，单位为纳秒。缺测留空，切换路径则作废。停止回包后吞吐量仍可完成。使用 Ctrl+C 关闭两个服务。
