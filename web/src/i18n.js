// Only localize presentation. API fields, error payloads, user content and
// exported measurements keep their original values, even during a live switch.
const key = 'wifi-test-language'
const valid = value => value === 'zh-Hans' || value === 'en'

export function resolveLanguage(saved, preferred) {
  if (valid(saved)) return saved
  return /^zh(-|$)/i.test(preferred || '') ? 'zh-Hans' : 'en'
}

// The desktop launcher can explicitly choose the UI for a new local tab.
// Consume the fragment once so a later browser choice survives reloads.
function launcherLanguage() {
  if (location.hostname !== '127.0.0.1') return
  const choice = /^#lang=(zh-Hans|en)$/.exec(location.hash)?.[1]
  if (choice) {
    try { history.replaceState(history.state, '', location.pathname + location.search) } catch { /* Restricted context. */ }
    try { localStorage.setItem(key, choice) } catch { /* Storage is optional. */ }
  }
  return choice
}

function initialLanguage() {
  if (typeof document === 'undefined') return 'en'
  let stored
  try { stored = localStorage.getItem(key) } catch { /* Storage is optional. */ }
  return launcherLanguage() ?? resolveLanguage(stored, navigator.language)
}

let current = initialLanguage()
export const language = () => current
export const isChinese = () => current === 'zh-Hans'
export const t = (en, zh) => isChinese() ? zh : en
export const runLabel = n => t('Run ' + n, '第 ' + n + ' 轮')

function updateDocument() {
  document.documentElement.lang = t('en', 'zh-CN')
  document.title = t('WiFi Test All-in-One', 'WiFi Test · 网络测速')
}
if (typeof document !== 'undefined') {
  updateDocument()
  window.addEventListener('hashchange', () => setLanguage(launcherLanguage()))
}

export function setLanguage(next) {
  if (!valid(next) || next === current) return
  current = next
  if (typeof document === 'undefined') return
  updateDocument()
  try { localStorage.setItem(key, next) } catch { /* Keep the in-memory choice. */ }
  window.dispatchEvent(new Event('wifi-test-language'))
}

const paths = new Map([
  ['Local Self-Test', '本机自测'], ['Loopback', '本机回环'], ['Ethernet', '以太网'],
  ['Tunnel', '网络隧道'], ['Unknown', '未知'], ['This Mac', '本机'], ['This device', '本机'],
])
export const pathLabel = text => isChinese() ? paths.get(text) ?? text : text

