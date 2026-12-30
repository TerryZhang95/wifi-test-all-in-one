//go:build desktop && linux && !android

package main

import (
	"bufio"
	"context"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"
)

func TestLinuxInvalidModes(t *testing.T) {
	dir := t.TempDir()
	for _, flags := range []string{"--share", "--native-control --quick", "--native-control --share", "--quick typo", "--parent-stdin", "--quick --version"} {
		if err := runLinux(dir, strings.Fields(flags)); err == nil {
			t.Fatalf("accepted %q", flags)
		}
	}
}

func TestLinuxBundledEngine(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "iperf3")
	if err := runLinux(dir, []string{"--native-control"}); err == nil {
		t.Fatal("accepted missing engine")
	}
	for _, v := range []string{"3.21", "3.22.2"} {
		if err := os.WriteFile(path, []byte("#!/bin/sh\necho iperf "+v+"\n"), 0700); err != nil {
			t.Fatal(err)
		}
		if got := bundledVersion(t.Context(), path); (got == "3.22.2") != (v == "3.22.2") {
			t.Fatalf("engine %s: got %q", v, got)
		}
	}
	link := filepath.Join(dir, "link")
	if err := os.Symlink(path, link); err != nil {
		t.Fatal(err)
	}
	if bundledVersion(t.Context(), link) != "" {
		t.Fatal("accepted symlink")
	}
}

func TestLinuxHost(t *testing.T) {
	if dir := os.Getenv("WIFI_TEST_HOST_FIXTURE"); dir != "" {
		if err := runLinux(dir, strings.Fields(os.Getenv("WIFI_TEST_HOST_FLAGS"))); err != nil {
			t.Fatal(err)
		}
		return
	}
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "iperf3"), []byte("#!/bin/sh\necho iperf 3.22.2\n"), 0700); err != nil {
		t.Fatal(err)
	}
	// The native dashboard must tolerate another instance on its usual port.
	occupied, err := net.Listen("tcp4", "127.0.0.1:17865")
	if err == nil {
		defer occupied.Close()
	}
	for _, tc := range []struct {
		flags, endpoint string
		status          int
		signal          os.Signal
	}{
		{"--native-control --parent-stdin", "/api/native/info", 200, nil},
		{"--native-control", "/api/native/info", 200, syscall.SIGTERM},
		{"--quick", "/api/native/info", 404, os.Interrupt},
	} {
		t.Run(tc.flags, func(t *testing.T) {
			if tc.flags == "--quick" {
				probe, err := net.Listen("tcp4", "127.0.0.1:8080")
				if err != nil {
					t.Skip("quick test port already in use")
				}
				probe.Close()
			}
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestLinuxHost$")
			cmd.Env = append(os.Environ(), "WIFI_TEST_HOST_FIXTURE="+dir, "WIFI_TEST_HOST_FLAGS="+tc.flags, "XDG_DATA_HOME="+dir)
			var stop func() error
			if tc.signal == nil {
				in, err := cmd.StdinPipe()
				if err != nil {
					t.Fatal(err)
				}
				stop = in.Close
			} else {
				stop = func() error { return cmd.Process.Signal(tc.signal) }
			}
			out, err := cmd.StdoutPipe()
			if err != nil {
				t.Fatal(err)
			}
			cmd.Stderr = os.Stderr
			if err := cmd.Start(); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if cmd.ProcessState == nil {
					cancel()
					cmd.Wait()
				}
			}()
			line, err := bufio.NewReader(out).ReadString('\n')
			page := strings.TrimSpace(line)
			if err != nil || !strings.HasPrefix(page, "http://127.0.0.1:") {
				t.Fatal(page, err)
			}
			origin := strings.TrimSuffix(page, "/native")
			if tc.flags == "--quick" {
				if page != localURL {
					t.Fatal(page)
				}
				origin = strings.TrimSuffix(page, "/")
			} else if origin == page || strings.HasSuffix(origin, ":17865") {
				t.Fatal(page)
			}
			client := http.Client{Timeout: 2 * time.Second}
			res, err := client.Get(origin + tc.endpoint)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			if res.StatusCode != tc.status {
				t.Fatal(res.Status)
			}
			if err := stop(); err != nil {
				t.Fatal(err)
			}
			if err := cmd.Wait(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
