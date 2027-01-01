// Package network inspects the local network path and provides opt-in Bonjour
// discovery. An advertisement is a hint, never permission to start a test.
package network

import (
	"net"
	"net/netip"
	"strings"
)

type WiFi struct {
	Source    string  `json:"source,omitempty"`
	Frequency int     `json:"frequency,omitempty"`
	RxRate    float64 `json:"rxRate,omitempty"`
	RSSI      int     `json:"rssi,omitempty"`
	Noise     int     `json:"noise,omitempty"`
	SNR       *int    `json:"snr,omitempty"`
	Channel   int     `json:"channel,omitempty"`
	Band      string  `json:"band,omitempty"`
	Width     int     `json:"width,omitempty"`
	PHY       string  `json:"phy,omitempty"`
	TxRate    float64 `json:"txRate,omitempty"`
}

type Info struct {
	Path        string `json:"path"`
	WiFi        *WiFi  `json:"wifi,omitempty"`
	PathChanged bool   `json:"pathChanged,omitempty"`
}

type link struct {
	index  int
	name   string
	prefix netip.Prefix
}

func links() []link {
	var out []link
	interfaces, _ := net.Interfaces()
	for _, iface := range interfaces {
		if iface.Flags&net.FlagUp == 0 {
			continue
		}
		addrs, _ := iface.Addrs()
		for _, a := range addrs {
			p, err := netip.ParsePrefix(a.String())
			if err == nil && p.Addr().Is4() {
				out = append(out, link{iface.Index, iface.Name, p})
			}
		}
	}
	return out
}

func owner(addr netip.Addr, local []link) link {
	for _, l := range local {
		if l.prefix.Addr() == addr {
			return l
		}
	}
	return link{}
}

// Inspect does not connect to the target. Before a connection the path is an
// estimate. After connect, cross-check it with the source reported by iPerf3.
func Inspect(target, source string) Info {
	if target == "" {
		// Offer the radio readout before target selection without claiming
		// that this is the interface a future test will use.
		return Info{Path: "Unknown", WiFi: radio("")}
	}
	dst, err := netip.ParseAddr(target)
	if err != nil || !dst.Is4() {
		return Info{Path: "Unknown"}
	}
	if dst.IsLoopback() {
		return Info{Path: "Local Self-Test"}
	}
	local := links()
	if owner(dst, local).index != 0 {
		return Info{Path: "Local Self-Test"}
	}
	return pathFor(route(dst), source, local, media)
}

func pathFor(device, source string, local []link, classify func(string) Info) Info {
	if source != "" {
		addr, _ := netip.ParseAddr(source)
		actual := owner(addr, local).name
		if actual == "" || (device != "" && device != actual) {
			return Info{Path: "Unknown", PathChanged: true}
		}
		device = actual
	}
	switch {
	case device == "":
		return Info{Path: "Unknown"}
	case strings.HasPrefix(device, "lo"):
		return Info{Path: "Local Self-Test"}
	case strings.HasPrefix(device, "utun"), strings.HasPrefix(device, "tun"),
		strings.HasPrefix(device, "ipsec"), strings.HasPrefix(device, "ppp"):
		return Info{Path: "Tunnel"}
	}
	return classify(device)
}
