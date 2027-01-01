# WiFi Test All-in-One

[English](README.md) · 简体中文

在局域网内测量吞吐量，观察网速和 Wi-Fi 信号强度如何随时间变化。Mac 和 Linux 桌面版内置 iPerf3，操作面板在浏览器中打开。测速无需账号或互联网连接。

| 测量目标 | 模式 | 所需设备 |
| --- | --- | --- |
| TCP 吞吐量、UDP 丢包和抖动、负载延迟 | [原生 iPerf3](#原生测速) | 受支持的电脑或手机和同一局域网内的 iPerf3 服务端 |
| 手机或平板的 HTTP 下载、上传、延迟和抖动 | [浏览器快测](#浏览器快测) | 一台运行 WiFi Test 的主机，访问设备只需浏览器 |

> **仅在可信局域网使用。** 能访问共享端口的设备无需登录即可发起测试。请勿将端口开放到公网，用完后及时停止共享。一次测试可能传输数 GB 数据。

![WiFi Test 在 Mac 上显示下载和上传结果的控制面板](docs/images/native-zh-CN.png)

*截图展示的是单台 Mac 的回环测试。数据只在本机传输，图中速率不代表 Wi-Fi 速度。*

## 其他平台的原生版本

| 平台 | 当前交付 | 剩余验证 |
| --- | --- | --- |
| [Linux x86-64 / ARM64](docs/linux.md) | 可构建便携包，支持原生客户端、服务端和浏览器快测 | 无线网卡实测、原生 x86-64 和更多发行版 |
| [Windows 10/11 x64](docs/windows.md) | 可构建未签名的当前用户安装包，支持原生客户端、服务端和浏览器快测 | [安装、运行与卸载](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/9) |
| [iPhone 和 iPad，iOS 16+](docs/ios.md) | 可用 Xcode 构建 arm64 模拟器版和真机版 | [模拟器与签名真机测试](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/45) |
| [Android 9+](docs/android.md) | 可构建 arm64-v8a 或 x86_64 调试 APK | [真机与 x86_64 运行验证](https://github.com/TerryZhang95/wifi-test-all-in-one/issues/47) |

使用手机测速时，先在同一局域网的电脑上启动 iPerf3 服务端，再在手机上输入电脑的 IPv4 地址和端口。也可以用已安装的 App 打开本工具局域网服务端显示的二维码链接。链接只填入地址和端口，核对后手动开始。测速期间请保持应用在前台。手机使用原生 iPerf3 传输数据，共享界面负责控制、历史和导出。详见[跨平台开发和验收计划](docs/platform-plan.md)。

## 安装 Mac 预览版

支持搭载 **Apple 芯片** 且运行 **macOS 12 或更高版本** 的 Mac。可[从源码构建安装包](#从源码构建)，也可使用可信来源提供的 arm64 `.pkg` 和配套的 SHA-256 校验文件。核对校验值后，退出正在运行的 WiFi Test，再打开安装包。应用和引擎使用临时签名，安装包没有 Developer ID 签名，也未经过公证，macOS 可能阻止安装。

从“应用程序”打开 **WiFi Test**。启动时不会自动开启服务。点击 Mac 窗口左下角或网页右上角的语言按钮即可[切换中英文](docs/mac-chinese-plan.md#使用方式)。

## 原生测速

要测 Wi-Fi，建议将服务端 Mac 用网线接到路由器，客户端 Mac 连接 Wi-Fi。两台 Mac 都选择 **原生 iPerf3 → 启动控制面板**。

1. **服务端 Mac**　选择 **服务端**，在 **网络接口** 中选择有线局域网地址，端口保持为 `5201`。点击 **启动服务**。显示 **等待客户端连接** 后，点击 **复制地址**。
2. **客户端 Mac**　选择 **客户端**，将地址和端口一起粘贴到 **服务端 IPv4 地址**，选择 **TCP → 开始测试**。如果同一子网内已有 iPerf3 服务端，也可以直接填写它的 IPv4 地址和端口。
3. **测试 UDP**　选择 **UDP → UDP 设置**，调整发送速率（默认 100 Mbps），然后点击 **应用 → 开始测试**。查看接收速率、丢包和抖动。达到目标速率并不表示已测出最大带宽。
4. **结束测试**　在服务端 Mac 点击 **停止服务**。关闭浏览器标签页后，任务仍会运行。点击 **停止控制面板** 或退出应用，即可结束应用管理的任务。

如需自动查找，在启动服务前勾选 **通过 Bonjour 发布服务**。在客户端勾选 **查找服务器**，再点击目标旁的 **使用**。

**只有一台 Mac？** 在 **服务端** 选择 **仅本机（回环）**（`127.0.0.1`），点击 **启动服务**。切到 **客户端**，点击运行中服务旁的 **使用**，再点 **开始测试**。切换角色时服务会继续运行，测完请点击 **停止服务**。

### 查看和保存结果

- 先确认测试路径显示 **Wi-Fi**。切换到 **时间线** 并显示 **RSSI**，就能[对照同一时刻的信号强度与吞吐量](docs/mac-wifi-timeline.md)。**对比** 视图将先后执行的下载和上传曲线都从零秒画起。即使流量走其他路径，Mac 也可能显示无线读数。
- 在 **测试历史** 中可跨页筛选、对比 2–4 条记录、复用参数，或导出 JSON 与 CSV。除三组快捷配置外，还能另存 12 个模板。原生客户端记录会自动保存在 `~/Library/Application Support/WiFi Test/Results/`。分享文件前请检查地址、备注和无线样本。更多操作与排查方法见[原生测速指南](docs/native.md)。

## 浏览器快测

如果控制面板正在运行，先停止它。在 Mac 窗口选择 **浏览器快测 → 开始共享**。在同一局域网内的另一台设备上，用浏览器打开窗口中显示的局域网地址（端口 `8080`），点击 **开始测试**，并让网页保持在前台。完成后在 Mac 点击 **停止共享**。访问设备无需安装软件，也无法控制原生引擎。详见[浏览器和命令行指南](docs/browser.md)。

完成测试后，点击 **保存到此浏览器** 即可保留当前地址和端口的记录。清除站点数据前，可导出完整 JSON 或逐轮汇总 CSV。模拟器联调和 UDP 回显实验见[本机测试指南](docs/local-testing.md#简体中文)。

## 从源码构建

准备 Git、Go 1.26.12 或更高版本、仍在支持期内的 Node.js LTS 版（22.12 或更高版本）和 npm。请完整克隆仓库，保留[构建编号](docs/versioning.md)所需的提交历史。

```sh
git clone https://github.com/TerryZhang95/wifi-test-all-in-one.git
cd wifi-test-all-in-one
```

**内置 iPerf3 的 Mac 应用**　请在搭载 Apple 芯片的 Mac 上安装 Xcode 命令行工具，在干净的工作区运行以下命令。脚本结束时会显示[安装包所在目录](packaging/README.md)。

```sh
./packaging/build.sh
```

**独立浏览器快测服务**　先构建前端，再由 Go 嵌入页面。这个程序仅提供 HTTP 快测，按 Ctrl+C 停止。

```sh
npm ci --prefix web
npm run build --prefix web
go build -trimpath -o wifi-test .
./wifi-test
```

## 项目资料

[贡献指南](CONTRIBUTING.md) · [项目架构](docs/architecture.md) · [HTTP 接口](docs/api.md) · [设计规范](docs/frontend-design-system.md) · [安全说明](SECURITY.md)

WiFi Test 采用 [MIT 许可证](LICENSE)。随应用分发的第三方组件保留[各自的许可证](packaging/README.md#engine-and-licenses)。
