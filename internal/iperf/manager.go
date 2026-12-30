package iperf

import (
	"context"
	"crypto/rand"
	"net/netip"
	"path/filepath"
	"slices"
	"sync"
	"time"
)

func (s Spec) valid() bool {
	ip, err := netip.ParseAddr(s.Address)
	if err != nil || !ip.Is4() || ip.IsUnspecified() || ip.IsMulticast() || s.Port < 1024 || s.Port > 65535 {
		return false
	}
	if s.Role == "server" {
		return s.Direction == "" && s.Streams == 0 && s.Duration == 0 && s.Warmup == 0 && s.Runs == 0
	}
	return s.Role == "client" && (s.Direction == "download" || s.Direction == "upload" || s.Direction == "both") &&
		(s.Streams == 1 || s.Streams == 3) && (s.Duration == 5 || s.Duration == 10 || s.Duration == 30) &&
		(s.Warmup == 0 || s.Warmup == 1) && (s.Runs == 1 || s.Runs == 3)
}

// Manager owns its active task through process exit, including pauses between runs.
type Manager struct {
	path        string
	idle, pause time.Duration

	mu     sync.Mutex
	state  Snapshot
	since  time.Time
	cancel context.CancelFunc
	done   chan struct{}
	closed bool
}

// New takes the absolute path to a trusted, bundled executable.
func New(path string) *Manager {
	return &Manager{path: path, idle: 10 * time.Minute, pause: 5 * time.Second,
		state: Snapshot{Phase: "idle", Results: []Result{}}}
}

func (m *Manager) Start(spec Spec) (Snapshot, error) {
	if !spec.valid() || !filepath.IsAbs(m.path) {
		return Snapshot{}, ErrInvalid
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || m.done != nil {
		return Snapshot{}, ErrBusy
	}
	ctx, cancel := context.WithCancel(context.Background())
	m.cancel, m.done = cancel, make(chan struct{})
	m.state = Snapshot{ID: rand.Text(), Seq: m.state.Seq + 1, Spec: spec, Phase: "starting", Run: 1, Results: []Result{}}
	m.since = time.Now()
	go m.execute(ctx, spec)
	return m.state, nil
}

func (m *Manager) Snapshot() Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.state
	if m.done != nil {
		// Snapshot polling also drives the elapsed clock between engine reports.
		s.Elapsed = time.Since(m.since).Truncate(100 * time.Millisecond).Seconds()
		if s.Elapsed != m.state.Elapsed {
			m.state.Elapsed = s.Elapsed
			m.state.Seq++
			s.Seq = m.state.Seq
		}
	}
	s.Results = slices.Clone(s.Results)
	if s.Mbps != nil {
		v := *s.Mbps
		s.Mbps = &v
	}
	return s
}

func (m *Manager) Cancel(id string) error {
	m.mu.Lock()
	if m.done == nil || id != m.state.ID {
		m.mu.Unlock()
		return ErrNotFound
	}
	done := m.done
	m.cancel()
	m.mu.Unlock()
	<-done
	return nil
}

// Close permanently prevents new tasks, then cancels and reaps any active child.
func (m *Manager) Close() {
	m.mu.Lock()
	m.closed = true
	done := m.done
	if done != nil {
		m.cancel()
	}
	m.mu.Unlock()
	if done != nil {
		<-done
	}
}

func (m *Manager) setPhase(phase string) {
	m.state.Seq++
	m.state.Phase, m.state.Elapsed, m.state.Mbps = phase, 0, nil
	m.since = time.Now()
}

func (m *Manager) execute(ctx context.Context, spec Spec) {
	var message string
	if spec.Role == "server" {
		message = m.serve(ctx, spec)
	} else {
		message = m.run(ctx, spec)
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	switch {
	case ctx.Err() != nil:
		m.setPhase("cancelled")
	case message != "":
		m.setPhase("error")
		m.state.Error = message
	default:
		m.setPhase("complete")
	}
	m.state.Peer = ""
	m.cancel()
	close(m.done)
	m.done, m.cancel = nil, nil
}

func (m *Manager) run(ctx context.Context, spec Spec) string {
	dirs := []string{spec.Direction}
	if spec.Direction == "both" {
		dirs = []string{"download", "upload"}
	}
	for run := 1; run <= spec.Runs; run++ {
		if run > 1 {
			m.mu.Lock()
			m.setPhase("pause")
			m.state.Direction = ""
			m.mu.Unlock()
			select {
			case <-ctx.Done():
				return ""
			case <-time.After(m.pause):
			}
		}
		for _, dir := range dirs {
			if ctx.Err() != nil {
				return ""
			}
			m.mu.Lock()
			m.setPhase("starting")
			m.state.Run, m.state.Direction = run, dir
			m.mu.Unlock()
			r, message := m.measure(ctx, spec, dir)
			if message != "" || ctx.Err() != nil {
				return message
			}
			r.Run, r.Direction = run, dir
			m.mu.Lock()
			m.state.Results = append(m.state.Results, r)
			m.state.Seq++
			m.mu.Unlock()
		}
	}
	return ""
}
