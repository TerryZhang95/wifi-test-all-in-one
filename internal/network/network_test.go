package network

import (
	"net/netip"
	"slices"
	"testing"
)

func TestLocalAndUnknownTargets(t *testing.T) {
	if got := Inspect("127.0.0.1", ""); got.Path != "Local Self-Test" || got.WiFi != nil {
		t.Fatal(got)
	}
	for _, address := range []string{"example.org", "::1", "-inet", "bad target"} {
		if got := Inspect(address, ""); got.Path != "Unknown" || got.WiFi != nil {
			t.Fatal(got)
		}
	}
}

func TestPathUsesActualSource(t *testing.T) {
	local := []link{{1, "en0", netip.MustParsePrefix("192.168.10.1/24")}, {2, "en1", netip.MustParsePrefix("192.168.11.1/24")}}
	classify := func(name string) Info {
		switch name {
		case "en0":
			return Info{Path: "Wi-Fi", WiFi: &WiFi{RSSI: -50}}
		case "en1":
			return Info{Path: "Ethernet"}
		default:
			return Info{Path: "Unknown"}
		}
	}
	for _, tc := range []struct {
		device, source, path string
		changed              bool
	}{
		{"en0", "", "Wi-Fi", false},
		{"", "192.168.10.1", "Wi-Fi", false},
		{"en1", "192.168.11.1", "Ethernet", false},
		{"utun2", "", "Tunnel", false},
		{"bridge0", "", "Unknown", false},
		{"en1", "192.168.10.1", "Unknown", true},
		{"en0", "192.168.42.1", "Unknown", true},
	} {
		info := pathFor(tc.device, tc.source, local, classify)
		if info.Path != tc.path || info.PathChanged != tc.changed || (info.WiFi != nil) != (tc.path == "Wi-Fi") {
			t.Errorf("%v got %+v", tc, info)
		}
	}
}

func TestOnlyDirectRemoteEndpointsOnAnnouncingInterface(t *testing.T) {
	local := []link{{1, "en0", netip.MustParsePrefix("192.168.1.1/24")}, {2, "en1", netip.MustParsePrefix("192.168.2.1/24")}}
	a := Peer{"A", "192.168.1.2", 5201}
	b := Peer{"B", "192.168.2.6", 5201}
	items := []announcement{
		{b, 2}, {a, 1}, {a, 1},
		{Peer{"Alias", a.Address, a.Port}, 1},
		{Peer{"Self", "192.168.1.1", 5201}, 1},
		{Peer{"Remote", "192.168.1.3", 5201}, 2},
		{Peer{"Gateway", "192.168.3.2", 5201}, 1},
		{Peer{"Broadcast", "192.168.1.255", 5201}, 1},
		{Peer{"Network", "192.168.1.0", 5201}, 1},
		{Peer{"Local", "127.0.0.1", 5201}, 1},
		{Peer{"Port", "192.168.1.4", 80}, 1},
		{Peer{"\u202e", "192.168.1.6", 5201}, 1},
	}
	if got := visible(items, local); !slices.Equal(got, []Peer{a, b}) {
		t.Fatalf("unexpected peers: %+v", got)
	}
	if got := visible(items, local[:1]); !slices.Equal(got, []Peer{a}) {
		t.Fatalf("stale peer retained: %+v", got)
	}
}

func TestNoLoopbackPublication(t *testing.T) {
	if _, err := Publish("127.0.0.1", 5201); err == nil {
		t.Fatal("advertising loopback")
	}
}
