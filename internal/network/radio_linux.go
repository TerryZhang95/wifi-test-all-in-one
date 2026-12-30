//go:build linux && !android

package network

import (
	"context"
	"math"
	"net"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

func radio(device string) *WiFi {
	ctx, cancel := context.WithTimeout(context.Background(), 350*time.Millisecond)
	defer cancel()
	ifaces, _ := net.Interfaces()
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || (device != "" && iface.Name != device) || linuxPath(linuxNet, iface.Name) != "Wi-Fi" {
			continue
		}
		if w := linuxReading(ctx, iface.Name, "/proc/net/wireless", "/usr/sbin/iw", "/sbin/iw", "/usr/bin/iw", "/bin/iw"); w != nil {
			return w
		}
		if ctx.Err() != nil {
			break
		}
	}
	return nil
}

func linuxReading(ctx context.Context, device, wireless string, paths ...string) *WiFi {
	for _, path := range paths {
		if _, err := os.Stat(path); err != nil {
			continue
		}
		// Read only the current link. Never scan, log tool output, or copy
		// identifiers into a sample. A disconnected link has no reading.
		cmd := exec.CommandContext(ctx, path, "dev", device, "link")
		cmd.Env = []string{"LC_ALL=C"}
		out, err := cmd.Output()
		if err == nil {
			return parseIW(string(out))
		}
		break
	}
	// Legacy wireless extensions can expose signal even without iw or
	// permission to query nl80211. Quality percentages are not dBm.
	data, err := os.ReadFile(wireless)
	if err != nil {
		return nil
	}
	return parseWireless(string(data), device)
}

func parseWireless(data, device string) *WiFi {
	for line := range strings.SplitSeq(data, "\n") {
		name, rest, ok := strings.Cut(line, ":")
		if !ok || strings.TrimSpace(name) != device {
			continue
		}
		fields := strings.Fields(rest)
		if len(fields) >= 3 {
			if level, err := strconv.Atoi(strings.TrimSuffix(fields[2], ".")); err == nil && level >= -127 && level < 0 {
				return &WiFi{RSSI: level}
			}
		}
	}
	return nil
}

func parseIW(out string) *WiFi {
	if !strings.HasPrefix(out, "Connected to ") {
		return nil
	}
	var w WiFi
	for line := range strings.SplitSeq(out, "\n") {
		key, raw, ok := strings.Cut(strings.TrimSpace(line), ":")
		if !ok {
			continue
		}
		value := strings.Fields(raw)
		if len(value) == 0 {
			continue
		}
		switch key {
		case "signal":
			if level, err := strconv.Atoi(value[0]); err == nil && level >= -127 && level < 0 && len(value) == 2 && value[1] == "dBm" {
				w.RSSI = level
			}
		case "freq":
			f, err := strconv.ParseFloat(value[0], 64)
			if err == nil && f >= 2412 && f <= 7115 && f == math.Trunc(f) {
				w.Channel, w.Band = channelForMHz(int(f))
			}
		case "tx bitrate":
			rate, err := strconv.ParseFloat(value[0], 64)
			if err != nil || !(rate > 0) || math.IsInf(rate, 0) || len(value) < 2 || value[1] != "MBit/s" {
				continue
			}
			w.TxRate = rate
			for _, field := range value[2:] {
				switch field {
				case "20MHz", "40MHz", "80MHz", "160MHz", "320MHz":
					w.Width, _ = strconv.Atoi(strings.TrimSuffix(field, "MHz"))
				}
			}
		}
	}
	if w == (WiFi{}) {
		return nil
	}
	return &w
}

func channelForMHz(freq int) (int, string) {
	switch {
	case freq == 2484:
		return 14, "2.4 GHz"
	case freq >= 2412 && freq <= 2472 && (freq-2407)%5 == 0:
		return (freq - 2407) / 5, "2.4 GHz"
	case freq >= 5005 && freq <= 5895 && freq%5 == 0:
		return (freq - 5000) / 5, "5 GHz"
	case freq == 5935:
		return 2, "6 GHz"
	case freq >= 5955 && freq <= 7115 && freq%5 == 0:
		return (freq - 5950) / 5, "6 GHz"
	}
	return 0, ""
}
