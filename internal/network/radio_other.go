//go:build (!darwin || !cgo || ios) && !windows && (!linux || android)

package network

import "net/netip"

func route(netip.Addr) string { return "" }
func media(string) Info       { return Info{Path: "Unknown"} }
func radio(string) *WiFi      { return nil }
