package iperf

import (
	"encoding/binary"
	"os"
	"slices"
	"testing"
)

func TestWindowsTCPTable(t *testing.T) {
	var b [52]byte
	binary.LittleEndian.PutUint32(b[:], 2)
	copy(b[8:12], []byte{192, 168, 1, 10})
	binary.BigEndian.PutUint16(b[12:], 5201)
	binary.LittleEndian.PutUint32(b[24:], 777)
	binary.BigEndian.PutUint16(b[36:], 5202)
	binary.LittleEndian.PutUint32(b[48:], 778)
	owners := map[uint32]bool{777: true}
	known, others, err := parseWindowsTCP(b[:], 0, owners)
	if err != nil || !slices.Equal(known, []LocalServer{{"192.168.1.10", 5201}}) || !slices.Equal(others, []LocalServer{{"0.0.0.0", 5202}}) {
		t.Fatalf("TCP table decode: %v %v %v", known, others, err)
	}
	known, others, err = parseWindowsTCP(b[:], 778, owners)
	if err != nil || len(known) != 0 || len(others) != 1 {
		t.Fatal("wrong process filter")
	}
	for _, n := range []int{0, 3, 4, 27, 28, 51} {
		if _, _, err := parseWindowsTCP(b[:n], 0, owners); err == nil {
			t.Fatalf("accepted truncated table of size %d", n)
		}
	}
}

func TestWindowsListenerProcess(t *testing.T) {
	ep := endpoint(t)
	ln := bind(t, ep.Port)
	defer ln.Close()
	if state := inspectListener(t.Context(), ep, os.Getpid()); state != otherListener {
		t.Fatal(state)
	}
	if state := inspectListener(t.Context(), ep, os.Getpid()+1); state != noListener {
		t.Fatal(state)
	}
}
