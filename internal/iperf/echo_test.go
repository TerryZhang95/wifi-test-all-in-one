package iperf

import (
	"context"
	"net"
	"testing"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/echowire"
)

func TestEchoSummary(t *testing.T) {
	window := func(values ...int64) EchoWindow {
		w := EchoWindow{Planned: 5}
		for _, v := range values {
			receive := v*1e6 + 1
			w.Samples = append(w.Samples, EchoSample{SentNS: 1, ReceivedNS: &receive})
		}
		return w
	}
	idle := window(2, 3, 3, 4, 8)
	idle.summarize(nil)
	load := window(10, 11, 12, 13, 14)
	load.summarize(idle.MedianMS)
	if *idle.MedianMS != 3 || *load.MedianMS != 12 || *load.DeltaMS != 9 {
		t.Fatal(idle, load)
	}
	load.Samples = load.Samples[:3]
	load.summarize(idle.MedianMS)
	if load.Replies != 3 || *load.MedianMS != 11 {
		t.Fatal(load)
	}
	load.Samples[2].ReceivedNS = nil
	load.summarize(idle.MedianMS)
	if load.Replies != 2 || load.MedianMS != nil || load.DeltaMS != nil {
		t.Fatal(load)
	}
	report := Snapshot{Echo: &EchoReport{Idle: idle, Loaded: []EchoWindow{load}}}
	copied := report.clone()
	*copied.Echo.Idle.MedianMS = 99
	*copied.Echo.Loaded[0].Samples[0].ReceivedNS = 99
	if *idle.MedianMS != 3 || *load.Samples[0].ReceivedNS == 99 {
		t.Fatal("aliased echo snapshot")
	}
}

func TestEchoPacketHandling(t *testing.T) {
	addr := &net.UDPAddr{IP: net.IPv4(127, 0, 0, 1)}
	c, err := net.ListenUDP("udp4", addr)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		var p [echowire.Size]byte
		old := echowire.New("upload")
		for {
			c.SetReadDeadline(time.Now().Add(time.Second))
			n, remote, err := c.ReadFromUDP(p[:])
			if err != nil {
				return
			}
			if !echowire.Valid(p[:n]) {
				t.Errorf("bad request")
				return
			}
			c.WriteToUDP(old[:], remote)
			if p[7] != 1 {
				c.WriteToUDP(p[:], remote)
				c.WriteToUDP(p[:], remote)
			}
			old = p
			if p[7] == 4 {
				return
			}
		}
	}()
	w := echoWindow(ctx, c.LocalAddr().(*net.UDPAddr), "127.0.0.1", "download", 1, 5, 70*time.Millisecond)
	<-done
	w.summarize(nil)
	if len(w.Samples) != 5 || w.Replies != 4 || w.Samples[1].ReceivedNS != nil {
		t.Fatal(w)
	}
	cancel()
	if w := echoWindow(ctx, c.LocalAddr().(*net.UDPAddr), "127.0.0.1", "idle", 0, 5, time.Second); len(w.Samples) > 0 {
		t.Fatal("cancelled probe sent data")
	}
	if echowire.Valid([]byte("short")) || echowire.Valid(make([]byte, echowire.Size)) {
		t.Fatal("invalid packets accepted")
	}
}

func TestEchoScope(t *testing.T) {
	m := New("")
	s := clientSpec(5201)
	if m.echoEnabled(s) {
		t.Fatal("enabled for non-embedded engine")
	}
	m.state.Echo = &EchoReport{}
	m.idleSource = "127.0.0.1"
	response := report{}
	response.Connected = append(response.Connected, struct {
		Local string `json:"local_host"`
	}{"127.0.0.2"})
	m.begin(response, s, "download", time.Now())
	if m.state.Echo != nil || !m.state.PathChanged {
		t.Fatal("mixed route retained")
	}
}
