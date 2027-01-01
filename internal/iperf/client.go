package iperf

import (
	"context"
	"encoding/json"
	"math"
	"net/netip"
	"strconv"
	"time"
)

const udpPayload = 1200

func offset(seconds float64) time.Duration {
	return time.Duration(math.Round(seconds * float64(time.Second)))
}

func clientArgs(s Spec, dir string) []string {
	args := []string{"-c", s.Address, "-p", strconv.Itoa(s.Port), "-P", strconv.Itoa(s.Streams),
		"-O", strconv.Itoa(s.Warmup), "-t", strconv.Itoa(s.Duration), "-i", "1", "--connect-timeout", "3000"}
	if s.Protocol == "udp" {
		args = append(args, "-u", "-b", strconv.Itoa(s.Bitrate)+"M", "-l", strconv.Itoa(udpPayload))
	}
	if dir == "download" {
		args = append(args, "-R")
	}
	return args
}

type report struct {
	Connected []struct {
		Local string `json:"local_host"`
	} `json:"connected"`
	Test *struct {
		Protocol string `json:"protocol"`
		Reverse  int    `json:"reverse"`
	} `json:"test_start"`
	Sum *struct {
		Start   float64  `json:"start"`
		End     float64  `json:"end"`
		Sender  bool     `json:"sender"`
		Omitted bool     `json:"omitted"`
		Rate    *float64 `json:"bits_per_second"`
	} `json:"sum"`
	Received *struct {
		Bytes       *int64   `json:"bytes"`
		Seconds     float64  `json:"seconds"`
		Rate        *float64 `json:"bits_per_second"`
		Sender      *bool    `json:"sender"`
		Jitter      *float64 `json:"jitter_ms"`
		Lost        *int64   `json:"lost_packets"`
		Packets     *int64   `json:"packets"`
		LostPercent *float64 `json:"lost_percent"`
	} `json:"sum_received"`
}

func (data report) result(s Spec) (Result, bool) {
	r := data.Received
	if r == nil || r.Bytes == nil || *r.Bytes < 0 || r.Rate == nil || *r.Rate < 0 || r.Seconds < float64(s.Duration)-0.5 {
		return Result{}, false
	}
	out := Result{Bytes: *r.Bytes, Seconds: r.Seconds, Mbps: *r.Rate / 1e6}
	// In TCP mode iPerf3 marks both summaries with the local role, so
	// sum_received.sender is true during an upload. UDP marks each side.
	if s.Protocol != "udp" {
		return out, out.Bytes > 0 && out.Mbps > 0
	}
	// Never infer zero loss from absent receiver data or sender-only stats.
	if r.Sender == nil || *r.Sender || r.Packets == nil || *r.Packets <= 0 || r.Lost == nil || *r.Lost < 0 || *r.Lost > *r.Packets ||
		r.LostPercent == nil || *r.LostPercent < 0 || *r.LostPercent > 100 ||
		math.Abs(*r.LostPercent-100*float64(*r.Lost)/float64(*r.Packets)) > 0.01 || r.Jitter == nil || *r.Jitter < 0 {
		return Result{}, false
	}
	allLost := *r.Lost == *r.Packets
	if (out.Bytes == 0) != allLost || (out.Mbps == 0) != allLost {
		return Result{}, false
	}
	out.PayloadBytes = udpPayload
	out.LostPackets, out.Packets, out.LostPercent, out.JitterMs = r.Lost, r.Packets, r.LostPercent, r.Jitter
	return out, true
}

