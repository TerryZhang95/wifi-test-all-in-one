//go:build libiperf && cgo

package main

// #include <stdlib.h>
import "C"

// The page URL is a session credential. Keep both callbacks on the private
// native bridge, never expose them to a WebView script or to a LAN listener.

//export WiFiRadioTarget
func WiFiRadioTarget(url *C.char) *C.char {
	mu.Lock()
	defer mu.Unlock()
	if current != nil && C.GoString(url) == page {
		if target := current.RadioTarget(); target != "" {
			return C.CString(target)
		}
	}
	return nil
}

//export WiFiRadio
func WiFiRadio(url, target *C.char, rssi, frequency, tx, rx C.int) {
	mu.Lock()
	defer mu.Unlock()
	if current != nil && C.GoString(url) == page {
		current.ObserveRadio(C.GoString(target), int(rssi), int(frequency), int(tx), int(rx))
	}
}
