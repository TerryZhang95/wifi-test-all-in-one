//go:build !darwin || !cgo || ios

package network

import "errors"

type connection struct{}

func open(uint32, Peer) (*connection, error) {
	return nil, errors.New("Bonjour is unavailable on this build. Enter an address manually.")
}
func (*connection) close()                {}
func (*connection) err() error            { return nil }
func (*connection) peers() []announcement { return nil }
