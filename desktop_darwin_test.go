//go:build desktop

package main

import (
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestMacDashboard(t *testing.T) {
	defer stopMac()
	// Simulate another app already using the default dashboard port.
	first, err := net.Listen("tcp4", "127.0.0.1:17865")
	if err == nil {
		defer first.Close()
	}
	if msg, ok := startMac(true); !ok {
		t.Fatal(msg)
	}
	if !strings.HasPrefix(pageURL, "http://127.0.0.1:") || !strings.HasSuffix(pageURL, "/native") ||
		(err == nil && strings.Contains(pageURL, ":17865/")) {
		t.Fatal(pageURL)
	}
	if _, ok := startMac(false); ok {
		t.Fatal("enabled LAN sharing during native mode")
	}
	client := &http.Client{Timeout: 2 * time.Second}
	res, err := client.Get(pageURL)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Fatal(res.Status)
	}
	old := pageURL
	stopMac()
	if res, err := client.Get(old); err == nil {
		res.Body.Close()
		t.Fatal("listener survived stop")
	}
	if engine != nil || pageURL != "" || running != nil {
		t.Fatal("dashboard survived stop")
	}
	// An ephemeral guest listener allows this test to coexist with other instances.
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	running = newHTTPServer()
	go running.Serve(listener)
	res, err = client.Get("http://" + listener.Addr().String() + "/api/native/info")
	if err != nil {
		t.Fatal(err)
	}
	data, _ := io.ReadAll(res.Body)
	res.Body.Close()
	if res.StatusCode != 404 || strings.Contains(string(data), "token") {
		t.Fatalf("guest route: %s %s", res.Status, data)
	}
	if _, ok := startMac(true); ok {
		t.Fatal("enabled native mode while sharing")
	}
}
