# Linux desktop plan / Linux 桌面版开发计划

The first target is a per-user portable desktop distribution for glibc Linux on x86-64 and ARM64. The Go host serves the existing bilingual dashboard on loopback and runs the pinned native iPerf3 engine. The graphical launcher is optional. The terminal entry point works without a graphical session.

## 范围与取舍

首版以 Debian 12 和 Ubuntu 24.04 同类 glibc 环境为目标，交付 amd64、arm64 两种 tar.gz 包。保留现有快速测试命令行入口。复用桌面版的中英文控制台、图标和结果格式。图形启动器使用系统 Python 3 和 Tk，终端启动无需图形依赖。无需管理员权限运行。暂缓发行版软件源、系统常驻服务、自动更新和 Linux 服务发现。

## 执行顺序和验收

1. **建立基线**。核对版本、桌面入口、原生引擎清单和前端规则。为 Linux 建立隔离的测试环境。确认可沿用现有授权、回环控制和客户端协议后，三组并行开发。
2. **主机与数据**。实现图形入口、终端前台运行和退出清理。客户端和服务端可同时运行，启动应用不自动监听 iPerf3，切换页面保留用户启动的服务端。停止时只回收应用拥有的进程。结果和三个配置存入 XDG 数据目录，验证跨进程写入、打开目录、回收站失败保留文件。
3. **网络与测量**。识别本机监听、测试路径、空闲与负载 RTT。采集可用的无线信号和速率，保留带时间的原始样本。覆盖有线、回环、隧道、权限不足和工具缺失，不生成虚假数值，不申请定位权限。
4. **启动器与前端**。复用设计系统和双语控制台。默认仅本机，快速测试显式共享才监听局域网。验证切换、停止、异常退出、历史操作、图表和 Linux 文案。没有可用的服务发现时保留手动地址和端口。
5. **打包和联调**。校验固定版本 iPerf3 源码和许可证，生成双架构可携带包、校验和、图标和可选桌面菜单入口。在 Linux 验证实际 TCP 和 UDP 回环、保存和重启、退出清理及启动器。分别标注原生、模拟、交叉编译和缺少硬件的项目。回环结果不代表无线性能。
6. **审查与交付**。回归已有平台，核对差异、依赖和本地检查。使用英文 PR，合并后从主分支构建发布包。记录运行步骤、可选依赖和验证边界。

仅在需改变默认监听范围、引入特权服务或改变现有数据兼容性时重新评估产品决定。单一架构或外设受阻时保留可复现的记录，其他工作继续。