const messages = new Map([
  ['Invalid history filters.', '测试历史筛选条件无效。'],
  ['Check the template name, address, port and test settings.', '请检查模板名称、地址、端口和测试设置。'],
  ['Invalid template ID.', '模板 ID 无效。'],
  ['Check for a duplicate name or a changed template. Save up to 12 templates.', '请检查模板是否重名或已更改。最多可保存 12 个模板。'],
  ['Cannot access saved templates on this device.', '无法访问本机保存的模板。'],
  ['A local test is using this server. Stop the client test first.', '本机测试正在使用该服务，请先停止客户端测试。'],
  ['Allow local network access in System Settings to use Bonjour.', '请在系统设置中允许访问本地网络。'],
  ['An external iPerf3 server is already listening here. WiFi Test will not stop it.', '已有外部 iPerf3 服务在此监听，WiFi Test 不会停止该服务。'],
  ['Bonjour is unavailable on this build. Enter an address manually.', '当前版本不支持自动发现。'],
  ['Bonjour is unavailable. Check local network access or enter an address manually.', '自动发现暂不可用，请检查本地网络权限。'],
  ['Cannot access saved profiles on this device.', '无法访问本机保存的配置。'],
  ['Cannot listen on this address. Check the network interface and port.', '无法监听此地址，请检查网络接口和端口。'],
  ['Cannot reach the iPerf3 server. Check the address and network.', '无法连接到 iPerf3 服务端，请检查地址和网络。'],
  ['Cannot start iPerf3. Check the app installation.', '无法启动 iPerf3，请检查应用是否安装完整。'],
  ['Check for a duplicate name or a changed profile. Save up to three profiles.', '请检查配置是否重名或已更改。最多可保存 3 个配置。'],
  ['Check the note or discovery settings.', '请检查备注或设备发现设置。'],
  ['Check the profile name, address, port and test settings.', '请检查配置名称、地址、端口和测试设置。'],
  ['Choose a LAN address and a valid port to advertise.', '请选择局域网地址和有效端口以发布服务。'],
  ['Choose a directly connected IPv4 address.', '请选择直连网络中的 IPv4 地址。'],
  ['Choose a local interface or enter an IPv4 address on a directly connected network.', '请选择本机网络接口，或输入直连网络中的 IPv4 地址。'],
  ['Choose client or server.', '请选择客户端或服务端。'],
  ['Connection refused. Start the iPerf3 server and check the port.', '连接被拒绝，请启动 iPerf3 服务并检查端口。'],
  ['Could not access this result. Refresh history or check file permissions.', '无法访问此结果，请刷新测试历史或检查文件权限。'],
  ['Could not read history. Refresh and try again.', '无法读取测试历史，请刷新后重试。'],
  ['Discovery unavailable. Check local network access or use a manual address.', '无法发现设备，请检查本地网络权限或手动输入地址。'],
  ['Invalid profile ID.', '配置 ID 无效。'],
  ['Invalid request method.', '请求方式无效。'],
  ['Invalid settings. Check the values and try again.', '设置无效，请检查参数后重试。'],
  ['Network address changed. Restart the server to advertise it.', '网络地址已改变，请重启服务以重新发布。'],
  ['Result not saved. Check available space and folder permissions, then export a copy.', '结果未保存，请检查可用空间和文件夹权限，再导出副本。'],
  ['The bundled iPerf3 engine is unavailable. Reinstall WiFi Test or use Browser quick test.', '内置 iPerf3 引擎不可用，请重新安装 WiFi Test 或使用浏览器快测。'],
  ['The iPerf3 server did not start listening. Check the interface and retry.', 'iPerf3 服务未能开始监听，请检查网络接口后重试。'],
  ['The iPerf3 server is busy. Retry when the other test finishes.', 'iPerf3 服务端正忙，请等其他测试结束后再试。'],
  ['The selected network address is no longer available.', '所选的网络地址已不可用。'],
  ['The test timed out. Check the connection and retry.', '测试超时，请检查连接后重试。'],
  ['This port is already in use. Stop the other server or choose another port.', '端口已被占用，请停止其他服务或更换端口。'],
  ['This role is already active. Stop it before starting another.', '该角色正在运行，请先停止当前任务。'],
  ['This session has expired. Reload the dashboard.', '会话已过期，请重新加载控制面板。'],
  ['This test is no longer active.', '测试已结束。'],
  ['Unable to check iPerf3 on this device.', '无法检查本机 iPerf3 服务。'],
  ['Unknown control endpoint.', '未知的控制接口。'],
  ['Unsupported test settings. Check the address, port and options.', '不支持当前测试设置，请检查地址、端口和选项。'],
  ['Use the local dashboard opened by WiFi Test.', '请使用 WiFi Test 打开的本机控制面板。'],
  ['iPerf3 is unavailable.', 'iPerf3 不可用。'],
  ['iPerf3 returned incomplete or invalid test data.', 'iPerf3 返回的测试数据不完整或无效。'],
  ['iPerf3 stopped unexpectedly. Check the connection and retry.', 'iPerf3 意外停止，请检查连接后重试。'],
  ['Test interrupted. Keep this tab visible and try again.', '测试已中断，请保持此标签页可见并重试。'],
  ['Cannot run the test. Reload in an up-to-date browser.', '无法运行测试，请使用新版浏览器重新加载。'],
  ['Server busy. Wait a moment and try again.', '服务端正忙，请稍后重试。'],
  ['Unexpected server limits. Check the server version.', '服务端参数限制异常，请检查服务端版本。'],
  ['No measurable transfer. Retry the test.', '未测到有效传输，请重试。'],
  ['Download ended early. Check the connection and retry.', '下载提前结束，请检查连接后重试。'],
  ['Upload size mismatch. Retry the test.', '上传数据量不符，请重试。'],
  ['These settings are unavailable on this server. Review Advanced and retry.', '服务端不支持当前设置，请检查高级设置后重试。'],
  ['Request timed out. Check your connection and retry.', '请求超时，请检查连接后重试。'],
  ['Cannot reach the test server. Check the server and your connection.', '无法连接到测试服务端，请检查服务端和网络连接。'],
  ['Connection lost. Reconnecting to WiFi Test…', '连接已断开，正在重新连接 WiFi Test…'],
  ['Request failed.', '请求失败。'],
  ['Failed to fetch', '无法连接到服务端，请检查网络连接。'],
  ['Load failed', '加载失败，请检查网络连接。'],
  ['The operation timed out.', '操作超时，请重试。'],
  ['signal timed out', '请求超时，请重试。'],
  ['History changed. Refresh and try again.', '测试历史已更新，请刷新后重试。'],
])

export function messageText(text) {
  if (!isChinese() || !text) return text
  if (messages.has(text)) return messages.get(text)
  const http = /^Server returned HTTP (\d+)\. Check the server and retry\.$/.exec(text)
  if (http) return '服务端返回 HTTP ' + http[1] + '，请检查服务端后重试。'
  const missing = /^No server is listening on ([\d.:]+) on this (?:Mac|device)\./.exec(text)
  if (missing) return '本机 ' + missing[1] + ' 没有服务在监听。请输入另一台设备的服务端地址，或在“服务端”中点击“启动服务”。'
  const occupied = /^Another program is listening on ([\d.:]+)\. Check the iPerf3 address and port\.$/.exec(text)
  if (occupied) return '其他程序正在监听 ' + occupied[1] + '，请检查 iPerf3 地址和端口。'
  // Preserve diagnostics from newer engines or browsers that we don't know.
  return text
}
