//go:build desktop

package main

/*
#cgo LDFLAGS: -framework Cocoa
#include <stdlib.h>
void wifiWindow(void);
void quitWindow(void);
*/
import "C"

import (
	"context"
	"fmt"
	"io/fs"
	"net"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/control"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

// All transitions are serialized by AppKit (or the single console goroutine).
var engine *iperf.Manager
var pageURL string
var stopNative func()

func runWindow() {
	if len(os.Args) == 2 && (os.Args[1] == "--version" || os.Args[1] == "--revision") {
		root, err := fs.Sub(assets, "web/dist")
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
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
	defer stopMac()
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if len(os.Args) == 2 && os.Args[1] == "--native-control" {
		message, ok := startMac(true)
		if !ok {
			fmt.Fprintln(os.Stderr, message)
			return
		}
		fmt.Println(pageURL)
		<-ctx.Done()
		return
	}
	// AppKit owns the lifecycle, including shutdown on a terminal signal.
	go func() {
		<-ctx.Done()
		C.quitWindow()
	}()
	C.wifiWindow()
}

func bundledVersion(path string) string {
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode()&0111 == 0 {
		return ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, path, "--version").Output()
	fields := strings.Fields(string(out))
	if err != nil || len(fields) < 2 || fields[0] != "iperf" || !strings.HasPrefix(fields[1], "3.") {
		return ""
	}
	return fields[1]
}

func startMac(native bool) (string, bool) {
	if running != nil {
		return "Stop the current mode before switching.", false
	}
	if !native {
		msg, ok := startServing(":8080")
		if ok {
			pageURL = localURL
		}
		return msg, ok
	}
	exe, err := os.Executable()
	if err != nil {
		return "Unable to locate WiFi Test. Reinstall the app.", false
	}
	path := filepath.Join(filepath.Dir(exe), "iperf3")
	version := bundledVersion(path)
	root, err := fs.Sub(assets, "web/dist")
	if err != nil {
		return "The dashboard is missing. Reinstall WiFi Test.", false
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:17865")
	if err != nil {
		ln, err = net.Listen("tcp4", "127.0.0.1:0")
	}
	if err != nil {
		return "Could not start the local dashboard. Try again.", false
	}
	engine = iperf.New(path)
	running, stopNative = control.New(ln.Addr().String(), root, engine, version)
	go running.Serve(ln)
	pageURL = "http://" + ln.Addr().String() + "/native"
	if version == "" {
		return "Missing iPerf3. Reinstall the app or switch to Browser quick test.", true
	}
	return "iPerf3 " + version + "  ·  Local dashboard\n" + pageURL, true
}

//export stopMac
func stopMac() {
	// Stop accepting new work, then reap both managed roles and discovery.
	stopServing()
	if stopNative != nil {
		stopNative()
		stopNative = nil
		engine = nil
	}
	pageURL = ""
}

//export openMacMode
func openMacMode(native C.int, active *C.int) *C.char {
	msg, ok := startMac(native != 0)
	*active = 0
	if ok {
		*active = 1
	}
	return C.CString(msg)
}

//export dashboardURL
func dashboardURL() *C.char { return C.CString(pageURL) }
