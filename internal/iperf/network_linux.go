//go:build linux && !android

package iperf

import (
	"bytes"
	"context"
	"net/netip"
	"os"
	"os/exec"
	"strconv"
	"time"
)

func init() {
	platformListeners = linuxListeners
	platformPing = linuxPing
}

func linuxPing(parent context.Context, target, source string, count int) latency {
	dst, e1 := netip.ParseAddr(target)
	src, e2 := netip.ParseAddr(source)
	if e1 != nil || e2 != nil || !dst.Is4() || !src.Is4() || src.IsUnspecified() || count < 1 || count > 30 {
		return latency{}
	}
	ctx, cancel := context.WithTimeout(parent, time.Duration(count)*time.Second)
	defer cancel()
	for _, path := range []string{"/usr/bin/ping", "/bin/ping"} {
		if _, err := os.Stat(path); err != nil {
			continue
		}
		cmd := exec.CommandContext(ctx, path, "-4", "-n", "-I", source, "-c", strconv.Itoa(count), "-W", "1", target)
		cmd.Env = []string{"LC_ALL=C"}
		// iputils numbers probes from one. A cancelled process may have
		// replied to enough probes even when no summary was printed.
		var out bytes.Buffer
		cmd.Stdout = &out
		release, err := startChild(cmd)
		if err != nil {
			return latency{}
		}
		defer release()
		_ = cmd.Wait()
		return parsePingReplies(out.String(), target, count, 1)
	}
	return latency{}
}
