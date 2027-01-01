//go:build libiperf && cgo

package main

// #include <stdlib.h>
import "C"

import (
	"io/fs"
	"net"
	"sync"
	"unsafe"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/control"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/web"
)

// One WebView owns a session. Replace its credentials when the network changes.
var (
	engineVersion             string
	platform                  string
	mu                        sync.Mutex
	current                   *control.Mobile
	directory, prefixes, page string
)

//export WiFiStart
func WiFiStart(privateDirectory, ipv4CIDRs *C.char) *C.char {
	return C.CString(start(C.GoString(privateDirectory), C.GoString(ipv4CIDRs)))
}

func start(dir, networks string) string {
	mu.Lock()
	defer mu.Unlock()
	if current != nil && directory == dir && prefixes == networks {
		return page
	}
	if current != nil && directory == dir && prefixes != networks {
		current.NetworkChanged()
	}
	stop()
	root, err := fs.Sub(web.Assets, "dist")
	if err != nil || engineVersion == "" {
		return ""
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		return ""
	}
	host := listener.Addr().String()
	app, err := control.NewMobile(host, root, iperf.NewEmbedded(), engineVersion, dir, networks, platform)
	if err != nil {
		listener.Close()
		return ""
	}
	current, directory, prefixes = app, dir, networks
	page = "http://" + host + "/native#session=" + app.Session
	go app.Server.Serve(listener)
	return page
}

//export WiFiFree
func WiFiFree(s *C.char) { C.free(unsafe.Pointer(s)) }

//export WiFiCancel
func WiFiCancel() {
	mu.Lock()
	defer mu.Unlock()
	if current != nil {
		current.Cancel()
	}
}

func stop() {
	if current != nil {
		current.Close()
		current = nil
	}
	page, directory, prefixes = "", "", ""
}

//export WiFiStop
func WiFiStop() {
	mu.Lock()
	defer mu.Unlock()
	stop()
}

func main() {}
