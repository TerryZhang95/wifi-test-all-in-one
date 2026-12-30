# 前端架构与验收

[浏览器快测](browser.md)和[原生 iPerf3 控制台](native.md)共用 Preact、页头和[「采样窗口」设计规范](frontend-design-system.md)。两种模式的任务由不同进程管理。快测在当前标签页的 Worker 中运行，原生任务由 Mac 宿主管理，重新打开面板可以恢复查看。

## 从哪里开始

[应用入口](../web/src/app.jsx)按路径加载页面。运行和构建命令见[贡献指南](../CONTRIBUTING.md#run-locally)。开发服务器只代理浏览器快测 API。查看原生界面时使用 Mac 宿主输出的地址。

| 修改目标 | 主要文件 | 验收重点 |
| --- | --- | --- |
| 页头、主题与语言 | [页头](../web/src/header.jsx)、[语义颜色](../web/src/theme.css)、[基础控件](../web/src/style.css)、[翻译](../web/src/i18n.js) | 离线可用，切换语言或主题时输入和运行中的任务保持不变 |
| 浏览器快测 | [设置](../web/src/settings.js)、[Worker](../web/src/worker.js)、[测量](../web/src/measure.js) | 依据服务端能力限制选项，验证预热、传输、轮间暂停、取消和标签页中断 |
| 原生控制台 | [页面](../web/src/native.jsx)、[本机接口](../web/src/native.js)、[发现与路径](../web/src/network.jsx)、[配置](../web/src/profiles.jsx) | 客户端和服务端独立恢复，切页不启停监听。选择设备或配置只填值，运行需明确点击 |
| 时间线与对比 | [样本配对](../web/src/wifi-series.js)、[读数模型](../web/src/wifi-chart-model.js)、[图表](../web/src/wifi-chart.jsx) | 区分零值、缺测及暂停，检查同轮两个方向的时间轴和旧记录兼容性 |
| 历史与导出 | [结果](../web/src/results.jsx)、[选择与分页](../web/src/history.js)、[CSV](../web/src/sample-csv.js) | 分离勾选删除与对比操作，验证跨页选择、部分失败以及原始样本索引 |

## 测试入口

- [中英文本地化](mac-chinese-plan.md)覆盖原生窗口、网页与系统权限提示的语言边界。
- [客户端测试用例](mac-client-test-plan.md)覆盖角色切换、参数、图表、历史和配置。使用隔离的测试记录验证删除。
- [无线样本与速率配对](mac-wifi-timeline.md)解释时间区间、实际路径和样本导出。

## 集成检查


- 运行 `npm test --prefix web` 与 `npm run build --prefix web`。用真实浏览器覆盖快测、原生双角色、本机回环、断开重连和历史回看，保留操作与结果记录。
- 深浅主题分别检查 1440、1080、790、680、520、390、320 px 及 200% 放大。测试长地址、40 字符预设、240 字符备注、长文件名和五位数速率。整页不横向滚动，长表格局部滚动。
- 键盘检查焦点、表单修复、弹窗退出与焦点返回。检查触控热区、强制色彩、减少动画和打印。普通文字对比度至少 4.5∶1，关键控件轮廓至少 3∶1。
