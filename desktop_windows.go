//go:build desktop

package main

import (
	"context"
	"fmt"
	"io/fs"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	dashboard "github.com/TerryZhang95/wifi-test-all-in-one/internal/control"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

// Win32 owns the window. The selected dashboard opens in the default browser.
var (
	user                                                    = syscall.NewLazyDLL("user32.dll")
	kernel                                                  = syscall.NewLazyDLL("kernel32.dll")
	modeButton, languageButton, hint                        uintptr
	quick, chinese                                          bool
	pageURL                                                 string
	stopNative                                              func()
	instance, window, statusLabel, urls, toggle, openButton uintptr
)

func wide(s string) *uint16 {
	p, _ := syscall.UTF16PtrFromString(s)
	return p
}

func control(kind, text string, style, x, y, width, height, id uintptr) uintptr {
	const childVisible = 0x50000000
	hwnd, _, _ := user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(wide(kind))), uintptr(unsafe.Pointer(wide(text))),
		childVisible|style, x, y, width, height, window, id, instance, 0)
	font, _, _ := syscall.NewLazyDLL("gdi32.dll").NewProc("GetStockObject").Call(17) // DEFAULT_GUI_FONT
	user.NewProc("SendMessageW").Call(hwnd, 0x30, font, 1)                           // WM_SETFONT
	return hwnd
}

func setText(handle uintptr, text string) {
	user.NewProc("SetWindowTextW").Call(handle, uintptr(unsafe.Pointer(wide(text))))
}

func openBrowser() {
	if running == nil {
		return
	}
	syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW").Call(window, 0, uintptr(unsafe.Pointer(wide(pageURL+languageHash()))), 0, 0, 1)
}

func label(en, zh string) string {
	if chinese {
		return zh
	}
	return en
}

func languageHash() string {
	return label("#lang=en", "#lang=zh-Hans")
}

func bundledVersion(path string) string {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, path, "--version")
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	out, err := cmd.Output()
	parts := strings.Fields(string(out))
	if err != nil || len(parts) < 2 || parts[0] != "iperf" || parts[1] != "3.22.2" {
		return ""
	}
	return parts[1]
}

