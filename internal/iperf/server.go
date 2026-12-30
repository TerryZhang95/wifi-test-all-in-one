package iperf

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/netip"
	"runtime"
	"strconv"
	"syscall"
	"time"
)

const externalServer = "An external iPerf3 server is already listening here. WiFi Test will not stop it."

func (m *Manager) serve(ctx context.Context, s Spec) string {
	port := strconv.Itoa(s.Port)
	// Verify that this address is local and free before launching or probing.
	address := net.JoinHostPort(s.Address, port)
	listener, err := net.Listen("tcp4", address)
	if err != nil {
		// Winsock returns WSAEADDRINUSE, distinct from Go's POSIX placeholder.
		if errors.Is(err, syscall.EADDRINUSE) || (runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(10048))) {
			if localListener(ctx, s) == iperfListener {
				return externalServer
			}
			return portBusy
		}
		return "Cannot listen on this address. Check the network interface and port."
	}
	listener.Close()
	p, err := m.launch(ctx, "-s", "-B", s.Address, "-p", port, "--server-max-duration", "35", "--rcv-timeout", "10000")
	if err != nil {
		return launchFailed
	}
	defer p.stop()
	// JSON stream mode emits no ready event. Check the child’s
	// listening socket without opening a connection to the server.
	startupDeadline := time.Now().Add(5 * time.Second)
	ready := time.NewTimer(100 * time.Millisecond)
	defer ready.Stop()
	// The listener remains available between tests until explicitly stopped.
	// Bound each active transfer independently of that listener lifetime.
	limit := time.NewTimer(35 * time.Second)
	limit.Stop()
	defer limit.Stop()
	connected := false
	var lastError string
	for {
		select {
		case <-ctx.Done():
			return ""
		case <-ready.C:
			state := inspectListener(ctx, s, p.pid)
			listening := state == iperfListener
			// Linux matches the socket inode against this exact child PID.
			// Its executable name can differ under an interpreter.
			if runtime.GOOS == "linux" && p.pid > 0 && state == otherListener {
				listening = true
			}
			if state == unknownListener && runtime.GOOS != "linux" {
				// Retain socket readiness checks on hosts without lsof.
				dialer := net.Dialer{Timeout: 100 * time.Millisecond}
				if conn, err := dialer.DialContext(ctx, "tcp4", address); err == nil {
					conn.Close()
					listening = true
				}
			}
			if !listening {
				if time.Now().After(startupDeadline) {
					return "The iPerf3 server did not start listening. Check the interface and retry."
				}
				ready.Reset(100 * time.Millisecond)
				continue
			}
			m.mu.Lock()
			m.setPhase("listening")
			m.mu.Unlock()
		case <-limit.C:
			return timedOut
		case e, ok := <-p.events:
			if !ok {
				if lastError != "" {
					return lastError
				}
				if p.failure != "" {
					return p.failure
				}
				return exited
			}
			switch e.Event {
			case "start":
				var data struct {
					Connected []struct {
						Host string `json:"remote_host"`
					} `json:"connected"`
				}
				if json.Unmarshal(e.Data, &data) != nil || len(data.Connected) == 0 || connected {
					return invalidOutput
				}
				peer, err := netip.ParseAddr(data.Connected[0].Host)
				if err != nil || !peer.Is4() {
					return invalidOutput
				}
				ready.Stop()
				lastError = ""
				connected = true
				limit.Reset(35 * time.Second)
				m.mu.Lock()
				m.setPhase("connected")
				m.state.Peer = peer.String()
				m.mu.Unlock()
			case "error":
				// A bare TCP probe or cancelled test emits error + end even
				// when the server is healthy. Only fail if the process exits.
				lastError = e.message()
			case "end":
				if connected {
					connected = false
					limit.Stop()
					m.mu.Lock()
					m.setPhase("listening")
					m.state.Peer = ""
					m.mu.Unlock()
				}
			}
		}
	}
}
