//go:build cgo && !ios

package network

import (
	"encoding/json"
	"math"
	"net/netip"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestRadioValues(t *testing.T) {
	if reading(0, 0, 0, 0, 0, 0, 0) != nil {
		t.Fatal("unavailable radio should have no sample")
	}
	r := reading(-45, -96, 36, 2, 4, 6, 1729)
	if r.SNR == nil || *r.SNR != 51 || r.Band != "5 GHz" || r.PHY != "802.11ax" || r.Width != 160 || r.TxRate != 1729 {
		t.Fatal(r)
	}
	b, err := json.Marshal(reading(-50, 0, 0, 99, 99, 99, math.NaN()))
	if err != nil || string(b) != `{"rssi":-50}` {
		t.Fatalf("missing fields: %s %v", b, err)
	}
}

func TestReadOnlyLocalInspection(t *testing.T) {
	if name := route(netip.MustParseAddr("127.0.0.1")); !strings.HasPrefix(name, "lo") {
		t.Fatalf("unexpected loopback route %q", name)
	}
	if data, err := json.Marshal(Inspect("", "")); err != nil {
		t.Fatal(err)
	} else {
		t.Logf("preview response, %d bytes", len(data))
	}
}

// Only communicate with the machine's own mDNSResponder. No LAN publication
// or browsing. Keep daemon-dependent checks separate from fixture tests.
func TestBonjourLocalOnly(t *testing.T) {
	if os.Getenv("WIFI_TEST_LOCAL_BONJOUR") != "1" {
		t.Skip("set WIFI_TEST_LOCAL_BONJOUR=1 for local-only Bonjour integration")
	}
	b, err := open(localOnly, Peer{})
	if err != nil {
		t.Fatal(err)
	}
	browser := &Browser{session{conn: b}}
	defer browser.Close()
	p, err := open(localOnly, Peer{Address: "192.0.2.1", Port: 15007})
	if err != nil {
		t.Fatal(err)
	}
	pub := &Publisher{session{conn: p}}
	defer pub.Close()
	wait := func(want bool) {
		t.Helper()
		deadline := time.Now().Add(4 * time.Second)
		for time.Now().Before(deadline) {
			if e := browser.Err(); e != nil {
				t.Fatal(e)
			}
			if e := pub.Err(); want && e != nil {
				t.Fatal(e)
			}
			var found bool
			for _, peer := range b.peers() {
				if peer.Address == "192.0.2.1" && peer.Port == 15007 && strings.HasPrefix(peer.Name, "WiFi Test ") {
					found = true
				}
			}
			if found == want {
				return
			}
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("local-only visibility did not become %v", want)
	}
	wait(true)
	pub.checkBinding(netip.MustParseAddr("192.0.2.1"), 100, nil)
	if pub.Err() == nil {
		t.Fatal("a lost address must withdraw the advertisement")
	}
	pub.Close()
	wait(false)
	var wg sync.WaitGroup
	for range 3 {
		wg.Go(func() { browser.Peers(); browser.Err(); browser.Close() })
	}
	wg.Wait()
	if len(browser.Peers()) != 0 {
		t.Fatal("peers retained after shutdown")
	}
}
