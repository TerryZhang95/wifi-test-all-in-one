//go:build linux && !android

package iperf

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestLinuxPing(t *testing.T) {
	const replies = `64 bytes from 127.0.0.1: icmp_seq=0 ttl=64 time=200 ms
64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.025 ms
64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=1 ms (DUP!)
64 bytes from 127.0.0.2: icmp_seq=2 ttl=64 time=3 ms
64 bytes from 127.0.0.1: icmp_seq=3 ttl=64 time=NaN ms
64 bytes from 127.0.0.1: icmp_seq=4 ttl=64 time=5 ms
64 bytes from 127.0.0.1: icmp_seq=5 ttl=64 time=0.2 ms
64 bytes from 127.0.0.1: icmp_seq=6 ttl=64 time=2 ms`
	r := parsePingReplies(replies, "127.0.0.1", 5, 1)
	if r.ms == nil || *r.ms != 0.2 || r.replies != 3 {
		t.Fatal(r)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if r := linuxPing(ctx, "127.0.0.1", "127.0.0.1", 5); r.ms != nil || r.replies != 0 {
		t.Fatal(r)
	}
}

func TestLinuxProcListeners(t *testing.T) {
	root := t.TempDir()
	for _, dir := range []string{"net", "123/fd", "456/fd"} {
		if err := os.MkdirAll(filepath.Join(root, dir), 0700); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err := procListeners(t.Context(), root, 0, nil); err == nil {
		t.Fatal("missing socket table")
	}
	const raw = `  sl  local_address rem_address st tx_queue rx_queue tr tm->when retrnsmt uid timeout inode
0: 0100007F:1451 00000000:0000 0A 0:0 0:0 0 1000 0 42
1: 00000000:1452 00000000:0000 0A 0:0 0:0 0 1000 0 43
2: 0100007F:1453 00000000:0000 01 0:0 0:0 0 1000 0 44
3: 0100007F:1454 00000000:0000 0A 0:0 0:0 0 1000 0 45
`
	if err := os.WriteFile(filepath.Join(root, "net/tcp"), []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	for file, link := range map[string]string{
		"123/exe": "/app/iperf3", "123/fd/3": "socket:[42]", "123/fd/4": "socket:[44]",
		"456/exe": "/app/iperf3-helper", "456/fd/3": "socket:[43]",
	} {
		if err := os.Symlink(link, filepath.Join(root, file)); err != nil {
			t.Fatal(err)
		}
	}
	known, others, err := procListeners(t.Context(), root, 0, nil)
	if err != nil || !slices.Equal(known, []LocalServer{{"127.0.0.1", 5201}}) || len(others) != 0 {
		t.Fatal(known, others, err)
	}
	ep := Spec{Address: "127.0.0.1", Port: 5202}
	known, others, err = procListeners(t.Context(), root, 0, &ep)
	if err != nil || len(known) != 0 || !slices.Equal(others, []LocalServer{{"0.0.0.0", 5202}}) {
		t.Fatal(known, others, err)
	}
	ep.Port = 5204
	if _, _, err := procListeners(t.Context(), root, 0, &ep); err == nil {
		t.Fatal("hidden process classified")
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	if _, _, err := procListeners(ctx, root, 0, nil); err != context.Canceled {
		t.Fatal(err)
	}
	v6 := "sl local_address\n0: 00000000000000000000000000000000:1454 remote 0A 0:0 0:0 0 1000 0 45"
	if err := readTCPListeners(t.Context(), strings.NewReader(v6), &ep, map[string]LocalServer{}); err == nil {
		t.Fatal("ambiguous IPv6 wildcard")
	}
}

func TestLinuxListenerProcess(t *testing.T) {
	ln := bind(t, 0)
	defer ln.Close()
	ep := Spec{Address: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port}
	if state := inspectListener(t.Context(), ep, os.Getpid()); state != otherListener {
		t.Fatal(state)
	}
	if state := inspectListener(t.Context(), ep, os.Getpid()+1); state != noListener {
		t.Fatal(state)
	}
}

func TestLinuxQEMUListenerIdentity(t *testing.T) {
	dir := t.TempDir()
	for _, comm := range []string{"iperf3\n", "iperf3-helper\n"} {
		if err := os.WriteFile(filepath.Join(dir, "comm"), []byte(comm), 0600); err != nil {
			t.Fatal(err)
		}
		for _, exe := range []string{"/usr/bin/qemu-x86_64", "/usr/bin/qemu-aarch64"} {
			if linuxIperfProcess(dir, exe) != (comm == "iperf3\n") {
				t.Fatal(comm, exe)
			}
		}
		if linuxIperfProcess(dir, "/tmp/other") {
			t.Fatal("unrelated process trusted by comm")
		}
	}
}
