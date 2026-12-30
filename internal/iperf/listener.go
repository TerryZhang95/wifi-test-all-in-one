package iperf

import (
	"context"
	"errors"
	"net"
	"net/netip"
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

// Only inspect the selected port on this device. A separate TCP probe would
// consume a one-off iPerf3 server's only connection. Remote peers are checked
// by iPerf3's actual control handshake, including for UDP measurements.
func localListener(ctx context.Context, spec Spec) listenerState {
	return inspectListener(ctx, spec, 0)
}

var platformListeners func(context.Context, int, *Spec) ([]LocalServer, []LocalServer, error)

func inspectListener(ctx context.Context, spec Spec, pid int) listenerState {
	if platformListeners != nil {
		known, others, err := platformListeners(ctx, pid, &spec)
		if err != nil {
			return unknownListener
		}
		for i, list := range [][]LocalServer{known, others} {
			for _, s := range list {
				if s.Port == spec.Port && (s.Address == spec.Address || s.Address == "0.0.0.0") {
					if i == 0 {
						return iperfListener
					}
					return otherListener
				}
			}
		}
		return noListener
	}
	args := []string{"-iTCP:" + strconv.Itoa(spec.Port)}
	if pid != 0 {
		args = append(args, "-p", strconv.Itoa(pid))
	}
	out, err := listeningSockets(ctx, args...)
	if err != nil {
		return unknownListener
	}
	return parseListeners(out, spec.Address, strconv.Itoa(spec.Port))
}

func listeningSockets(ctx context.Context, filters ...string) (string, error) {
	if runtime.GOOS != "darwin" {
		return "", errors.New("socket inspection unavailable")
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	args := append([]string{"-nP", "-a", "-sTCP:LISTEN", "-Fpcn"}, filters...)
	out, err := exec.CommandContext(ctx, "/usr/sbin/lsof", args...).Output()
	var exit *exec.ExitError
	if errors.As(err, &exit) && exit.ExitCode() == 1 && len(out) == 0 && len(exit.Stderr) == 0 {
		return "", nil
	}
	return string(out), err
}

// LocalServer is an IPv4 listener, not an instruction to connect or start a test.
type LocalServer struct {
	Address string `json:"address"`
	Port    int    `json:"port"`
}

// LocalServers looks only for iPerf3 TCP control sockets on this device. Even
// UDP servers have one. No connections are opened and no PIDs are returned.
func LocalServers(ctx context.Context) ([]LocalServer, error) {
	if platformListeners != nil {
		known, _, err := platformListeners(ctx, 0, nil)
		servers := []LocalServer{}
		seen := map[LocalServer]bool{}
		for _, s := range known {
			if s.Address == "0.0.0.0" {
				s.Address = "127.0.0.1"
			}
			if s.Port >= 1024 && !seen[s] {
				servers = append(servers, s)
				seen[s] = true
			}
		}
		return servers, err
	}
	data, err := listeningSockets(ctx, "-c", "iperf3", "-iTCP")
	if err != nil {
		return nil, err
	}
	return localServers(data), nil
}

func localServers(data string) []LocalServer {
	servers := []LocalServer{}
	seen := make(map[LocalServer]bool)
	eachListener(data, func(name, endpoint string) {
		if name != "iperf3" {
			return
		}
		address, rawPort, err := net.SplitHostPort(endpoint)
		if err != nil {
			return
		}
		if address == "*" || address == "0.0.0.0" {
			address = "127.0.0.1"
		}
		ip, err := netip.ParseAddr(address)
		if err != nil || !ip.Is4() {
			return
		}
		port, err := strconv.Atoi(rawPort)
		if err != nil || port < 1024 || port > 65535 {
			return
		}
		server := LocalServer{address, port}
		if !seen[server] {
			seen[server] = true
			servers = append(servers, server)
		}
	})
	return servers
}

func parseListeners(data, address, port string) listenerState {
	found := noListener
	eachListener(data, func(name, endpoint string) {
		if found == iperfListener || (endpoint != address+":"+port && endpoint != "*:"+port && endpoint != "0.0.0.0:"+port) {
			return
		}
		if name == "iperf3" {
			found = iperfListener
		} else {
			found = otherListener
		}
	})
	return found
}

func eachListener(data string, visit func(string, string)) {
	var name string
	for line := range strings.SplitSeq(data, "\n") {
		switch {
		case strings.HasPrefix(line, "p"):
			name = ""
		case strings.HasPrefix(line, "c"):
			name = line[1:]
		case strings.HasPrefix(line, "n"):
			visit(name, line[1:])
		}
	}
}