func startWindows(path string) (string, bool) {
	if running != nil {
		return label("Stop the current mode first.", "请先停止当前模式。"), false
	}
	if quick {
		msg, ok := startServing(":8080")
		if !ok {
			return label("Port 8080 is unavailable.", "端口 8080 不可用。"), false
		}
		pageURL = localURL
		if !strings.HasPrefix(msg, "http://") {
			msg = label("No LAN address available.", "没有可用的局域网地址。")
		}
		return msg, true
	}
	v := bundledVersion(path)
	if v == "" {
		return label("iPerf3 is unavailable. Reinstall WiFi Test or use Browser quick test.", "无法运行 iPerf3，请重新安装或使用浏览器快测。"), false
	}
	root, err := fs.Sub(assets, "web/dist")
	if err != nil {
		return label("Reinstall WiFi Test.", "请重新安装 WiFi Test。"), false
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:17865")
	if err != nil {
		ln, err = net.Listen("tcp4", "127.0.0.1:0")
	}
	if err != nil {
		return label("Cannot start the local dashboard.", "无法启动本机面板。"), false
	}
	running, stopNative = dashboard.New(ln.Addr().String(), root, iperf.New(path), v)
	go running.Serve(ln)
	pageURL = "http://" + ln.Addr().String() + "/native"
	return "iPerf3 " + v + "\n" + pageURL, true
}

func stopWindows() {
	stopServing()
	if stopNative != nil {
		stopNative()
		stopNative = nil
	}
	pageURL = ""
}

func render(message string) {
	active := uintptr(0)
	mode := label("Native iPerf3", "原生 iPerf3")
	guidance := label("Open the local dashboard, then choose Client or Server.", "打开本机面板后，选择客户端或服务端。")
	action := label("Switch to quick test", "切换到浏览器快测")
	if quick {
		mode = label("Browser quick test", "浏览器快测")
		guidance = label("Share the page on port 8080 only on a trusted network.", "仅在可信局域网内共享 8080 端口的快测页面。")
		action = label("Switch to iPerf3", "切换到原生 iPerf3")
	}
	state := label("Stopped", "已停止")
	setText(toggle, label("Start", "启动"))
	if running != nil {
		active = 1
		state = label("Running", "运行中")
		setText(toggle, label("Stop", "停止"))
	}
	setText(statusLabel, mode+" · "+state)
	setText(modeButton, action)
	setText(languageButton, label("简体中文", "English"))
	setText(hint, guidance)
	setText(openButton, label("Open browser", "打开浏览器"))
	setText(urls, strings.ReplaceAll(message, "\n", "\r\n"))
	user.NewProc("EnableWindow").Call(openButton, active)
	user.NewProc("EnableWindow").Call(modeButton, 1-active)
	user.NewProc("EnableWindow").Call(languageButton, 1-active)
}

func changeState() {
	if running != nil {
		stopWindows()
		render("")
		return
	}
	exe, err := os.Executable()
	if err != nil {
		render(label("Cannot locate WiFi Test.", "找不到 WiFi Test。"))
		return
	}
	message, ok := startWindows(filepath.Join(filepath.Dir(exe), "iperf3.exe"))
	render(message)
	if ok {
		openBrowser()
	}
}

func windowProc(hwnd, msg, w, l uintptr) uintptr {
	switch msg {
	case 0x111: // WM_COMMAND
		if w>>16 == 0 {
			switch w & 0xffff {
			case 101:
				changeState()
			case 102:
				openBrowser()
			case 103:
				if running == nil {
					quick = !quick
					render("")
				}
			case 104:
				if running == nil {
					chinese = !chinese
					render("")
				}
			}
		}
		return 0
	case 2: // WM_DESTROY
		user.NewProc("PostQuitMessage").Call(0)
		return 0
	}
	r, _, _ := user.NewProc("DefWindowProcW").Call(hwnd, msg, w, l)
	return r
}

func runWindow() {
	if len(os.Args) == 2 && (os.Args[1] == "--version" || os.Args[1] == "--revision") {
		root, err := fs.Sub(assets, "web/dist")
		if err != nil {
			return
		}
		build := version.Read(root)
		if os.Args[1] == "--version" {
			fmt.Println(build.Version)
		} else {
			fmt.Println(build.Revision)
		}
		return
	}
	defer stopWindows()
	lang, _, _ := kernel.NewProc("GetUserDefaultUILanguage").Call()
	chinese = lang&0x3ff == 4
	mutex, _, err := kernel.NewProc("CreateMutexW").Call(0, 0, uintptr(unsafe.Pointer(wide("Local\\WiFiTestDesktop"))))
	if mutex != 0 {
		defer syscall.CloseHandle(syscall.Handle(mutex))
	}
	className := wide("WiFiTestWindow")
	if err == syscall.ERROR_ALREADY_EXISTS {
		existing, _, _ := user.NewProc("FindWindowW").Call(uintptr(unsafe.Pointer(className)), 0)
		user.NewProc("ShowWindow").Call(existing, 9)
		user.NewProc("SetForegroundWindow").Call(existing)
		return
	}
	instance, _, _ = kernel.NewProc("GetModuleHandleW").Call(0)
	cursor, _, _ := user.NewProc("LoadCursorW").Call(0, 32512)
	var icon uintptr
	if exe, err := os.Executable(); err == nil {
		icon, _, _ = user.NewProc("LoadImageW").Call(0, uintptr(unsafe.Pointer(wide(filepath.Join(filepath.Dir(exe), "WiFi Test.ico")))), 1, 32, 32, 0x10)
	}
	class := struct {
		style                            uint32
		proc                             uintptr
		classExtra, windowExtra          int32
		module, icon, cursor, background uintptr
		menu, name                       *uint16
	}{proc: syscall.NewCallback(windowProc), module: instance, icon: icon, cursor: cursor, background: 16, name: className}
	user.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class)))
	const defaultPosition = 0x80000000
	window, _, _ = user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(wide("WiFi Test"))),
		0x00ca0000, defaultPosition, defaultPosition, 480, 330, 0, 0, instance, 0)
	if window == 0 {
		return
	}
	statusLabel = control("STATIC", "", 0, 20, 18, 310, 23, 0)
	languageButton = control("BUTTON", "", 0x10000, 339, 12, 101, 30, 104)
	hint = control("STATIC", "", 0, 20, 52, 420, 38, 0)
	urls = control("EDIT", "", 0x00a10844, 20, 92, 420, 120, 100)
	modeButton = control("BUTTON", "", 0x10000, 20, 230, 166, 34, 103)
	toggle = control("BUTTON", "", 0x10000, 197, 230, 100, 34, 101)
	openButton = control("BUTTON", "", 0x10000, 308, 230, 132, 34, 102)
	render("")
	user.NewProc("ShowWindow").Call(window, 1)
	var event struct {
		hwnd    uintptr
		msg     uint32
		w, l    uintptr
		time    uint32
		x, y    int32
		private uint32
	}
	ptr := unsafe.Pointer(&event)
	for {
		result, _, _ := user.NewProc("GetMessageW").Call(uintptr(ptr), 0, 0, 0)
		if int32(result) <= 0 {
			return
		}
		handled, _, _ := user.NewProc("IsDialogMessageW").Call(window, uintptr(ptr))
		if handled == 0 {
			user.NewProc("TranslateMessage").Call(uintptr(ptr))
			user.NewProc("DispatchMessageW").Call(uintptr(ptr))
		}
	}
}