// Compare all streams and directions with the first source. Mixed paths
// invalidate latency comparisons across the entire task.
func (m *Manager) begin(data report, s Spec, dir string, at time.Time) (string, bool) {
	if test := data.Test; test != nil {
		expected := "TCP"
		if s.Protocol == "udp" {
			expected = "UDP"
		}
		if test.Protocol != expected || (test.Reverse != 0) != (dir == "download") {
			return "", false
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, c := range data.Connected {
		addr, err := netip.ParseAddr(c.Local)
		if err != nil || !addr.Is4() || addr.IsUnspecified() {
			return "", false
		}
		if m.state.LocalAddress == "" {
			m.state.LocalAddress = c.Local
		}
		if m.state.LocalAddress != c.Local || (m.idleSource != "" && m.idleSource != c.Local) {
			m.state.PathChanged = true
			m.state.Echo = nil
			m.state.IdleMs = nil
			for i := range m.state.Results {
				m.state.Results[i].LoadedMs = nil
			}
		}
	}
	if s.Warmup > 0 {
		m.setPhaseAt("warmup", at)
	} else {
		m.setPhaseAt("running", at)
	}
	if m.state.PathChanged || len(data.Connected) == 0 {
		return "", true
	}
	return m.state.LocalAddress, true
}

func (m *Manager) measure(ctx context.Context, s Spec, dir string) (Result, string) {
	limit, cancel := context.WithTimeout(ctx, min(35, time.Duration(s.Duration+s.Warmup+5))*time.Second)
	defer cancel()
	result, message := m.attempt(limit, s, dir)
	// A persistent server may briefly reject a new control connection while
	// releasing the previous test. Retry once, only before data transfer.
	if message == refused || message == busy {
		select {
		case <-limit.Done():
			return Result{}, timedOut
		case <-time.After(250 * time.Millisecond):
		}
		return m.attempt(limit, s, dir)
	}
	return result, message
}

func (m *Manager) attempt(ctx context.Context, s Spec, dir string) (Result, string) {
	var p *process
	var err error
	if m.embedded != nil {
		p, err = m.embedded(ctx, s, dir)
	} else {
		p, err = m.launch(ctx, clientArgs(s, dir)...)
	}
	if err != nil {
		return Result{}, launchFailed
	}
	defer p.stop()
	var started, ended bool
	var result Result
	var source string
	var stopPing func() latency
	defer func() {
		if stopPing != nil {
			stopPing()
		}
	}()
	startPing := func() {
		if m.echoEnabled(s) && source != "" {
			stopPing = m.loadedEcho(ctx, s, source, dir)
		} else if s.Latency && source != "" {
			stopPing = loadedPing(ctx, s, source)
		}
	}
	for {
		select {
		case <-ctx.Done():
			return Result{}, timedOut
		case e, ok := <-p.events:
			if ctx.Err() != nil {
				return Result{}, timedOut
			}
			if !ok {
				if p.failure != "" {
					return Result{}, p.failure
				}
				if !ended {
					return Result{}, invalidOutput
				}
				return result, ""
			}
			if e.Event == "error" {
				if started {
					return Result{}, exited
				}
				return Result{}, e.message()
			}
			if ended || (!started && e.Event != "start") {
				return Result{}, invalidOutput
			}
			var data report
			if json.Unmarshal(e.Data, &data) != nil {
				return Result{}, invalidOutput
			}
			switch e.Event {
			case "start":
				if started {
					return Result{}, invalidOutput
				}
				source, started = m.begin(data, s, dir, e.received)
				if !started {
					return Result{}, invalidOutput
				}
				if s.Warmup == 0 {
					startPing()
				}
			case "interval":
				sum := data.Sum
				if sum == nil || sum.Rate == nil || *sum.Rate < 0 {
					return Result{}, invalidOutput
				}
				m.mu.Lock()
				beginLoad := m.state.Phase == "warmup"
				if beginLoad {
					// iPerf resets its interval clock after the omitted second.
					// An engine without that event first reports a measured end.
					origin := e.received
					if !sum.Omitted {
						origin = origin.Add(-offset(sum.End))
					}
					m.setPhaseAt("running", origin)
				}
				if !sum.Omitted {
					rate := *sum.Rate / 1e6
					m.state.Mbps = &rate
					m.state.Seq++
					if sum.End > sum.Start {
						m.state.Samples = append(m.state.Samples, Sample{
							Run: m.state.Run, Direction: dir, Start: sum.Start, End: sum.End,
							StartAt: m.since.Add(offset(sum.Start)), EndAt: m.since.Add(offset(sum.End)),
							Mbps: rate, Sender: sum.Sender,
						})
					}
				}
				m.mu.Unlock()
				if beginLoad {
					startPing()
				}
			case "end":
				result, ended = data.result(s)
				if !ended {
					return Result{}, invalidOutput
				}
				if stopPing != nil {
					probe := stopPing()
					stopPing = nil
					result.LoadedMs, result.LoadedReplies = probe.ms, probe.replies
				}
			default:
				return Result{}, invalidOutput
			}
		}
	}
}
