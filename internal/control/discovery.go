package control

import (
	"sync"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
)

const discoveryUnavailable = "Discovery unavailable. Check local network access or use a manual address."

type discovery struct {
	mu              sync.Mutex
	closed, enabled bool
	browser         *network.Browser
	expiry          *time.Timer
}

type peerList struct {
	Peers []network.Peer `json:"peers"`
	Error string         `json:"error,omitempty"`
}

func (d *discovery) stop() {
	if d.expiry != nil {
		d.expiry.Stop()
		d.expiry = nil
	}
	if d.browser != nil {
		d.browser.Close()
		d.browser = nil
	}
}

func (d *discovery) close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.closed = true
	d.enabled = false
	d.stop()
}

func (d *discovery) enable(on bool) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.stop()
	d.enabled = on && !d.closed
	if d.enabled {
		return d.start()
	}
	return nil
}

func (d *discovery) start() error {
	b, err := network.Browse()
	if err != nil {
		d.enabled = false
		return err
	}
	d.browser = b
	d.touch()
	return nil
}

// A closed or suspended tab stops polling. Release the browser after one
// idle minute, and reacquire it only when the opted-in panel polls again.
func (d *discovery) touch() {
	if d.expiry != nil {
		d.expiry.Stop()
	}
	var timer *time.Timer
	timer = time.AfterFunc(time.Minute, func() {
		d.mu.Lock()
		defer d.mu.Unlock()
		if d.expiry == timer {
			d.stop()
		}
	})
	d.expiry = timer
}

func (d *discovery) peers(local []endpoint) peerList {
	d.mu.Lock()
	defer d.mu.Unlock()
	out := peerList{Peers: []network.Peer{}}
	if !d.enabled {
		return out
	}
	if (d.browser == nil && d.start() != nil) || d.browser.Err() != nil {
		out.Error = discoveryUnavailable
		return out
	}
	d.touch()
	for _, p := range d.browser.Peers() {
		if !isLocal(local, p.Address) && p.Port >= 1024 && p.Port <= 65535 &&
			allowed(iperf.Spec{Role: "client", Address: p.Address}, local) {
			out.Peers = append(out.Peers, p)
		}
	}
	return out
}
