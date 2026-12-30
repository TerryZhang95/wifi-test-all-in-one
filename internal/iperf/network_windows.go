package iperf

import (
	"context"
	"encoding/binary"
	"errors"
	"net/netip"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/winapi"
)

func init() {
	platformListeners = windowsListeners
	platformPing = windowsPing
	startChild = startWindowsChild
}

var helper = winapi.Library("iphlpapi.dll")

func windowsListeners(ctx context.Context, pid int, _ *Spec) ([]LocalServer, []LocalServer, error) {
	lib := helper
	if lib == nil {
		return nil, nil, errors.New("IP Helper unavailable")
	}
	table := lib.NewProc("GetExtendedTcpTable")
	if err := table.Find(); err != nil {
		return nil, nil, err
	}
	var buf []byte
	var size uint32 = 4096
	for attempt := 0; ; attempt++ {
		if attempt >= 5 {
			return nil, nil, errors.New("TCP table changed repeatedly")
		}
		if err := ctx.Err(); err != nil {
			return nil, nil, err
		}
		if size < 4 || size > 16<<20 {
			return nil, nil, errors.New("invalid TCP table size")
		}
		buf = make([]byte, size)
		// AF_INET, TCP_TABLE_OWNER_PID_LISTENER. No active probe or remote endpoints.
		code, _, _ := table.Call(uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)), 0, 2, 3, 0)
		if code == 0 {
			break
		}
		if syscall.Errno(code) != syscall.ERROR_INSUFFICIENT_BUFFER {
			return nil, nil, syscall.Errno(code)
		}
	}
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return nil, nil, err
	}
	defer syscall.CloseHandle(snap)
	var entry syscall.ProcessEntry32
	entry.Size = uint32(unsafe.Sizeof(entry))
	owners := map[uint32]bool{}
	for err = syscall.Process32First(snap, &entry); err == nil; err = syscall.Process32Next(snap, &entry) {
		if strings.EqualFold(syscall.UTF16ToString(entry.ExeFile[:]), "iperf3.exe") {
			owners[entry.ProcessID] = true
		}
	}
	if err != syscall.ERROR_NO_MORE_FILES {
		return nil, nil, err
	}
	return parseWindowsTCP(buf, pid, owners)
}

func parseWindowsTCP(buf []byte, pid int, owners map[uint32]bool) (known, others []LocalServer, err error) {
	// MIB_TCPTABLE_OWNER_PID starts with a DWORD count and 24-byte rows.
	const rowSize = 24
	if len(buf) < 4 || uint64(binary.LittleEndian.Uint32(buf))*rowSize > uint64(len(buf)-4) {
		return nil, nil, errors.New("truncated TCP table")
	}
	for i := 0; i < int(binary.LittleEndian.Uint32(buf)); i++ {
		row := buf[4+i*rowSize:]
		owner := binary.LittleEndian.Uint32(row[20:])
		if pid != 0 && int(owner) != pid {
			continue
		}
		address := netip.AddrFrom4([4]byte(row[4:8]))
		s := LocalServer{address.String(), int(binary.BigEndian.Uint16(row[8:]))}
		if owners[owner] {
			known = append(known, s)
		} else {
			others = append(others, s)
		}
	}
	return
}

func windowsPing(ctx context.Context, target, source string, count int) latency {
	dst, e1 := netip.ParseAddr(target)
	src, e2 := netip.ParseAddr(source)
	if e1 != nil || e2 != nil || !src.Is4() || !dst.Is4() || count <= 0 {
		return latency{}
	}
	lib := helper
	if lib == nil {
		return latency{}
	}
	create, send, closeHandle := lib.NewProc("IcmpCreateFile"), lib.NewProc("IcmpSendEcho2Ex"), lib.NewProc("IcmpCloseHandle")
	if create.Find() != nil || send.Find() != nil || closeHandle.Find() != nil {
		return latency{}
	}
	handle, _, _ := create.Call()
	if handle == 0 || handle == ^uintptr(0) {
		return latency{}
	}
	defer closeHandle.Call(handle)
	srcIP := uintptr(binary.LittleEndian.Uint32(src.AsSlice()))
	dstIP := uintptr(binary.LittleEndian.Uint32(dst.AsSlice()))
	var samples []float64
	var request [32]byte
	started := time.Now()
	for i := 0; i < count; i++ {
		if ctx.Err() != nil {
			break
		}
		var reply [32]uint32
		n, _, _ := send.Call(handle, 0, 0, 0, srcIP, dstIP, uintptr(unsafe.Pointer(&request[0])), uintptr(len(request)), 0, uintptr(unsafe.Pointer(&reply[0])), unsafe.Sizeof(reply), 900)
		// ICMP_ECHO_REPLY starts with IPv4, status and unsigned milliseconds.
		if n > 0 && reply[0] == uint32(dstIP) && reply[1] == 0 {
			samples = append(samples, float64(reply[2]))
		}
		if i+1 < count {
			select {
			case <-ctx.Done():
				return summarizePing(samples, count)
			case <-time.After(time.Until(started.Add(time.Duration(i+1) * time.Second))):
			}
		}
	}
	return summarizePing(samples, count)
}
