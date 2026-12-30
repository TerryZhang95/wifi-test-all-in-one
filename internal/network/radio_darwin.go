//go:build cgo && !ios

package network

/*
#cgo LDFLAGS: -framework Foundation -framework CoreWLAN -framework SystemConfiguration -framework CoreFoundation
#include <stdlib.h>
#include "radio.h"
*/
import "C"

import (
	"context"
	"math"
	"net/netip"
	"os/exec"
	"strings"
	"time"
	"unsafe"
)

// Use a numeric, read-only route lookup. No DNS, ping or connection probe.
func route(dst netip.Addr) string {
	ctx, cancel := context.WithTimeout(context.Background(), 400*time.Millisecond)
	defer cancel()
	out, err := exec.CommandContext(ctx, "/sbin/route", "-n", "get", "-inet", dst.String()).Output()
	if err == nil {
		for _, line := range strings.Split(string(out), "\n") {
			if fields := strings.Fields(line); len(fields) == 2 && fields[0] == "interface:" {
				return fields[1]
			}
		}
	}
	return ""
}

func media(device string) Info {
	name := C.CString(device)
	defer C.free(unsafe.Pointer(name))
	switch C.interfaceKind(name) {
	case C.WIFI:
		return Info{Path: "Wi-Fi", WiFi: radio(device)}
	case C.ETHERNET:
		return Info{Path: "Ethernet"}
	default:
		return Info{Path: "Unknown"}
	}
}

func radio(device string) *WiFi {
	name := C.CString(device)
	defer C.free(unsafe.Pointer(name))
	r := C.readRadio(name)
	return reading(int(r.rssi), int(r.noise), int(r.channel), int(r.band), int(r.width), int(r.phy), float64(r.rate))
}

// CoreWLAN uses zero when a reading isn't available. Unknown enum values
// from a newer SDK are omitted instead of being rendered as a known mode.
func reading(rssi, noise, channel, band, width, phy int, rate float64) *WiFi {
	w := WiFi{
		RSSI: rssi, Noise: noise, Channel: channel,
		Band:  map[int]string{1: "2.4 GHz", 2: "5 GHz", 3: "6 GHz"}[band],
		Width: map[int]int{1: 20, 2: 40, 3: 80, 4: 160}[width],
		PHY:   map[int]string{1: "802.11a", 2: "802.11b", 3: "802.11g", 4: "802.11n", 5: "802.11ac", 6: "802.11ax", 7: "802.11be"}[phy],
	}
	if rate > 0 && !math.IsInf(rate, 0) {
		w.TxRate = rate
	}
	if rssi != 0 && noise != 0 {
		snr := rssi - noise
		w.SNR = &snr
	}
	if w == (WiFi{}) {
		return nil
	}
	return &w
}
