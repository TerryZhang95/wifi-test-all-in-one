package iperf

import (
	"context"
	"crypto/rand"
	"net/netip"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"time"
)

func (s Spec) validAddress() bool {
	ip, err := netip.ParseAddr(s.Address)
	return err == nil && ip.Is4() && !ip.IsUnspecified() && !ip.IsMulticast()
}

func (s Spec) valid() bool {
	return s.validAddress() && s.validSettings()
}

// ValidProfile allows an empty address when saving reusable client settings.
// Starting a test still requires a target checked against current interfaces.
func (s Spec) ValidProfile() bool {
	return s.Role == "client" && (s.Protocol == "tcp" || s.Protocol == "udp") &&
		(s.Address == "" || s.validAddress()) && s.validSettings()
}

func (s Spec) validSettings() bool {
	if s.Port < 1024 || s.Port > 65535 {
		return false
	}
	if s.Role == "server" {
		return s.Protocol == "" && s.Bitrate == 0 && !s.Latency && s.Direction == "" && s.Streams == 0 && s.Duration == 0 && s.Warmup == 0 && s.Runs == 0
	}
	switch s.Protocol {
	case "", "tcp":
		if s.Bitrate != 0 {
			return false
		}
	case "udp":
		if s.Streams != 1 || s.Bitrate < 1 || s.Bitrate > 1000 {
			return false
		}
	default:
		return false
	}
	return s.Role == "client" && (s.Direction == "download" || s.Direction == "upload" || s.Direction == "both") &&
		(s.Streams == 1 || s.Streams == 3) && (s.Duration == 5 || s.Duration == 10 || s.Duration == 30) &&
		(s.Warmup == 0 || s.Warmup == 1) && (s.Runs == 1 || s.Runs == 3)
}

// ValidRecord bounds client data loaded from an editable history file.
// Reuse the launch rules without requiring a currently reachable address.
func (s Snapshot) ValidRecord() bool {
	if s.Spec.Role != "client" || !s.Spec.valid() || s.Run < 1 || s.Run > s.Spec.Runs || len(s.Results) > 2*s.Spec.Runs || len(s.Samples) > 240 {
		return false
	}
	validLeg := func(run int, dir string) bool {
		return run >= 1 && run <= s.Run && (dir == "upload" || dir == "download") && (s.Spec.Direction == "both" || dir == s.Spec.Direction)
	}
	for _, p := range s.Samples {
		if !validLeg(p.Run, p.Direction) || p.Start < 0 || p.End <= p.Start || p.End > float64(s.Spec.Duration)+5 || p.Mbps < 0 {
			return false
		}
	}
	for _, r := range s.Results {
		if !validLeg(r.Run, r.Direction) || r.Mbps < 0 {
			return false
		}
	}
	return s.Phase == "complete" || s.Phase == "error" || s.Phase == "cancelled"
}

// Manager owns its active task through process exit, including pauses between runs.
type Manager struct {
	path     string
	embedded func(context.Context, Spec, string) (*process, error)
	pause    time.Duration

	mu         sync.Mutex
	state      Snapshot
	epoch      time.Time
	since      time.Time
	cancel     context.CancelFunc
	done       chan struct{}
	closed     bool
	onFinish   func(Snapshot)
	idleSource string
}

// New takes the absolute path to a trusted, bundled executable.
func New(path string) *Manager {
	return &Manager{path: path, pause: 5 * time.Second,
		state: Snapshot{Phase: "idle", Results: []Result{}, Samples: []Sample{}}}
}

// NewIndependent shares only the trusted engine. A server can keep
// listening while the same dashboard starts and stops a client.
func (m *Manager) NewIndependent() *Manager {
	other := New(m.path)
	other.embedded = m.embedded
	return other
}

// SetOnFinish installs a synchronous terminal observer. The callback may read
// snapshots, but must not wait for Close. It runs before the terminal phase
// becomes visible and before another Start can succeed.
func (m *Manager) SetOnFinish(fn func(Snapshot)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onFinish = fn
}

