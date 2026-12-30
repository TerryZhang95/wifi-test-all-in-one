//go:build cgo && !ios

package network

/*
#include <stdlib.h>
#include "bonjour.h"
*/
import "C"

import (
	"crypto/rand"
	"errors"
	"net/netip"
	"unsafe"
)

type connection struct{ ref *C.Bonjour }

const localOnly = uint32(C.kDNSServiceInterfaceIndexLocalOnly)

func open(index uint32, peer Peer) (*connection, error) {
	var ip [4]byte
	if peer.Port != 0 {
		ip = netip.MustParseAddr(peer.Address).As4()
	}
	// The alias changes on each new session. Do not use the owner's name.
	name := C.CString("WiFi Test " + rand.Text()[:6])
	defer C.free(unsafe.Pointer(name))
	var code C.int
	ref := C.startBonjour(C.uint32_t(index), name, (*C.uint8_t)(&ip[0]), C.uint16_t(peer.Port), &code)
	if ref == nil {
		return nil, bonjourError(code)
	}
	return &connection{ref}, nil
}

func bonjourError(code C.int) error {
	switch code {
	case 0:
		return nil
	case C.kDNSServiceErr_PolicyDenied, C.kDNSServiceErr_NoAuth:
		return errors.New("Allow local network access in System Settings to use Bonjour.")
	default:
		return errors.New("Bonjour is unavailable. Check local network access or enter an address manually.")
	}
}

func (c *connection) err() error { return bonjourError(C.readBonjour(c.ref, nil)) }
func (c *connection) close()     { C.stopBonjour(c.ref) }
func (c *connection) peers() []announcement {
	var items [C.MAX_PEERS]C.Entry
	if C.readBonjour(c.ref, &items[0]) != 0 {
		return nil
	}
	var out []announcement
	for _, e := range items {
		if e.port == 0 {
			continue
		}
		addr := netip.AddrFrom4([4]byte{byte(e.ip[0]), byte(e.ip[1]), byte(e.ip[2]), byte(e.ip[3])})
		out = append(out, announcement{Peer{C.GoString(&e.name[0]), addr.String(), int(e.port)}, int(e.index)})
	}
	return out
}
