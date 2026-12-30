package iperf

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"os"
	"os/exec"
	"runtime"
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
	if json.Unmarshal(raw, &out) != nil || out.End.Received == nil || out.End.Received.Rate == nil || *out.End.Received.Rate <= 0 {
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
	task := start(t, m, s)
	await(t, m, "listening", 3*time.Second)
	if err := m.Cancel(task.ID); err != nil {
		t.Fatal(err)
	}
	await(t, m, "cancelled", time.Second)
	bind(t, s.Port).Close()
	m.Close()
	if _, err := m.Start(s); !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
}

func TestLoopbackUDPAndLatency(t *testing.T) {
	path := loopback(t)
	server, client := New(path), New(path)
	defer server.Close()
	defer client.Close()
	addr := endpoint(t)
	start(t, server, addr)
	await(t, server, "listening", 3*time.Second)
	s := clientSpec(addr.Port)
	s.Protocol, s.Streams, s.Bitrate, s.Latency = "udp", 1, 10, true
	var finished []Snapshot
	client.SetOnFinish(func(s Snapshot) { finished = append(finished, s) })
	requireRTT := runtime.GOOS == "darwin" || runtime.GOOS == "windows"
	if runtime.GOOS == "linux" {
		// Check iputils availability independently of the production parser.
		ctx, cancel := context.WithTimeout(t.Context(), 2*time.Second)
		defer cancel()
		for _, path := range []string{"/usr/bin/ping", "/bin/ping"} {
			if exec.CommandContext(ctx, path, "-n", "-4", "-c", "1", "-W", "1", addr.Address).Run() == nil {
				requireRTT = true
				break
			}
		}
	}
	task := start(t, client, s)
	if requireRTT {
		await(t, client, "latency", time.Second)
	}
	if err := client.Cancel(task.ID); err != nil {
		t.Fatal(err)
	}
	if len(finished) != 1 || finished[0].Phase != "cancelled" {
		t.Fatal(finished)
	}
	start(t, client, s)
	got := await(t, client, "complete", 25*time.Second)
	if len(finished) != 2 || finished[1].ID != got.ID || len(got.Results) != 2 || got.LocalAddress != "127.0.0.1" || got.PathChanged {
		t.Fatal(got)
	}
	if requireRTT && (got.IdleMs == nil || got.IdleReplies < 3) {
		t.Fatal("missing idle RTT", got)
	}
	for i, dir := range []string{"download", "upload"} {
		r := got.Results[i]
		if r.Direction != dir || r.Mbps <= 0 || r.PayloadBytes != 1200 || r.Packets == nil || *r.Packets <= 0 || r.LostPackets == nil || r.LostPercent == nil || r.JitterMs == nil {
			t.Fatal(r)
		}
		if requireRTT && (r.LoadedMs == nil || r.LoadedReplies < 3) {
			t.Fatal("missing loaded RTT", r)
		}
		count := 0
		for _, sample := range got.Samples {
			if sample.Direction != dir {
				continue
			}
			if sample.Run != 1 || sample.End <= sample.Start || sample.Sender != (dir == "upload") {
				t.Fatal(sample)
			}
			count++
		}
		if count < 4 || count > 6 {
			t.Fatal(got.Samples)
		}
		t.Logf("%s %.3f Mbps, %d/%d lost, jitter %.4f ms, %d loaded replies, %d intervals", dir, r.Mbps, *r.LostPackets, *r.Packets, *r.JitterMs, r.LoadedReplies, count)
	}
	*got.Results[0].Packets = 0
	got.Samples[0].End = -1
	copy := client.Snapshot()
	if *copy.Results[0].Packets == 0 || copy.Samples[0].End <= 0 {
		t.Fatal("shared sample or result")
	}
	await(t, server, "listening", time.Second)
	s.Warmup = 0
	task = start(t, client, s)
	await(t, client, "running", 10*time.Second)
	if err := client.Cancel(task.ID); err != nil {
		t.Fatal(err)
	}
	if len(finished) != 3 || finished[2].Phase != "cancelled" {
		t.Fatal(finished)
	}
}
