package iperf

import (
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestSpecAndArgs(t *testing.T) {
	s := clientSpec(5201)
	for _, edit := range []func(*Spec){
		func(s *Spec) { s.Address = "localhost" },
		func(s *Spec) { s.Address = "--help" },
		func(s *Spec) { s.Address = "::1" },
		func(s *Spec) { s.Address = "0.0.0.0" },
		func(s *Spec) { s.Port = 1023 },
		func(s *Spec) { s.Port = 65536 },
		func(s *Spec) { s.Role = "server" },
		func(s *Spec) { s.Role = "unknown" },
		func(s *Spec) { s.Direction = "bidir" },
		func(s *Spec) { s.Warmup = -1 },
		func(s *Spec) { s.Duration = 31 },
		func(s *Spec) { s.Runs = 2 },
		func(s *Spec) { s.Streams = 2 },
	} {
		bad := s
		edit(&bad)
		if bad.valid() {
			t.Errorf("unexpected valid spec %+v", bad)
		}
	}
	if _, err := New("iperf3").Start(s); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	for _, dir := range []string{"download", "upload"} {
		want := []string{"-c", "127.0.0.1", "-p", "5201", "-P", "3", "-O", "1", "-t", "5", "-i", "1", "--connect-timeout", "3000"}
		if dir == "download" {
			want = append(want, "-R")
		}
		if got := clientArgs(s, dir); !slices.Equal(got, want) {
			t.Fatal(got)
		}
	}
}

const (
	first    = `{"event":"start","data":{}}`
	interval = `{"event":"interval","data":{"sum":{"bits_per_second":50000000,"omitted":false}}}`
	final    = `{"event":"end","data":{"sum_sent":{"bits_per_second":999999999},"sum_received":{"bytes":100000000,"seconds":5.01,"bits_per_second":159680638.722555}}}`
)

// Use a separate executable to test the real stream reader and exit handling.
func fake(t *testing.T, lines ...string) *Manager {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("POSIX process fixture")
	}
	path := filepath.Join(t.TempDir(), "fake iperf3")
	body := "#!/bin/sh\n" + strings.Join(lines, "\n") + "\n"
	if err := os.WriteFile(path, []byte(body), 0700); err != nil {
		t.Fatal(err)
	}
	m := New(path)
	t.Cleanup(m.Close)
	return m
}

func emit(events ...string) string {
	return "printf '%s\\n' '" + strings.Join(events, "' '") + "'"
}

func TestInvalidResults(t *testing.T) {
	for _, check := range []struct{ script, want string }{
		{emit(first), invalidOutput},
		{emit(first, "{"), invalidOutput},
		{emit(final), invalidOutput},
		{emit(first, final, final), invalidOutput},
		{emit(first, `{"event":"end","data":{}}`), invalidOutput},
		{emit(first, strings.Replace(final, "5.01", "0.3", 1)), invalidOutput},
		{emit(first, final) + "\nexit 1", exited},
		{emit(first, final, `{"event":"error","data":"sensitive details"}`), exited},
	} {
		m := fake(t, check.script)
		start(t, m, clientSpec(5201))
		got := await(t, m, "error", 6*time.Second)
		if got.Error != check.want || len(got.Results) != 0 {
			t.Fatal(got)
		}
	}
}

func TestThreeRuns(t *testing.T) {
	m := fake(t, emit(first, interval, final))
	m.pause = time.Millisecond
	spec := clientSpec(5201)
	spec.Runs = 3
	start(t, m, spec)
	got := await(t, m, "complete", 8*time.Second)
	if len(got.Results) != 6 {
		t.Fatal(got)
	}
	for i, r := range got.Results {
		want := Result{Run: i/2 + 1, Direction: []string{"download", "upload"}[i%2], Seconds: 5.01, Bytes: 100000000, Mbps: float64(159680638.722555) / 1e6}
		if r != want {
			t.Fatalf("got %+v want %+v", r, want)
		}
	}
	got.Results[0].Bytes = 0
	if m.Snapshot().Results[0].Bytes == 0 {
		t.Fatal("caller changed stored results")
	}
}

