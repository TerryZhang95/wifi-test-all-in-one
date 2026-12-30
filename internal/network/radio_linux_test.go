//go:build linux && !android

package network

import (
	"context"
	"encoding/json"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLinuxRoute(t *testing.T) {
	if got := route(netip.MustParseAddr("127.0.0.1")); got != "lo" {
		t.Fatalf("loopback route: %q", got)
	}
	if got := route(netip.MustParseAddr("::1")); got != "" {
		t.Fatal(got)
	}
}

func TestLinuxInterfaceTypes(t *testing.T) {
	root := t.TempDir()
	for _, tc := range []struct{ name, kind, marker, want string }{
		{"eth0", "1", "device", "Ethernet"},
		{"veth0", "1", "", "Unknown"},
		{"br0", "1", "", "Unknown"},
		{"lo", "772", "", "Local Self-Test"},
		{"wg0", "65534", "", "Tunnel"},
		{"vpn", "1", "tun_flags", "Tunnel"},
		{"gre0", "778", "", "Tunnel"},
		{"wifi", "1", "wireless", "Wi-Fi"},
		{"wlp2s0", "1", "phy80211", "Wi-Fi"},
	} {
		dir := filepath.Join(root, tc.name)
		if err := os.MkdirAll(filepath.Join(dir, tc.marker), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "type"), []byte(tc.kind+"\n"), 0600); err != nil {
			t.Fatal(err)
		}
		if got := linuxPath(root, tc.name); got != tc.want {
			t.Errorf("%s: got %s, want %s", tc.name, got, tc.want)
		}
	}
	if linuxPath(root, "missing") != "Unknown" || linuxPath(root, "../eth0") != "Unknown" {
		t.Fatal("missing interface attributed")
	}
}

func TestLinuxIW(t *testing.T) {
	const link = `Connected to 02:00:00:00:00:01 (on wlan0)
	SSID: sample signal: -12 dBm
	freq: 5180.0
	signal: -58 dBm
	rx bitrate: 54.0 MBit/s
	tx bitrate: 1200.9 MBit/s 80MHz HE-MCS 11 HE-NSS 2
`
	w := parseIW(link)
	if w == nil || *w != (WiFi{Channel: 36, Band: "5 GHz", RSSI: -58, TxRate: 1200.9, Width: 80}) {
		t.Fatal(w)
	}
	if data, err := json.Marshal(w); err != nil || strings.Contains(string(data), "sample") || strings.Contains(string(data), "02:00") {
		t.Fatalf("unexpected radio fields: %s, %v", data, err)
	}
	for _, bad := range []string{
		"Not connected.\n", "signal: -55 dBm", "Connected to sample\nsignal: -256 dBm\ntx bitrate: +Inf MBit/s\nfreq: 0",
		"Connected to sample\nsignal: 95 %\ntx bitrate: NaN MBit/s\nrx bitrate: 54 MBit/s",
	} {
		if w := parseIW(bad); w != nil {
			t.Fatalf("invalid data produced %+v", w)
		}
	}
	for freq, ch := range map[int]int{2412: 1, 2484: 14, 5180: 36, 5805: 161, 5935: 2, 5955: 1, 7115: 233, 2473: 0, 0: 0} {
		if got, _ := channelForMHz(freq); got != ch {
			t.Fatal(freq, got)
		}
	}
}

func TestLinuxWirelessFallback(t *testing.T) {
	const data = `Inter-| sta-|   Quality
 face | tus | link level noise
wlan1: 0000 70. -44. -256
wlan0: 0000 60. -54. -256
wlan2: 0000 70. 99. -256
wlan3: 0000 00. -256. -256`
	dir := t.TempDir()
	file := filepath.Join(dir, "wireless")
	if err := os.WriteFile(file, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	tool := filepath.Join(dir, "iw")
	// Missing tool, denied execution, and an unsuccessful query.
	for _, mode := range []os.FileMode{0, 0600, 0700} {
		if mode != 0 {
			if err := os.WriteFile(tool, []byte("#!/bin/sh\nexit 1\n"), 0600); err != nil {
				t.Fatal(err)
			}
			if err := os.Chmod(tool, mode); err != nil {
				t.Fatal(err)
			}
		}
		ctx, cancel := context.WithTimeout(t.Context(), time.Second)
		w := linuxReading(ctx, "wlan0", file, tool)
		cancel()
		if w == nil || *w != (WiFi{RSSI: -54}) {
			t.Fatal(mode, w)
		}
	}
	for _, device := range []string{"wlan2", "wlan3", "wlan4"} {
		if w := parseWireless(data, device); w != nil {
			t.Fatal(w)
		}
	}
	if w := linuxReading(t.Context(), "wlan0", filepath.Join(dir, "missing")); w != nil {
		t.Fatal(w)
	}
}
