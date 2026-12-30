package iperf

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"strconv"
	"testing"
	"time"
)

func loopback(t *testing.T) string {
	t.Helper()
	path := os.Getenv("IPERF3")
	if path == "" {
		t.Skip("set IPERF3 to the absolute path of the bundled binary")
	}
	return path
}

func bind(t *testing.T, port int) net.Listener {
	t.Helper()
	ln, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		t.Fatal(err)
	}
	return ln
}

func endpoint(t *testing.T) Spec {
	ln := bind(t, 0)
	defer ln.Close()
	return Spec{Role: "server", Address: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port}
}

func start(t *testing.T, m *Manager, s Spec) Snapshot {
	t.Helper()
	snapshot, err := m.Start(s)
	if err != nil {
		t.Fatal(err)
	}
	return snapshot
}

func await(t *testing.T, m *Manager, phase string, timeout time.Duration) Snapshot {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for {
		s := m.Snapshot()
		if s.Phase == phase {
			return s
		}
		if s.Phase == "error" || s.Phase == "complete" || time.Now().After(deadline) {
			t.Fatalf("expected %s, got %+v", phase, s)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

func clientSpec(port int) Spec {
	return Spec{Role: "client", Address: "127.0.0.1", Direction: "both", Port: port, Streams: 3, Duration: 5, Warmup: 1, Runs: 1}
}

func TestLoopback(t *testing.T) {
	path := loopback(t)
	server, client := New(path), New(path)
	defer server.Close()
	defer client.Close()
	endpoint := endpoint(t)
	start(t, server, endpoint)
	await(t, server, "listening", 3*time.Second)
	conn, err := net.DialTimeout("tcp4", net.JoinHostPort(endpoint.Address, strconv.Itoa(endpoint.Port)), time.Second)
	if err != nil {
		t.Fatal(err)
	}
	conn.Close()
	s := clientSpec(endpoint.Port)
	for _, phase := range []string{"warmup", "running"} {
		task := start(t, client, s)
		await(t, client, phase, 4*time.Second)
		if got := await(t, server, "connected", time.Second); got.Peer != "127.0.0.1" {
			t.Fatal(got)
		}
		if err := client.Cancel(task.ID); err != nil {
			t.Fatal(err)
		}
		if got := client.Snapshot(); got.Phase != "cancelled" || len(got.Results) != 0 {
			t.Fatal(got)
		}
		// Restart immediately without waiting for a server status poll.
	}
	start(t, client, s)
	got := await(t, client, "complete", 20*time.Second)
	if len(got.Results) != 2 {
		t.Fatal(got)
	}
	for i, dir := range []string{"download", "upload"} {
		r := got.Results[i]
		if r.Direction != dir || r.Run != 1 || r.Bytes <= 0 || r.Mbps <= 0 || r.Seconds < 4.5 || r.Seconds > 5.5 {
			t.Fatal(r)
		}
	}
	await(t, server, "listening", 2*time.Second)
	// A standard CLI can also reuse this listener.
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	raw, err := exec.CommandContext(ctx, path, "-c", endpoint.Address, "-p", strconv.Itoa(endpoint.Port), "-t", "1", "-J").Output()
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		End report `json:"end"`
	}
	if json.Unmarshal(raw, &out) != nil || out.End.Received == nil || out.End.Received.Rate <= 0 {
		t.Fatal("missing CLI receiver result")
	}
	server.Close()
	bind(t, endpoint.Port).Close()
}

func TestLoopbackFailures(t *testing.T) {
	path := loopback(t)
	m := New(path)
	defer m.Close()
	s := endpoint(t)
	ln := bind(t, s.Port)
	start(t, m, s)
	got := await(t, m, "error", time.Second)
	ln.Close()
	if got.Error != portBusy {
		t.Fatal(got)
	}
	start(t, m, clientSpec(s.Port))
	got = await(t, m, "error", 5*time.Second)
	if got.Error != "Connection refused. Start the iPerf3 server and check the port." {
		t.Fatal(got)
	}
	m.idle = 500 * time.Millisecond
	start(t, m, s)
	await(t, m, "listening", time.Second)
	await(t, m, "complete", time.Second)
	bind(t, s.Port).Close()
	m.Close()
	if _, err := m.Start(s); !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
}
