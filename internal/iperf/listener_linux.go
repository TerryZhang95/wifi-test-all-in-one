//go:build linux && !android

package iperf

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"io"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func linuxListeners(parent context.Context, pid int, target *Spec) ([]LocalServer, []LocalServer, error) {
	ctx, cancel := context.WithTimeout(parent, time.Second)
	defer cancel()
	return procListeners(ctx, "/proc", pid, target)
}

// Match listening socket inodes with process descriptors. Only the owned
// child needs inspection during startup. For discovery, only inspect the
// descriptors of iPerf3 processes. No command lines or PIDs leave the host.
func procListeners(ctx context.Context, root string, pid int, target *Spec) (known, others []LocalServer, err error) {
	sockets := map[string]LocalServer{}
	for _, table := range []string{"tcp", "tcp6"} {
		f, err := os.Open(filepath.Join(root, "net", table))
		if table == "tcp6" && errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		err = readTCPListeners(ctx, f, target, sockets)
		f.Close()
		if err != nil {
			return nil, nil, err
		}
	}
	if len(sockets) == 0 {
		return nil, nil, nil
	}

	pids := []string{strconv.Itoa(pid)}
	if pid == 0 {
		entries, err := os.ReadDir(root)
		if err != nil {
			return nil, nil, err
		}
		pids = nil
		for _, e := range entries {
			if _, err := strconv.ParseUint(e.Name(), 10, 32); err == nil {
				pids = append(pids, e.Name())
			}
		}
	}
	for _, name := range pids {
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
		dir := filepath.Join(root, name)
		exe, err := os.Readlink(filepath.Join(dir, "exe"))
		if err != nil {
			continue
		}
		iperf := linuxIperfProcess(dir, exe)
		if !iperf && target == nil {
			continue
		}
		fds := filepath.Join(dir, "fd")
		files, err := os.ReadDir(fds)
		if err != nil {
			continue
		}
		for _, f := range files {
			if err := ctx.Err(); err != nil {
				return nil, nil, err
			}
			socket, err := os.Readlink(filepath.Join(fds, f.Name()))
			s, found := sockets[socket]
			if err != nil || !found {
				continue
			}
			if iperf {
				known = append(known, s)
			} else {
				others = append(others, s)
			}
			delete(sockets, socket)
		}
		if len(sockets) == 0 {
			break
		}
	}
	if target != nil && pid == 0 && len(known)+len(others) == 0 {
		// A different user's descriptors may be hidden. Let the actual
		// client handshake decide instead of claiming the port is closed.
		return nil, nil, errors.New("listener owner unavailable")
	}
	return known, others, nil
}

// Under binfmt_misc, exe identifies the QEMU interpreter. Restrict the
// comm fallback to those interpreters rather than trusting arbitrary names.
func linuxIperfProcess(dir, exe string) bool {
	switch filepath.Base(exe) {
	case "iperf3":
		return true
	case "qemu-x86_64", "qemu-aarch64":
		name, err := os.ReadFile(filepath.Join(dir, "comm"))
		return err == nil && string(name) == "iperf3\n"
	}
	return false
}

func readTCPListeners(ctx context.Context, r io.Reader, target *Spec, sockets map[string]LocalServer) error {
	rows := bufio.NewScanner(r)
	if !rows.Scan() || !strings.Contains(rows.Text(), "local_address") {
		return errors.New("invalid TCP table")
	}
	for rows.Scan() {
		if err := ctx.Err(); err != nil {
			return err
		}
		fields := strings.Fields(rows.Text())
		if len(fields) < 10 || fields[3] != "0A" { // TCP_LISTEN
			continue
		}
		host, service, _ := strings.Cut(fields[1], ":")
		port, err := strconv.ParseUint(service, 16, 16)
		if err != nil || port == 0 || (target != nil && int(port) != target.Port) {
			continue
		}
		// tcp6 stores IPv4-mapped addresses as four native-endian words.
		// A wildcard IPv6 socket may be v6-only. Avoid advertising it as
		// IPv4 or rejecting a possible dual-stack listener before handshake.
		if len(host) == 32 {
			if host == "00000000000000000000000000000000" && target != nil && len(sockets) == 0 {
				return errors.New("IPv6 wildcard listener")
			}
			if !strings.HasPrefix(host, "0000000000000000FFFF0000") {
				continue
			}
			host = host[24:]
		}
		raw, err := strconv.ParseUint(host, 16, 32)
		if err != nil || len(host) != 8 {
			continue
		}
		var ip [4]byte
		binary.NativeEndian.PutUint32(ip[:], uint32(raw))
		addr := netip.AddrFrom4(ip)
		if target == nil || addr.IsUnspecified() || addr.String() == target.Address {
			sockets["socket:["+fields[9]+"]"] = LocalServer{addr.String(), int(port)}
		}
	}
	return rows.Err()
}
