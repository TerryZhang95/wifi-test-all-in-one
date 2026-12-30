package iperf

import (
	"context"
	"errors"
	"os/exec"
	"runtime"
	"strconv"
	"strings"
	"time"
)

type listenerState int

const (
	unknownListener listenerState = iota
	noListener
	iperfListener
	otherListener
)

// Only inspect the selected port on this Mac. A separate TCP probe would
// consume a one-off iPerf3 server's only connection. Remote peers are checked
// by iPerf3's actual control handshake, including for UDP measurements.
func localListener(ctx context.Context, spec Spec) listenerState {
	return inspectListener(ctx, spec, 0)
}

func inspectListener(ctx context.Context, spec Spec, pid int) listenerState {
	if runtime.GOOS != "darwin" {
		return unknownListener
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	args := []string{"-nP", "-a", "-iTCP:" + strconv.Itoa(spec.Port), "-sTCP:LISTEN", "-Fpcn"}
	if pid != 0 {
		args = append(args, "-p", strconv.Itoa(pid))
	}
	cmd := exec.CommandContext(ctx, "/usr/sbin/lsof", args...)
	out, err := cmd.Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) && exit.ExitCode() == 1 && len(out) == 0 && len(exit.Stderr) == 0 {
			return noListener
		}
		return unknownListener
	}
	return parseListeners(string(out), spec.Address, strconv.Itoa(spec.Port))
}

func parseListeners(data, address, port string) listenerState {
	found := noListener
	var name string
	for line := range strings.SplitSeq(data, "\n") {
		switch {
		case strings.HasPrefix(line, "p"):
			name = ""
		case strings.HasPrefix(line, "c"):
			name = line[1:]
		case line == "n"+address+":"+port || line == "n*:"+port:
			if name == "iperf3" {
				return iperfListener
			}
			found = otherListener
		}
	}
	return found
}