func (m *Manager) Start(spec Spec) (Snapshot, error) {
	if m.embedded != nil {
		if spec.Role != "client" {
			return Snapshot{}, ErrInvalid
		}
		spec.Latency = false // mobile clients cannot spawn the system ping tool
	} else if !filepath.IsAbs(m.path) {
		return Snapshot{}, ErrInvalid
	}
	if !spec.valid() {
		return Snapshot{}, ErrInvalid
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.closed || m.done != nil {
		return Snapshot{}, ErrBusy
	}
	if spec.Role == "client" && spec.Protocol == "" {
		spec.Protocol = "tcp"
	}
	ctx, cancel := context.WithCancel(context.Background())
	m.idleSource = ""
	m.cancel, m.done = cancel, make(chan struct{})
	m.state = Snapshot{ID: rand.Text(), Seq: m.state.Seq + 1, Spec: spec, Phase: "starting", Run: 1, Results: []Result{}, Samples: []Sample{}}
	m.epoch = time.Now()
	m.since = m.epoch
	go m.execute(ctx, spec)
	return m.state, nil
}

// PhaseClock is a lightweight, atomic view of the current sampling window.
// Reading it neither advances the UI sequence nor copies the interval series.
type PhaseClock struct {
	PathChanged                    bool
	Since                          time.Time
	Run                            int
	Direction, Phase, LocalAddress string
}

func (m *Manager) Clock() PhaseClock {
	m.mu.Lock()
	defer m.mu.Unlock()
	return PhaseClock{PathChanged: m.state.PathChanged, Since: m.since, Run: m.state.Run, Direction: m.state.Direction, Phase: m.state.Phase, LocalAddress: m.state.LocalAddress}
}

func (m *Manager) Snapshot() Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.state
	if m.cancel != nil {
		// Snapshot polling also drives the elapsed clock between engine reports.
		s.Elapsed = time.Since(m.since).Truncate(100 * time.Millisecond).Seconds()
		if s.Elapsed != m.state.Elapsed {
			m.state.Elapsed = s.Elapsed
			m.state.Seq++
			s.Seq = m.state.Seq
		}
	}
	return s.clone()
}

func clonePtr[T any](p *T) *T {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func (s Snapshot) clone() Snapshot {
	s.Mbps, s.IdleMs = clonePtr(s.Mbps), clonePtr(s.IdleMs)
	s.Echo = s.Echo.clone()
	s.Samples = slices.Clone(s.Samples)
	s.Results = slices.Clone(s.Results)
	for i := range s.Results {
		r := &s.Results[i]
		r.LoadedMs, r.JitterMs = clonePtr(r.LoadedMs), clonePtr(r.JitterMs)
		r.LostPackets, r.Packets = clonePtr(r.LostPackets), clonePtr(r.Packets)
		r.LostPercent = clonePtr(r.LostPercent)
	}
	return s
}

func (m *Manager) Cancel(id string) error {
	m.mu.Lock()
	if m.cancel == nil || id != m.state.ID {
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
	if m.cancel != nil {
		m.cancel()
	}
	m.mu.Unlock()
	if done != nil {
		<-done
	}
}

func (m *Manager) setPhase(phase string) {
	m.setPhaseAt(phase, time.Now())
}

func (m *Manager) setPhaseAt(phase string, at time.Time) {
	m.state.Seq++
	m.state.Phase, m.state.Elapsed, m.state.Mbps = phase, 0, nil
	// Project monotonic elapsed time onto one task-wide wall-clock origin.
	m.since = m.epoch.Add(at.Sub(m.epoch))
}

func (m *Manager) execute(ctx context.Context, spec Spec) {
	var message string
	if spec.Role == "server" {
		message = m.serve(ctx, spec)
	} else {
		message = m.run(ctx, spec)
	}

	m.mu.Lock()
	terminal := m.state
	terminal.Elapsed, terminal.Mbps, terminal.Peer = 0, nil, ""
	terminal.Seq++
	switch {
	case ctx.Err() != nil:
		terminal.Phase = "cancelled"
	case message != "":
		terminal.Phase, terminal.Error = "error", message
		terminal.ExternalServer = message == externalServer
	default:
		terminal.Phase = "complete"
	}
	m.cancel()
	m.cancel = nil
	if notify := m.onFinish; notify != nil {
		m.mu.Unlock()
		notify(terminal.clone())
		m.mu.Lock()
	}
	m.state = terminal
	close(m.done)
	m.done = nil
	m.mu.Unlock()
}

func (m *Manager) run(ctx context.Context, spec Spec) string {
	if spec.LocalTarget && m.embedded == nil {
		endpoint := spec.Address + ":" + strconv.Itoa(spec.Port)
		switch localListener(ctx, spec) {
		case noListener:
			return "No server is listening on " + endpoint + " on this device. Enter the other device’s server address, or start a listener in Server."
		case otherListener:
			return "Another program is listening on " + endpoint + ". Check the iPerf3 address and port."
		}
	}

	if m.echoEnabled(spec) {
		m.beginEcho(ctx, spec)
	} else if spec.Latency {
		m.mu.Lock()
		m.setPhase("latency")
		m.mu.Unlock()
		source := routeSource(spec)
		rtt := ping(ctx, spec.Address, source, 5)
		m.mu.Lock()
		m.state.IdleMs, m.state.IdleReplies = rtt.ms, rtt.replies
		m.idleSource = source
		m.state.Seq++
		m.mu.Unlock()
	}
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
