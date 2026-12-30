package iperf

import (
	"context"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestParseListeners(t *testing.T) {
	for _, tc := range []struct {
		raw  string
		want listenerState
	}{
		{"", noListener},
		{"p41\nciperf3\nf3\nn127.0.0.1:5201\n", iperfListener},
		{"p41\nciperf3\nn*:5201\n", iperfListener},
		{"p41\nciperf3\nn127.0.0.2:5201\nn127.0.0.1:52010\n", noListener},
		{"p41\nciperf3\np42\nn127.0.0.1:5201\n", otherListener},
		{"p42\ncother\nn*:5201\n", otherListener},
	} {
		if got := parseListeners(tc.raw, "127.0.0.1", "5201"); got != tc.want {
			t.Errorf("%q: got %v, want %v", tc.raw, got, tc.want)
		}
	}
}

func TestLocalListenerChecksDoNotConsumeOneOffServer(t *testing.T) {
	if runtime.GOOS != "darwin" && runtime.GOOS != "windows" && runtime.GOOS != "linux" {
		t.Skip("host lacks socket inspection")
	}
	path := loopback(t)
	ep := endpoint(t)
	m := New(path)
	defer m.Close()
	client := clientSpec(ep.Port)
	client.LocalTarget, client.Latency = true, true
	start(t, m, client)
	if got := await(t, m, "error", 2*time.Second); !strings.Contains(got.Error, "No server is listening") {
		t.Fatal(got)
	}
	ln := bind(t, ep.Port)
	start(t, m, client)
	got := await(t, m, "error", 2*time.Second)
	ln.Close()
	if !strings.Contains(got.Error, "Another program") {
		t.Fatal(got)
	}

	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()
	port := strconv.Itoa(ep.Port)
	cmd := exec.CommandContext(ctx, path, "-s", "-1", "-4", "-B", ep.Address, "-p", port)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { cancel(); cmd.Wait() }()
	for inspectListener(ctx, ep, cmd.Process.Pid) != iperfListener {
		if ctx.Err() != nil {
			t.Fatal("one-off server never listened")
		}
		time.Sleep(20 * time.Millisecond)
	}
	servers, err := LocalServers(ctx)
	if err != nil || !slices.Contains(servers, LocalServer{ep.Address, ep.Port}) {
		t.Fatalf("missing one-off server: %v %v", servers, err)
	}
	start(t, m, ep)
	if got := await(t, m, "error", 2*time.Second); !got.ExternalServer || got.Error != externalServer {
		t.Fatal(got)
	}
	if out, err := exec.CommandContext(ctx, path, "-c", ep.Address, "-p", port, "-t", "1", "-b", "1M").CombinedOutput(); err != nil {
		t.Fatalf("one-off server unavailable: %v %s", err, out)
	}
}

func TestLocalServers(t *testing.T) {
	data := "p1\nciperf3\nn*:5201\nn127.0.0.1:5201\nn192.168.1.4:31234\nn[::1]:5201\nn127.0.0.1:80\nninvalid\np2\nciperf3-helper\nn*:5234\np3\nn*:5245\n"
	want := []LocalServer{{"127.0.0.1", 5201}, {"192.168.1.4", 31234}}
	if got := localServers(data); !slices.Equal(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if got := localServers(""); got == nil || len(got) != 0 {
		t.Fatalf("expected an empty list")
	}
}
