package iperf

import (
	"bytes"
	"context"
	"net"
	"runtime"
	"slices"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/echowire"
)

// All times are offsets from the same local monotonic clock for this window.
// A nil receive time represents a missing reply, including cancellation.
type EchoSample struct {
	SentNS     int64  `json:"sentNs"`
	ReceivedNS *int64 `json:"receivedNs,omitempty"`
}

type EchoWindow struct {
	Run       int          `json:"run,omitempty"`
	Direction string       `json:"direction"`
	Planned   int          `json:"planned"`
	Replies   int          `json:"replies"`
	Samples   []EchoSample `json:"samples"`
	MedianMS  *float64     `json:"medianMs,omitempty"`
	DeltaMS   *float64     `json:"deltaMs,omitempty"`
}

type EchoReport struct {
	Method string       `json:"method"`
	Idle   EchoWindow   `json:"idle"`
	Loaded []EchoWindow `json:"loaded"`
}

func (w EchoWindow) clone() EchoWindow {
	w.Samples = slices.Clone(w.Samples)
	for i := range w.Samples {
		w.Samples[i].ReceivedNS = clonePtr(w.Samples[i].ReceivedNS)
	}
	w.MedianMS, w.DeltaMS = clonePtr(w.MedianMS), clonePtr(w.DeltaMS)
	return w
}
func (r *EchoReport) clone() *EchoReport {
	if r == nil {
		return nil
	}
	out := *r
	out.Idle = r.Idle.clone()
	out.Loaded = slices.Clone(r.Loaded)
	for i := range out.Loaded {
		out.Loaded[i] = out.Loaded[i].clone()
	}
	return &out
}

func (w *EchoWindow) summarize(idle *float64) {
	var values []float64
	for _, s := range w.Samples {
		if s.ReceivedNS != nil && *s.ReceivedNS >= s.SentNS {
			values = append(values, float64(*s.ReceivedNS-s.SentNS)/1e6)
		}
	}
	v := summarizePing(values, w.Planned)
	w.Replies, w.MedianMS, w.DeltaMS = v.replies, v.ms, nil
	if idle != nil && v.ms != nil {
		delta := *v.ms - *idle
		w.DeltaMS = &delta
	}
}

// No user-supplied echo address or port. The Android emulator maps 10.0.2.2
// to the host loopback. A stock iPerf listener never receives these datagrams.
func (m *Manager) echoEnabled(s Spec) bool {
	return EchoQA && m.embedded != nil && s.Port != echowire.Port &&
		(s.Address == "127.0.0.1" || runtime.GOOS == "android" && s.Emulator && s.Address == "10.0.2.2")
}

func echoWindow(ctx context.Context, target *net.UDPAddr, source, dir string, run, count int, interval time.Duration) EchoWindow {
	w := EchoWindow{Direction: dir, Run: run, Planned: count, Samples: []EchoSample{}}
	ip := net.ParseIP(source).To4()
	if ip == nil || ip.IsUnspecified() {
		return w
	}
	conn, err := net.DialUDP("udp4", &net.UDPAddr{IP: ip}, target)
	if err != nil {
		return w
	}
	defer conn.Close()
	stop := context.AfterFunc(ctx, func() { conn.Close() })
	defer stop()
	packet := echowire.New(dir)
	start := time.Now()
	var buf [echowire.Size + 1]byte
	for i := 0; i < count; i++ {
		due := start.Add(time.Duration(i) * interval)
		timer := time.NewTimer(time.Until(due))
		select {
		case <-ctx.Done():
			timer.Stop()
			return w
		case <-timer.C:
		}
		now := time.Now()
		deadline := due.Add(interval * 9 / 10)
		if !now.Before(deadline) || ctx.Err() != nil {
			continue
		}
		out := packet.WithSequence(i)
		sample := EchoSample{SentNS: now.Sub(start).Nanoseconds()}
		if conn.SetDeadline(deadline) == nil {
			if _, err = conn.Write(out[:]); err == nil {
				for {
					n, e := conn.Read(buf[:])
					at := time.Now()
					if e != nil || at.After(deadline) {
						break
					}
					if bytes.Equal(buf[:n], out[:]) {
						ns := at.Sub(start).Nanoseconds()
						sample.ReceivedNS = &ns
						break
					}
				}
			}
		}
		w.Samples = append(w.Samples, sample)
	}
	return w
}

func (m *Manager) beginEcho(ctx context.Context, s Spec) {
	m.mu.Lock()
	m.setPhase("latency")
	m.mu.Unlock()
	source := routeSource(s)
	idle := echoWindow(ctx, &net.UDPAddr{IP: net.ParseIP(s.Address), Port: echowire.Port}, source, "idle", 0, 5, time.Second)
	idle.summarize(nil)
	m.mu.Lock()
	defer m.mu.Unlock()
	m.idleSource = source
	m.state.Echo = &EchoReport{Method: "udp-echo-qa", Idle: idle, Loaded: []EchoWindow{}}
	m.state.Seq++
}

// Join the sampler on all engine exit paths, including cancellation.
func (m *Manager) loadedEcho(parent context.Context, s Spec, source, dir string) func() latency {
	ctx, cancel := context.WithCancel(parent)
	run := m.Clock().Run
	done := make(chan EchoWindow, 1)
	go func() {
		done <- echoWindow(ctx, &net.UDPAddr{IP: net.ParseIP(s.Address), Port: echowire.Port}, source, dir, run, s.Duration, time.Second)
	}()
	return func() latency {
		cancel()
		window := <-done
		m.mu.Lock()
		defer m.mu.Unlock()
		if r := m.state.Echo; r != nil && !m.state.PathChanged {
			window.summarize(r.Idle.MedianMS)
			r.Loaded = append(r.Loaded, window)
			m.state.Seq++
		}
		return latency{}
	}
}
