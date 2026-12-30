package iperf

import (
	"context"
	"encoding/json"
	"strconv"
	"time"
)

func clientArgs(s Spec, dir string) []string {
	args := []string{"-c", s.Address, "-p", strconv.Itoa(s.Port), "-P", strconv.Itoa(s.Streams),
		"-O", strconv.Itoa(s.Warmup), "-t", strconv.Itoa(s.Duration), "-i", "1", "--connect-timeout", "3000"}
	if dir == "download" {
		args = append(args, "-R")
	}
	return args
}

type report struct {
	Sum *struct {
		Omitted bool     `json:"omitted"`
		Rate    *float64 `json:"bits_per_second"`
	} `json:"sum"`
	Received *struct {
		Bytes   int64   `json:"bytes"`
		Seconds float64 `json:"seconds"`
		Rate    float64 `json:"bits_per_second"`
	} `json:"sum_received"`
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
	p, err := m.launch(ctx, clientArgs(s, dir)...)
	if err != nil {
		return Result{}, launchFailed
	}
	defer p.stop()
	var started, ended bool
	var result Result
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
				started = true
				m.mu.Lock()
				if s.Warmup > 0 {
					m.setPhase("warmup")
				} else {
					m.setPhase("running")
				}
				m.mu.Unlock()
			case "interval":
				sum := data.Sum
				if sum == nil || sum.Rate == nil || *sum.Rate < 0 {
					return Result{}, invalidOutput
				}
				m.mu.Lock()
				if m.state.Phase == "warmup" {
					m.setPhase("running")
				}
				if !sum.Omitted {
					rate := *sum.Rate / 1e6
					m.state.Mbps = &rate
					m.state.Seq++
				}
				m.mu.Unlock()
			case "end":
				r := data.Received
				if r == nil || r.Bytes <= 0 || r.Seconds < float64(s.Duration)-0.5 || r.Rate <= 0 {
					return Result{}, invalidOutput
				}
				result = Result{Bytes: r.Bytes, Seconds: r.Seconds, Mbps: r.Rate / 1e6}
				ended = true
			default:
				return Result{}, invalidOutput
			}
		}
	}
}
