//go:build desktop

package main

import (
	"net"
	"net/http"
	"testing"
	"time"
)

func TestDesktopLifecycle(t *testing.T) {
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	defer stopServing()
	if _, ok := startServing(addr); ok || running != nil {
		t.Fatal("occupied port accepted")
	}
	ln.Close()
	for i := 0; i < 2; i++ {
		if msg, ok := startServing(addr); !ok {
			t.Fatal(msg)
		}
		first := running
		if _, ok := startServing(addr); !ok || running != first {
			t.Fatal("duplicate server")
		}
		client := http.Client{Timeout: 3 * time.Second}
		r, err := client.Get("http://" + addr + "/api/ping")
		if err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		if r.StatusCode != 204 {
			t.Fatal(r.Status)
		}
		stopServing()
	}
	ln, err = net.Listen("tcp4", addr)
	if err != nil {
		t.Fatal(err)
	}
	ln.Close()
}
