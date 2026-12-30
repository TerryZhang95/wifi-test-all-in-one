package iperf

import (
	"context"
	"math"
	"net"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
)

type latency struct {
	ms      *float64
	replies int
}

// A connected UDP socket selects an IPv4 source without sending a packet.
// Pin the idle pings to that source and compare it with iPerf3's actual source.
func routeSource(s Spec) string {
	c, err := net.DialUDP("udp4", nil, &net.UDPAddr{IP: net.ParseIP(s.Address), Port: s.Port})
	if err != nil {
		return ""
	}
	defer c.Close()
	return c.LocalAddr().(*net.UDPAddr).IP.String()
}

var platformPing func(context.Context, string, string, int) latency

// ping is best effort. Missing permissions or a host that blocks ICMP do not
// stop the TCP/UDP measurement. Use only the validated numeric iPerf3 target.
func ping(parent context.Context, target, source string, count int) latency {
	if platformPing != nil {
		return platformPing(parent, target, source, count)
	}
	if runtime.GOOS != "darwin" || source == "" {
		return latency{}
	}
	ctx, cancel := context.WithTimeout(parent, time.Duration(count)*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/sbin/ping", "-n", "-S", source, "-c", strconv.Itoa(count), "-W", "900", target)
	cmd.Env = []string{"LC_ALL=C"}
	// A timeout can leave valid individual replies even without a summary.
	out, _ := cmd.Output()
	return parsePing(string(out), target, count)
}

func parsePing(output, target string, count int) latency {
	return parsePingReplies(output, target, count, 0)
}

func parsePingReplies(output, target string, count, first int) latency {
	seen := make(map[int]bool)
	var samples []float64
	for line := range strings.SplitSeq(output, "\n") {
		_, tail, ok := strings.Cut(line, " bytes from "+target+": icmp_seq=")
		if !ok {
			continue
		}
		seq, _, _ := strings.Cut(tail, " ")
		n, err := strconv.Atoi(seq)
		if err != nil || n < first || n >= first+count || seen[n] {
			continue
		}
		_, tail, ok = strings.Cut(tail, " time=")
		if !ok {
			continue
		}
		value, _, ok := strings.Cut(tail, " ms")
		ms, err := strconv.ParseFloat(value, 64)
		if !ok || err != nil || ms < 0 || math.IsNaN(ms) || math.IsInf(ms, 0) {
			continue
		}
		samples = append(samples, ms)
		seen[n] = true
	}
	return summarizePing(samples, count)
}

func summarizePing(samples []float64, count int) latency {
	n := len(samples)
	if n < 3 || n*5 < count*3 {
		return latency{replies: n}
	}
	slices.Sort(samples)
	median := (samples[(n-1)/2] + samples[n/2]) / 2
	return latency{ms: &median, replies: n}
}

// Start only after warmup. stop cancels and joins the child on all exit paths.
func loadedPing(parent context.Context, spec Spec, source string) func() latency {
	ctx, cancel := context.WithCancel(parent)
	done := make(chan latency, 1)
	go func() { done <- ping(ctx, spec.Address, source, spec.Duration) }()
	return func() latency {
		cancel()
		return <-done
	}
}