func TestCancelPause(t *testing.T) {
	m := fake(t, emit(first, final))
	spec := clientSpec(5201)
	spec.Runs = 3
	task := start(t, m, spec)
	got := await(t, m, "pause", 6*time.Second)
	if got.Run != 1 || len(got.Results) != 2 {
		t.Fatal(got)
	}
	if err := m.Cancel(task.ID); err != nil {
		t.Fatal(err)
	}
	if got = m.Snapshot(); got.Phase != "cancelled" || len(got.Results) != 2 {
		t.Fatal(got)
	}
}

func TestConcurrentAccess(t *testing.T) {
	m := fake(t, emit(first, interval), "exec sleep 20")
	spec := clientSpec(5201)
	spec.Warmup = 0
	task := start(t, m, spec)
	got := await(t, m, "running", 6*time.Second)
	for deadline := time.Now().Add(time.Second); got.Mbps == nil && time.Now().Before(deadline); {
		time.Sleep(time.Millisecond)
		got = m.Snapshot()
	}
	if got.Mbps == nil || *got.Mbps != 50 {
		t.Fatal(got)
	}
	*got.Mbps = 0
	if *m.Snapshot().Mbps != 50 {
		t.Fatal("caller changed stored speed")
	}
	var wg sync.WaitGroup
	for range 12 {
		wg.Go(func() {
			if _, err := m.Start(spec); !errors.Is(err, ErrBusy) {
				t.Error(err)
			}
			if err := m.Cancel("wrong"); !errors.Is(err, ErrNotFound) {
				t.Error(err)
			}
			if m.Snapshot().Seq < got.Seq {
				t.Error("sequence regressed")
			}
		})
	}
	wg.Wait()
	if err := m.Cancel(task.ID); err != nil {
		t.Fatal(err)
	}
	next := start(t, m, spec)
	if next.ID == task.ID || next.Seq <= got.Seq {
		t.Fatal(next)
	}
	if err := m.Cancel(task.ID); !errors.Is(err, ErrNotFound) {
		t.Fatal(err)
	}
	wg.Go(m.Close)
	wg.Go(m.Close)
	wg.Wait()
	if m.Snapshot().Phase != "cancelled" {
		t.Fatal(m.Snapshot())
	}
}

func TestProfileSettings(t *testing.T) {
	s := clientSpec(5201)
	if s.ValidProfile() {
		t.Fatal("profile requires an explicit protocol")
	}
	s.Protocol = "tcp"
	if !s.ValidProfile() {
		t.Fatal("valid TCP profile rejected")
	}
	s.Address = ""
	if !s.ValidProfile() || s.valid() {
		t.Fatal("an empty address is only valid in a profile")
	}
	for _, addr := range []string{"localhost", "0.0.0.0", "224.0.0.1", "::1", "123.456.789.0"} {
		s.Address = addr
		if s.ValidProfile() {
			t.Fatalf("invalid target %q accepted", addr)
		}
	}
	s.Address = "127.0.0.1"
	s.Protocol, s.Streams, s.Bitrate = "udp", 1, 100
	if !s.ValidProfile() {
		t.Fatal("valid UDP profile rejected")
	}
	for _, edit := range []func(*Spec){
		func(s *Spec) { s.Role = "server" }, func(s *Spec) { s.Port = 80 }, func(s *Spec) { s.Protocol = "sctp" },
		func(s *Spec) { s.Bitrate = 0 }, func(s *Spec) { s.Streams = 3 }, func(s *Spec) { s.Runs = 2 },
	} {
		bad := s
		edit(&bad)
		if bad.ValidProfile() {
			t.Fatal(bad)
		}
	}
}
