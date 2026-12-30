package network

import (
	"net/netip"
	"testing"
	"unsafe"
)

func TestWindowsRowLayout(t *testing.T) {
	var r interfaceRow
	if unsafe.Sizeof(r) != 1352 || unsafe.Offsetof(r.kind) != 1128 || unsafe.Offsetof(r.flags) != 1152 || unsafe.Offsetof(r.tx) != 1192 {
		t.Fatalf("incompatible MIB_IF_ROW2 layout %d %d %d %d", unsafe.Sizeof(r), unsafe.Offsetof(r.kind), unsafe.Offsetof(r.flags), unsafe.Offsetof(r.tx))
	}
	device := route(netip.MustParseAddr("127.0.0.1"))
	if device == "" || media(device).Path != "Local Self-Test" {
		t.Fatalf("loopback lookup: %q", device)
	}
}

func TestWindowsReadings(t *testing.T) {
	if w := windowsReading(-52, 44, 866700000); w == nil || w.RSSI != -52 || w.Channel != 44 || w.TxRate != 866.7 || w.Band != "" || w.SNR != nil {
		t.Fatal(w)
	}
	if w := windowsReading(-128, 234, ^uint64(0)); w != nil {
		t.Fatal("driver sentinel shown:", w)
	}
	if w := windowsReading(0, 0, 10000000); w == nil || w.RSSI != 0 || w.TxRate != 10 {
		t.Fatal(w)
	}
}
