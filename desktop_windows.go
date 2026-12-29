//go:build desktop

package main

import (
	"strings"
	"syscall"
	"unsafe"
)

// Keep the installed Windows app self-contained. The window and controls use
// the system Win32 classes, with no browser runtime or child server process.
var (
	user                                                    = syscall.NewLazyDLL("user32.dll")
	kernel                                                  = syscall.NewLazyDLL("kernel32.dll")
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
	syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW").Call(window, 0, uintptr(unsafe.Pointer(wide(localURL))), 0, 0, 1)
}

func changeState() {
	active := uintptr(0)
	message := "Click Start Server to share the test page on your network."
	if running != nil {
		stopServing()
	} else {
		message, _ = startServing(":8080")
	}
	setText(urls, strings.ReplaceAll(message, "\n", "\r\n"))
	if running == nil {
		setText(statusLabel, "Server stopped")
		setText(toggle, "Start Server")
	} else {
		active = 1
		setText(statusLabel, "Server running")
		setText(toggle, "Stop Server")
	}
	user.NewProc("EnableWindow").Call(openButton, active)
	if active == 1 {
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
	class := struct {
		style                            uint32
		proc                             uintptr
		classExtra, windowExtra          int32
		module, icon, cursor, background uintptr
		menu, name                       *uint16
	}{proc: syscall.NewCallback(windowProc), module: instance, cursor: cursor, background: 16, name: className}
	user.NewProc("RegisterClassW").Call(uintptr(unsafe.Pointer(&class)))
	const defaultPosition = 0x80000000
	window, _, _ = user.NewProc("CreateWindowExW").Call(0, uintptr(unsafe.Pointer(className)), uintptr(unsafe.Pointer(wide("WiFi Test"))),
		0x00ca0000, defaultPosition, defaultPosition, 480, 330, 0, 0, instance, 0)
	if window == 0 {
		return
	}
	statusLabel = control("STATIC", "", 0, 20, 18, 410, 22, 0)
	control("STATIC", "Use only on a trusted network. Open a LAN address below on your phone. Closing this window stops the server.", 0, 20, 46, 420, 40, 0)
	// Read-only multiline edit with vertical scrolling and tab navigation.
	urls = control("EDIT", "", 0x00a10844, 20, 88, 420, 125, 100)
	toggle = control("BUTTON", "Start Server", 0x10000, 179, 232, 125, 34, 101)
	openButton = control("BUTTON", "Open Browser", 0x10000, 315, 232, 125, 34, 102)
	user.NewProc("ShowWindow").Call(window, 1)
	changeState()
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
