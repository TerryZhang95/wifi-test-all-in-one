package network

import (
	"encoding/binary"
	"net"
	"net/netip"
	"syscall"
	"unsafe"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/winapi"
)

var (
	ipHelper = winapi.Library("iphlpapi.dll")
	wlan     = winapi.Library("wlanapi.dll")
)

// GetBestInterface only consults the local IPv4 forwarding table.
func route(dst netip.Addr) string {
	if ipHelper == nil || !dst.Is4() {
		return ""
	}
	best := ipHelper.NewProc("GetBestInterface")
	if best.Find() != nil {
		return ""
	}
	var index uint32
	rc, _, _ := best.Call(uintptr(binary.LittleEndian.Uint32(dst.AsSlice())), uintptr(unsafe.Pointer(&index)))
	if rc != 0 {
		return ""
	}
	device, err := net.InterfaceByIndex(int(index))
	if err != nil {
		return ""
	}
	return device.Name
}

// MIB_IF_ROW2 (netioapi.h). Keep full storage for the OS, including the
// unused metadata and statistics. Neither is copied into the test record.
type interfaceRow struct {
	luid      uint64
	index     uint32
	guid      syscall.GUID
	_         [2][257]uint16 // alias and description
	_         uint32
	_         [2][32]byte
	_         uint32
	kind      uint32
	_         [5]uint32
	flags     uint8
	status    uint32
	_         uint32
	connected uint32
	_         syscall.GUID
	_         uint32
	tx        uint64
	_         [19]uint64
}

func rowFor(index int) *interfaceRow {
	if ipHelper == nil {
		return nil
	}
	read := ipHelper.NewProc("GetIfEntry2")
	if read.Find() != nil {
		return nil
	}
	row := &interfaceRow{index: uint32(index)}
	rc, _, _ := read.Call(uintptr(unsafe.Pointer(row)))
	if rc != 0 || row.status != 1 {
		return nil
	}
	return row
}

func media(device string) Info {
	d, err := net.InterfaceByName(device)
	if err == nil {
		if row := rowFor(d.Index); row != nil {
			switch row.kind {
			case 71: // IF_TYPE_IEEE80211
				return Info{Path: "Wi-Fi", WiFi: wirelessReading(row)}
			case 6:
				// Virtual adapters also advertise Ethernet. Require HardwareInterface.
				if row.flags&1 != 0 {
					return Info{Path: "Ethernet"}
				}
			case 23, 131:
				return Info{Path: "Tunnel"}
			case 24:
				return Info{Path: "Local Self-Test"}
			}
		}
	}
	return Info{Path: "Unknown"}
}

func radio(device string) *WiFi {
	interfaces, _ := net.Interfaces()
	for _, d := range interfaces {
		if d.Flags&net.FlagUp == 0 || (device != "" && device != d.Name) {
			continue
		}
		if row := rowFor(d.Index); row != nil && row.kind == 71 {
			if w := wirelessReading(row); w != nil {
				return w
			}
		}
	}
	return nil
}

func wirelessReading(row *interfaceRow) *WiFi {
	if row.connected != 1 {
		return nil
	}
	rssi, ch := queryRadio(&row.guid)
	return windowsReading(rssi, ch, row.tx)
}

func windowsReading(rssi, channel int32, tx uint64) *WiFi {
	var w WiFi
	if rssi < 0 && rssi >= -127 {
		w.RSSI = int(rssi)
	}
	if channel > 0 && channel <= 233 {
		w.Channel = int(channel)
	}
	// MIB reports bits per second. Drivers may report an unknown sentinel.
	if tx > 0 && tx != ^uint64(0) {
		w.TxRate = float64(tx) / 1e6
	}
	if w == (WiFi{}) {
		return nil
	}
	return &w
}

// Query only RSSI and channel. Never request current_connection, profiles,
// nearby networks, SSID or BSSID. Policy and unsupported drivers may deny
// either value independently. The link rate can still be displayed.
func queryRadio(id *syscall.GUID) (int32, int32) {
	if wlan == nil {
		return 0, 0
	}
	open, closeHandle := wlan.NewProc("WlanOpenHandle"), wlan.NewProc("WlanCloseHandle")
	query, free := wlan.NewProc("WlanQueryInterface"), wlan.NewProc("WlanFreeMemory")
	if open.Find() != nil || closeHandle.Find() != nil || query.Find() != nil || free.Find() != nil {
		return 0, 0
	}
	var handle uintptr
	var version uint32
	rc, _, _ := open.Call(2, 0, uintptr(unsafe.Pointer(&version)), uintptr(unsafe.Pointer(&handle)))
	if rc != 0 {
		return 0, 0
	}
	defer closeHandle.Call(handle, 0)
	value := func(op uintptr) int32 {
		var size uint32
		var data *int32
		rc, _, _ := query.Call(handle, uintptr(unsafe.Pointer(id)), op, 0, uintptr(unsafe.Pointer(&size)), uintptr(unsafe.Pointer(&data)), 0)
		if rc != 0 || data == nil {
			return 0
		}
		defer free.Call(uintptr(unsafe.Pointer(data)))
		if size != 4 {
			return 0
		}
		return *data
	}
	return value(0x10000102), value(8)
}
