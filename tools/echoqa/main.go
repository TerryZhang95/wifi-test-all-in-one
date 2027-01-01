// Command echoqa runs the companion for the local mobile RTT experiment.
// Only accepts small, versioned test packets on IPv4 loopback.
package main

import (
	"flag"
	"fmt"
	"log"
	"net"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/echowire"
)

func main() {
	delay := flag.Duration("download-delay", 0, "delay replies during download (0 to 800ms)")
	drop := flag.Int("drop-every", 0, "skip every Nth valid packet (0 disables)")
	flag.Parse()
	if *delay < 0 || *delay > 800*time.Millisecond || *drop < 0 || flag.NArg() != 0 {
		log.Fatal("invalid test settings")
	}
	conn, err := net.ListenUDP("udp4", &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1), Port: echowire.Port})
	if err != nil {
		log.Fatal(err)
	}
	defer conn.Close()
	fmt.Println("QA UDP echo on", conn.LocalAddr())
	var buf [echowire.Size + 1]byte
	var reset time.Time
	count, accepted := 0, 0
	for {
		n, peer, err := conn.ReadFromUDP(buf[:])
		if err != nil {
			log.Fatal(err)
		}
		if !peer.IP.IsLoopback() || !echowire.Valid(buf[:n]) {
			continue
		}
		if now := time.Now(); !now.Before(reset) {
			reset = now.Add(time.Second)
			count = 0
		}
		if count >= 32 {
			continue
		}
		count++
		accepted++
		if *drop != 0 && accepted%*drop == 0 {
			continue
		}
		if buf[4] == 'd' && *delay > 0 {
			// Don't block a second client's probes behind an artificial delay.
			packet, addr := buf, peer
			time.AfterFunc(*delay, func() { conn.WriteToUDP(packet[:echowire.Size], addr) })
		} else {
			conn.WriteToUDP(buf[:n], peer)
		}
	}
}
