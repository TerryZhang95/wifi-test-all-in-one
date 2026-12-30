package control

import (
	"slices"
	"strings"
	"sync"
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
	WiFiReport     *wifiReport   `json:"wifiReport,omitempty"`
	Advertise      bool          `json:"advertise"`
	DiscoveryError string        `json:"discoveryError,omitempty"`
}

// Each role owns its own manager, publication and sampling lifecycle. Keep
// the command lock separate so Cancel can wait for finish without holding mu.
type roleTask struct {
	owner     *controller
	engine    *iperf.Manager
	mu        sync.Mutex
	current   snapshot
	timer     *time.Timer
	publisher *network.Publisher
}

func (c *roleTask) init(owner *controller, engine *iperf.Manager) {
	c.owner, c.engine = owner, engine
	engine.SetOnFinish(c.finish)
}

func (c *roleTask) status() snapshot {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.enrich(c.engine.Snapshot())
}

// Serialize commands from different tabs, never the actual transfers. A
// listener cannot be stopped between a self-test's launch and its connection.
// Closing the dashboard bypasses this guard and reaps both children.
func (c *controller) cancel(id string) (snapshot, error) {
	if id == "" {
		return snapshot{}, iperf.ErrNotFound
	}
	c.commands.Lock()
	defer c.commands.Unlock()
	task := &c.client
	client := task.engine.Snapshot()
	if id != client.ID {
		task = &c.server
		server := task.engine.Snapshot()
		if id != server.ID {
			return snapshot{}, iperf.ErrNotFound
		}
		if client.Spec.LocalTarget && client.Spec.Address == server.Spec.Address && client.Spec.Port == server.Spec.Port {
			switch client.Phase {
			case "idle", "complete", "error", "cancelled":
			default:
				return snapshot{}, iperf.ErrBusy
			}
		}
	}
	if err := task.engine.Cancel(id); err != nil {
		return snapshot{}, err
	}
	return task.status(), nil
}

func (c *roleTask) start(req startRequest, local []endpoint) (snapshot, error) {
	c.owner.commands.Lock()
	defer c.owner.commands.Unlock()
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
	c.owner.latest.Store(c)
	c.current = snapshot{Snapshot: s, Schema: 1, Info: c.owner.build, EngineVersion: c.owner.engineVersion,
		Note: strings.TrimSpace(req.Note), Advertise: req.Advertise, StartedAt: time.Now()}
	if req.Role == "client" {
		c.current.SelfTest = req.LocalTarget
		c.sample(inspectNetwork(req.Address, ""))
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
func (c *roleTask) tick(id string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timer == nil || c.current.ID != id {
		return
	}
	s := c.engine.Snapshot()
	if s.Spec.Role == "client" {
		c.sample(inspectNetwork(s.Spec.Address, s.LocalAddress))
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

func inspectNetwork(target, source string) network.Info {
	n := network.Inspect(target, source)
	// Record the Mac's radio conditions even when the tested route is
	// Ethernet or loopback. The radio must never override the path.
	if target != "" && n.WiFi == nil {
		n.WiFi = network.Inspect("", "").WiFi
	}
	return n
}

func (c *roleTask) sample(n network.Info) {
	s := &c.current
	if s.SelfTest {
		s.Path = "Local Self-Test"
	} else {
		if n.PathChanged || (s.Path != "" && s.Path != n.Path) {
			s.PathChanged = true
		}
		s.Path = n.Path
	}
	s.WiFi = n.WiFi
	if n.WiFi != nil {
		s.WiFiSamples = append(s.WiFiSamples, wifiSample{time.Now(), n.WiFi})
	}
}

// Called with c.mu held. Never change slices owned by the engine.
func (c *roleTask) enrich(s iperf.Snapshot) snapshot {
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
func (c *roleTask) finish(s iperf.Snapshot) {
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
	c.sample(inspectNetwork(s.Spec.Address, s.LocalAddress))
	c.current.WiFiReport = summarizeWiFi(c.current.WiFiSamples)
	c.current.SavedAt = time.Now()
	c.current.FileName = filename(s.ID, c.current.SavedAt)
	if err := c.owner.history.save(c.enrich(s)); err != nil {
		c.current.FileName = ""
		c.current.SaveError = "Result not saved. Check available space and folder permissions, then export a copy."
	}
}
