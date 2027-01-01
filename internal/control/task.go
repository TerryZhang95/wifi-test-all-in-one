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
	At        time.Time     `json:"at"`
	Run       int           `json:"run,omitempty"`
	Direction string        `json:"direction"`
	Phase     string        `json:"phase,omitempty"`
	WiFi      *network.WiFi `json:"wifi"`
}

type snapshot struct {
	iperf.Snapshot
	version.Info
	Schema         int           `json:"schema"`
	Timeline       bool          `json:"timeline,omitempty"`
	EngineVersion  string        `json:"engineVersion"`
	SelfTest       bool          `json:"selfTest"`
	Note           string        `json:"note"`
	StartedAt      time.Time     `json:"startedAt,omitzero"`
	SavedAt        time.Time     `json:"savedAt,omitzero"`
	FileName       string        `json:"fileName,omitempty"`
	SaveError      string        `json:"saveError,omitempty"`
	PathSource     string        `json:"pathSource,omitempty"`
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
	owner      *controller
	engine     *iperf.Manager
	mu         sync.Mutex
	current    snapshot
	timer      *time.Timer
	lastCheck  time.Time
	publisher  *network.Publisher
	pathSource string // Set once by the mobile host, never by the HTTP API.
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
	req.Emulator = c.pathSource == "emulator"
	started := time.Now()
	s, err := c.engine.Start(req.Spec)
	if err != nil {
		return snapshot{}, err
	}
	c.owner.latest.Store(c)
	c.current = snapshot{Snapshot: s, Schema: 1, Info: c.owner.build, EngineVersion: c.owner.engineVersion,
		Note: strings.TrimSpace(req.Note), Advertise: req.Advertise, StartedAt: started}
	if req.Role == "client" {
		c.current.SelfTest, c.current.Timeline = req.LocalTarget, true
		c.current.PathSource = c.pathSource
		c.sample(c.owner.inspectNetwork(req.Address, ""), c.engine.Clock())
		c.timer = time.AfterFunc(clockCheck, func() { c.tick(s.ID) })
	} else if req.Advertise {
		c.timer = time.AfterFunc(200*time.Millisecond, func() { c.tick(s.ID) })
	}
	return c.current, nil
}

func isLocal(local []endpoint, address string) bool {
	return slices.ContainsFunc(local, func(ep endpoint) bool { return ep.Address == address })
}

// Only check the in-memory phase clock at this cadence. Read the radio once
// near each second's midpoint, anchored to the phase rather than the last I/O.
// A delayed check skips missed windows instead of backdating observations.
const clockCheck = 100 * time.Millisecond

func sampleDue(now, last, since time.Time) bool {
	elapsed := now.Sub(since)
	mark := since.Add(elapsed.Truncate(time.Second) + 450*time.Millisecond)
	return !now.Before(mark) && last.Before(mark)
}

// Keep sampling even with no browser attached. A delayed callback may belong
// to an earlier test, so match the task before updating or rearming it.
func (c *roleTask) tick(id string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timer == nil || c.current.ID != id {
		return
	}
	if c.current.Spec.Role == "client" {
		clock := c.engine.Clock()
		if sampleDue(time.Now(), c.lastCheck, clock.Since) {
			// No manager lock is held across network I/O. Tag the reading
			// with the phase actually observed when the lookup completes.
			n := c.owner.inspectNetwork(c.current.Spec.Address, clock.LocalAddress)
			c.sample(n, c.engine.Clock())
		}
		c.timer.Reset(clockCheck)
		return
	}
	s := c.engine.Snapshot()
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

func (c *controller) inspectNetwork(target, source string) network.Info {
	if c.session != "" {
		return mobileRoute(c.local(), source)
	}
	return inspectNetwork(target, source)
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

func (c *roleTask) sample(n network.Info, clock iperf.PhaseClock) {
	s := &c.current
	c.lastCheck = s.StartedAt.Add(time.Since(s.StartedAt))
	if s.SelfTest {
		s.Path = "Local Self-Test"
	} else {
		// A mobile task has no route evidence before iPerf3 reports a source.
		pending := c.owner != nil && c.owner.session != "" && s.Path == "Unknown"
		if n.PathChanged || clock.PathChanged || (!pending && s.Path != "" && s.Path != n.Path) {
			s.PathChanged = true
		}
		s.Path = n.Path
	}
	// Android supplies asynchronous radio samples. A route-only tick must not
	// erase the latest observation or insert it again as a fresh reading.
	if c.owner == nil || c.owner.platform != "android" || n.WiFi != nil || n.Path != "Wi-Fi" {
		s.WiFi = n.WiFi
	}
	if n.WiFi != nil {
		s.WiFiSamples = append(s.WiFiSamples, wifiSample{
			At: c.lastCheck, Run: clock.Run, Direction: clock.Direction, Phase: clock.Phase, WiFi: n.WiFi,
		})
	}
}

// Called with c.mu held. Never change slices owned by the engine.
func (c *roleTask) enrich(s iperf.Snapshot) snapshot {
	out := c.current
	out.Snapshot = s
	if c.current.PathChanged || s.PathChanged {
		out.PathChanged = true
		if c.owner != nil && c.owner.session != "" {
			out.WiFi = nil
		}
		out.Echo = nil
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
	c.sample(c.owner.inspectNetwork(s.Spec.Address, s.LocalAddress), iperf.PhaseClock{
		Run: s.Run, Direction: s.Direction, Phase: s.Phase,
	})
	c.current.WiFiReport = summarizeWiFi(c.current.WiFiSamples)
	c.current.StartedAt = recordTime(c.current.StartedAt)
	c.current.SavedAt = recordTime(time.Now())
	result := c.enrich(s)
	if err := c.owner.history.save(&result); err != nil {
		c.current.SaveError = "Result not saved. Check available space and folder permissions, then export a copy."
	}
	c.current.FileName = result.FileName
}
