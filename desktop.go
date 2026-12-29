//go:build desktop

package main

import (
	"fmt"
	"net"
	"net/http"
	"runtime"
	"strings"
)

// Native UI events are serialized on the OS main thread. The embedded HTTP
// server runs in this process so closing the window also closes the listener.
func init() {
	runtime.LockOSThread()
}

func main() {
	defer stopServing()
	runWindow()
}

var running *http.Server

const localURL = "http://127.0.0.1:8080/"

func stopServing() {
	if running != nil {
		running.Close()
		running = nil
	}
}

func startServing(address string) (string, bool) {
	if running != nil {
		return addresses(), true
	}
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		return fmt.Sprintf("Could not listen on %s. Close any other server on this port and try again.\n\n%v", address, err), false
	}
	running = newHTTPServer()
	go running.Serve(listener)
	return addresses(), true
}

func addresses() string {
	urls := []string{}
	addrs, _ := net.InterfaceAddrs()
	for _, addr := range addrs {
		ip, ok := addr.(*net.IPNet)
		if ok && ip.IP.To4() != nil && ip.IP.IsGlobalUnicast() {
			urls = append(urls, "http://"+ip.IP.String()+":8080/")
		}
	}
	if len(urls) == 0 {
		return "No LAN address available. Connect to the network and restart the server."
	}
	return strings.Join(urls, "\n")
}
