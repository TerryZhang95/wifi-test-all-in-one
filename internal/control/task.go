package control

import (
	"slices"
	"strings"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

type startRequest struct {
	iperf.Spec
	Note      string `json:"note"`
	Advertise bool   `json:"advertise"`
}

type wifiSample struct {
	At   time.Time     `json:"at"`
	WiFi *network.WiFi `json:"wifi"`
}

type snapshot struct {
	iperf.Snapshot
	version.Info
	Schema         int           `json:"schema"`
	EngineVersion  string        `json:"engineVersion"`
	SelfTest       bool          `json:"selfTest"`
	Note           string        `json:"note"`
	StartedAt      time.Time     `json:"startedAt,omitzero"`
	SavedAt        time.Time     `json:"savedAt,omitzero"`
	FileName       string        `json:"fileName,omitempty"`
	SaveError      string        `json:"saveError,omitempty"`
	Path           string        `json:"path,omitempty"`
	WiFi           *network.WiFi `json:"wifi,omitempty"`
	WiFiSamples    []wifiSample  `json:"wifiSamples,omitempty"`
	Advertise      bool          `json:"advertise"`
	DiscoveryError string        `json:"discoveryError,omitempty"`
}

func (c *controller) start(req startRequest, local []endpoint) (snapshot, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	// Two dashboard tabs can select the same role before their next poll.
	// Return the existing listener without changing its owner or publication.
	if req.Role == "server" {
		live := c.engine.Snapshot()
		if live.Spec == req.Spec && c.current.Advertise == req.Advertise &&
			(live.Phase == "starting" || live.Phase == "listening" || live.Phase == "connected") {
			return c.enrich(live), nil
		}
	}
	req.LocalTarget = req.Role == "client" && isLocal(local, req.Address)
	s, err := c.engine.Start(req.Spec)
	if err != nil {
		return snapshot{}, err
	}
	c.current = snapshot{Snapshot: s, Schema: 1, Info: c.build, EngineVersion: c.engineVersion,
		Note: strings.TrimSpace(req.Note), Advertise: req.Advertise, StartedAt: time.Now()}
	if req.Role == "client" {
		c.current.SelfTest = req.LocalTarget
		c.sample(network.Inspect(req.Address, ""))
		c.timer = time.AfterFunc(time.Second, func() { c.tick(s.ID) })
	} else if req.Advertise {
		c.timer = time.AfterFunc(200*time.Millisecond, func() { c.tick(s.ID) })
	}
	return c.current, nil
}

func isLocal(local []endpoint, address string) bool {
	return slices.ContainsFunc(local, func(ep endpoint) bool { return ep.Address == address })
}

// Keep sampling even with no browser attached. A delayed callback may belong
// to an earlier test, so match the task before updating or rearming it.
func (c *controller) tick(id string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timer == nil || c.current.ID != id {
		return
	}
	s := c.engine.Snapshot()
	if s.Spec.Role == "client" {
		c.sample(network.Inspect(s.Spec.Address, s.LocalAddress))
		c.timer.Reset(time.Second)
		return
	}
	if s.Phase == "starting" {
		c.timer.Reset(200 * time.Millisecond)
		return
	}
	if s.Phase == "listening" || s.Phase == "connected" {
		p, err := network.Publish(s.Spec.Address, s.Spec.Port)
		if err != nil {
			c.current.DiscoveryError = discoveryUnavailable
			return
		}
		c.publisher = p
	}
}

func (c *controller) sample(n network.Info) {
	s := &c.current
	if s.SelfTest {
		s.Path = "Local Self-Test"
		return
	}
	if n.PathChanged || (s.Path != "" && s.Path != n.Path) {
		s.PathChanged = true
	}
	s.Path = n.Path
	s.WiFi = n.WiFi
	if n.WiFi != nil {
		s.WiFiSamples = append(s.WiFiSamples, wifiSample{time.Now(), n.WiFi})
	}
}

// Called with c.mu held. Never change slices owned by the engine.
func (c *controller) enrich(s iperf.Snapshot) snapshot {
	out := c.current
	out.Snapshot = s
	if c.current.PathChanged || s.PathChanged {
		out.PathChanged = true
		out.IdleMs = nil
		out.Results = slices.Clone(s.Results)
		for i := range out.Results {
			out.Results[i].LoadedMs = nil
		}
	}
	if c.publisher != nil && c.publisher.Err() != nil {
		out.DiscoveryError = discoveryUnavailable
	}
	return out
}

// The engine calls finish once, outside its lock and before admitting a
// subsequent task. Page refreshes and multiple tabs cannot create duplicates.
func (c *controller) finish(s iperf.Snapshot) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timer != nil {
		c.timer.Stop()
		c.timer = nil
	}
	if c.publisher != nil {
		c.publisher.Close()
		c.publisher = nil
	}
	if s.Spec.Role != "client" {
		return
	}
	c.sample(network.Inspect(s.Spec.Address, s.LocalAddress))
	c.current.SavedAt = time.Now()
	c.current.FileName = filename(s.ID, c.current.SavedAt)
	if err := c.history.save(c.enrich(s)); err != nil {
		c.current.FileName = ""
		c.current.SaveError = "Result not saved. Check available space and folder permissions, then export a copy."
	}
}
