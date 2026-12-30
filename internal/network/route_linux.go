//go:build linux && !android

package network

import (
	"encoding/binary"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

// Ask the kernel for the actual outgoing interface, including policy routes
// and tunnels. A single RTM_GETROUTE lookup sends no packets to the peer.
func route(dst netip.Addr) string {
	if !dst.Is4() {
		return ""
	}
	fd, err := syscall.Socket(syscall.AF_NETLINK, syscall.SOCK_RAW|syscall.SOCK_CLOEXEC, syscall.NETLINK_ROUTE)
	if err != nil {
		return ""
	}
	defer syscall.Close(fd)
	timeout := syscall.Timeval{Usec: 250000}
	if syscall.SetsockoptTimeval(fd, syscall.SOL_SOCKET, syscall.SO_RCVTIMEO, &timeout) != nil {
		return ""
	}

	const attr = syscall.NLMSG_HDRLEN + syscall.SizeofRtMsg
	var request [attr + syscall.SizeofRtAttr + 4]byte
	order := binary.NativeEndian
	order.PutUint32(request[:4], uint32(len(request)))
	order.PutUint16(request[4:6], syscall.RTM_GETROUTE)
	order.PutUint16(request[6:8], syscall.NLM_F_REQUEST)
	request[syscall.NLMSG_HDRLEN] = syscall.AF_INET
	request[syscall.NLMSG_HDRLEN+1] = 32
	order.PutUint16(request[attr:], syscall.SizeofRtAttr+4)
	order.PutUint16(request[attr+2:], syscall.RTA_DST)
	copy(request[attr+syscall.SizeofRtAttr:], dst.AsSlice())
	kernel := &syscall.SockaddrNetlink{Family: syscall.AF_NETLINK}
	if syscall.Sendto(fd, request[:], syscall.MSG_DONTWAIT, kernel) != nil {
		return ""
	}
	var reply [8192]byte
	n, from, err := syscall.Recvfrom(fd, reply[:], 0)
	sender, ok := from.(*syscall.SockaddrNetlink)
	if err != nil || !ok || sender.Pid != 0 {
		return ""
	}
	messages, err := syscall.ParseNetlinkMessage(reply[:n])
	if err != nil || len(messages) != 1 || messages[0].Header.Type != syscall.RTM_NEWROUTE || len(messages[0].Data) < syscall.SizeofRtMsg {
		return ""
	}
	attrs, err := syscall.ParseNetlinkRouteAttr(&messages[0])
	if err != nil {
		return ""
	}
	for _, a := range attrs {
		if a.Attr.Type == syscall.RTA_OIF && len(a.Value) == 4 {
			if iface, err := net.InterfaceByIndex(int(order.Uint32(a.Value))); err == nil {
				return iface.Name
			}
		}
	}
	return ""
}

const linuxNet = "/sys/class/net"

func media(device string) Info {
	n := Info{Path: linuxPath(linuxNet, device)}
	if n.Path == "Wi-Fi" {
		n.WiFi = radio(device)
	}
	return n
}

// Linux exposes both physical and virtual NICs as ARPHRD_ETHER. Require a
// hardware device for Ethernet and check for a wireless radio first.
func linuxPath(root, name string) string {
	if !filepath.IsLocal(name) || name == "." || strings.Contains(name, "/") {
		return "Unknown"
	}
	dir := filepath.Join(root, name)
	has := func(file string) bool {
		_, err := os.Stat(filepath.Join(dir, file))
		return err == nil
	}
	kind, _ := os.ReadFile(filepath.Join(dir, "type"))
	if has("phy80211") || has("wireless") {
		return "Wi-Fi"
	}
	if has("tun_flags") {
		return "Tunnel"
	}
	switch strings.TrimSpace(string(kind)) {
	case "772":
		return "Local Self-Test"
	case "512", "768", "769", "776", "778", "823": // PPP, IP tunnel, SIT, GRE
		return "Tunnel"
	case "65534": // ARPHRD_NONE includes WireGuard and other virtual links.
		if strings.HasPrefix(name, "wg") || strings.HasPrefix(name, "tailscale") {
			return "Tunnel"
		}
	case "1":
		if has("device") {
			return "Ethernet"
		}
	}
	return "Unknown"
}
