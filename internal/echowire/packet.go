// Package echowire describes the fixed-size test datagram used on host loopback.
package echowire

import (
	"crypto/rand"
	"encoding/binary"
)

const Port = 45299
const Size = 24

type Packet [Size]byte

// Each phase has a distinct random ID. Do not include addresses or credentials.
func New(direction string) Packet {
	var p Packet
	copy(p[:], "WTE1")
	switch direction {
	case "idle":
		p[4] = 'i'
	case "download":
		p[4] = 'd'
	case "upload":
		p[4] = 'u'
	}
	rand.Read(p[8:])
	return p
}

func (p Packet) WithSequence(index int) Packet {
	binary.BigEndian.PutUint16(p[6:8], uint16(index))
	return p
}

func Valid(p []byte) bool {
	return len(p) == Size && string(p[:4]) == "WTE1" && (p[4] == 'i' || p[4] == 'd' || p[4] == 'u') && p[5] == 0 && binary.BigEndian.Uint16(p[6:8]) < 30
}
