//go:build libiperf && cgo

package iperf

import (
	"errors"
	"io"
	"net"
	"testing"
	"time"
)

func TestEmbeddedLimits(t *testing.T) {
	m := NewEmbedded()
	defer m.Close()
	e := endpoint(t)
	if _, err := m.NewIndependent().Start(e); !errors.Is(err, ErrInvalid) {
		t.Fatal(err)
	}
	s := clientSpec(e.Port)
	s.Latency = true
	s.LocalTarget = true
	if start(t, m, s).Spec.Latency {
		t.Fatal("external latency enabled")
	}
	if got := await(t, m, "error", 3*time.Second); got.Error != refused {
		t.Fatal(got)
	}
}

func TestEmbeddedCancelDuringHandshake(t *testing.T) {
	m := NewEmbedded()
	defer m.Close()
	ln := bind(t, 0)
	defer ln.Close()
	ln.(*net.TCPListener).SetDeadline(time.Now().Add(3 * time.Second))
	s := clientSpec(ln.Addr().(*net.TCPAddr).Port)
	task := start(t, m, s)
	conn, err := ln.Accept()
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	// A second manager must not take ownership of the first one's sockets.
	other := m.NewIndependent()
	defer other.Close()
	queued := start(t, other, s)
	ln.(*net.TCPListener).SetDeadline(time.Now().Add(150 * time.Millisecond))
	if second, err := ln.Accept(); err == nil {
		second.Close()
		t.Fatal("overlapping native sessions")
	} else if timeout, ok := err.(net.Error); !ok || !timeout.Timeout() {
		t.Fatal(err)
	}
	if err := other.Cancel(queued.ID); err != nil || other.Snapshot().Phase != "cancelled" {
		t.Fatal(err, other.Snapshot())
	}
	then := time.Now()
	if err := m.Cancel(task.ID); err != nil || time.Since(then) > time.Second || m.Snapshot().Phase != "cancelled" {
		t.Fatalf("cancel: %v %+v", err, m.Snapshot())
	}
	conn.SetReadDeadline(time.Now().Add(time.Second))
	if _, err := io.Copy(io.Discard, conn); err != nil {
		t.Fatalf("control socket not released: %v", err)
	}
}

func TestEmbeddedLoopback(t *testing.T) {
	server := New(loopback(t))
	defer server.Close()
	e := endpoint(t)
	start(t, server, e)
	await(t, server, "listening", 3*time.Second)
	m := NewEmbedded()
	defer m.Close()
	s := clientSpec(e.Port)
	for _, protocol := range []string{"tcp", "udp"} {
		s.Protocol = protocol
		if protocol == "udp" {
			s.Streams, s.Bitrate = 1, 10
		}
		for _, dir := range []string{"download", "upload"} {
			s.Direction = dir
			task := start(t, m, s)
			await(t, m, "running", 5*time.Second)
			before := time.Now()
			if err := m.Cancel(task.ID); err != nil || m.Snapshot().Phase != "cancelled" || time.Since(before) > time.Second {
				t.Fatal(err, m.Snapshot())
			}
		}
		s.Direction = "both"
		start(t, m, s)
		got := await(t, m, "complete", 19*time.Second)
		if len(got.Results) != 2 || len(got.Samples) < 8 || got.Results[0].Direction != "download" || got.Results[1].Direction != "upload" || !got.ValidRecord() {
			t.Fatal(got)
		}
		for _, r := range got.Results {
			if r.Mbps <= 0 || (protocol == "udp" && (r.LostPercent == nil || r.JitterMs == nil)) {
				t.Fatal(r)
			}
		}
	}
}
