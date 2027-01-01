package control

import (
	"crypto/rand"
	"io/fs"
	"net/http"
	"net/netip"
	"os"
	"path/filepath"
	"strings"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/network"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

// Mobile holds one foreground client's private control plane. Only the native
// host supplies the storage root and the active interface prefixes.
type Mobile struct {
	Server  *http.Server
	Session string
	owner   *controller
}

func NewMobile(host string, root fs.FS, engine *iperf.Manager, engineVersion, dir, cidrs, platform string) (*Mobile, error) {
	if !filepath.IsAbs(dir) || (platform != "ios" && platform != "android") {
		return nil, fs.ErrInvalid
	}
	if iperf.EchoQA {
		dir = filepath.Join(dir, "EchoQA")
	}
	var local []endpoint
	var provenance string
	for _, entry := range strings.Split(cidrs, ",") {
		// Backward-compatible native format: IPv4/prefix[|media[|emulator]].
		prefix, tags, _ := strings.Cut(strings.TrimSpace(entry), "|")
		kind, env, _ := strings.Cut(tags, "|")
		if kind != "Wi-Fi" && kind != "Ethernet" {
			kind = "LAN"
		}
		p, err := netip.ParsePrefix(prefix)
		if err != nil || !p.Addr().Is4() || !p.Addr().IsGlobalUnicast() || p.Bits() == 0 {
			continue
		}
		if env == "emulator" {
			provenance = env
		}
		local = append(local, endpoint{kind, p.Addr().String(), p.Masked()})
	}
	c := &controller{host: host, build: version.Read(root), platform: platform, session: rand.Text(), token: rand.Text(),
		engineVersion: engineVersion, local: func() []endpoint { return local }, history: &history{dir: filepath.Join(dir, "Results"), action: func(action, path string) error {
			if action != "delete" {
				return fs.ErrPermission
			}
			return os.Remove(path)
		}}}
	c.client.pathSource = provenance
	return &Mobile{Server: c.bind(root, engine), Session: c.session, owner: c}, nil
}

func (m *Mobile) Cancel() {
	c := m.owner
	c.commands.Lock()
	defer c.commands.Unlock()
	if id := c.client.engine.Snapshot().ID; id != "" {
		_ = c.client.engine.Cancel(id)
	}
}

func (m *Mobile) Close() {
	_ = m.Server.Close()
	m.owner.close()
}

// Only an unambiguous match to the observed iPerf3 source identifies a route.
// A radio observation or the default route alone is never enough.
func mobileRoute(local []endpoint, source string) network.Info {
	info := network.Info{Path: "Unknown"}
	if source == "" {
		return info
	}
	var kind string
	for _, ep := range local {
		if ep.Address != source {
			continue
		}
		if kind != "" {
			return info
		}
		kind = ep.Name
	}
	if kind == "Wi-Fi" || kind == "Ethernet" {
		info.Path = kind
	}
	return info
}

// Invalidate the old route before closing a replaced mobile network session.
// The completion callback can still save any directions that already finished.
func (m *Mobile) NetworkChanged() {
	c := &m.owner.client
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.timer != nil {
		c.current.PathChanged = true
	}
}

func (c *roleTask) radioTarget(clock iperf.PhaseClock) string {
	if c.timer == nil || c.current.PathChanged || clock.PathChanged || clock.LocalAddress == "" ||
		c.owner.inspectNetwork("", clock.LocalAddress).Path != "Wi-Fi" {
		return ""
	}
	return c.current.ID + "," + clock.LocalAddress
}

// Return the active task and source to the native host only. A host may
// complete its asynchronous radio lookup after cancellation or a new start.
func (m *Mobile) RadioTarget() string {
	c := &m.owner.client
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.radioTarget(c.engine.Clock())
}

func (m *Mobile) ObserveRadio(target string, rssi, frequency, tx, rx int) {
	c := &m.owner.client
	c.mu.Lock()
	defer c.mu.Unlock()
	c.observeRadio(c.engine.Clock(), target, rssi, frequency, tx, rx)
}

func (c *roleTask) observeRadio(clock iperf.PhaseClock, target string, rssi, frequency, tx, rx int) {
	if target == "" || target != c.radioTarget(clock) {
		return
	}
	w := mobileReading(c.pathSource, rssi, frequency, tx, rx)
	c.current.WiFi = w
	c.sample(network.Info{Path: "Wi-Fi", WiFi: w}, clock)
}

func mobileReading(origin string, rssi, frequency, tx, rx int) *network.WiFi {
	var w network.WiFi
	if rssi > -127 && rssi < 0 {
		w.RSSI = rssi
	}
	if frequency > 0 {
		w.Frequency = frequency
	}
	if tx > 0 {
		w.TxRate = float64(tx)
	}
	if rx > 0 {
		w.RxRate = float64(rx)
	}
	if w == (network.WiFi{}) {
		return nil
	}
	if origin == "emulator" {
		w.Source = origin
	} else {
		w.Source = "device"
	}
	return &w
}
