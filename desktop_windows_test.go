//go:build desktop

package main

import (
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestWindowsLauncherIdle(t *testing.T) {
	if running != nil || stopNative != nil || pageURL != "" || quick {
		t.Fatal("launcher must start idle in native mode")
	}
	if _, ok := startWindows(filepath.Join(t.TempDir(), "missing.exe")); ok || running != nil || pageURL != "" {
		t.Fatal("started with missing engine")
	}
	defer func() { chinese = false }()
	for _, tc := range []struct {
		zh   bool
		want string
	}{{true, "#lang=zh-Hans"}, {false, "#lang=en"}} {
		chinese = tc.zh
		if languageHash() != tc.want {
			t.Fatal(languageHash())
		}
	}
}

func TestWindowsDashboard(t *testing.T) {
	path := os.Getenv("IPERF3")
	if path == "" {
		t.Skip("set IPERF3 to the absolute path of the bundled executable")
	}
	t.Setenv("APPDATA", t.TempDir())
	defer stopWindows()
	if msg, ok := startWindows(path); !ok {
		t.Fatal(msg)
	}
	if !strings.HasPrefix(pageURL, "http://127.0.0.1:") || !strings.HasSuffix(pageURL, "/native") {
		t.Fatal(pageURL)
	}
	if _, ok := startWindows(path); ok {
		t.Fatal("duplicate start")
	}
	client := http.Client{Timeout: 3 * time.Second}
	response, err := client.Get(pageURL)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != 200 {
		t.Fatal(response.Status)
	}
	address := running.Addr
	response, err = client.Get("http://" + address + "/api/native/info")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	var session struct{ Platform string }
	if response.StatusCode != 200 || json.NewDecoder(response.Body).Decode(&session) != nil || session.Platform != "windows" {
		t.Fatal(response.Status, session)
	}
	stopWindows()
	stopWindows()
	if running != nil || stopNative != nil || pageURL != "" {
		t.Fatal("dashboard not stopped")
	}
	ln, err := net.Listen("tcp4", address)
	if err != nil {
		t.Fatal(err)
	}
	ln.Close()
}
