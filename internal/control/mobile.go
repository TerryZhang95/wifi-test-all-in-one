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
	var local []endpoint
	for _, entry := range strings.Split(cidrs, ",") {
		p, err := netip.ParsePrefix(strings.TrimSpace(entry))
		if err != nil || !p.Addr().Is4() || !p.Addr().IsGlobalUnicast() || p.Bits() == 0 {
			continue
		}
		local = append(local, endpoint{"LAN", p.Addr().String(), p.Masked()})
	}
	c := &controller{host: host, build: version.Read(root), platform: platform, session: rand.Text(), token: rand.Text(),
		engineVersion: engineVersion, local: func() []endpoint { return local }, history: &history{dir: filepath.Join(dir, "Results"), action: func(action, path string) error {
			if action != "delete" {
				return fs.ErrPermission
			}
			return os.Remove(path)
		}}}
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
