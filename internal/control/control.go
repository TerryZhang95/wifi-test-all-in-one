// Package control serves the private dashboard on its own IPv4 loopback listener.
// It is never registered on the LAN server that handles browser transfers.
package control

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
	"github.com/TerryZhang95/wifi-test-all-in-one/internal/version"
)

type endpoint struct {
	Name    string `json:"name"`
	Address string `json:"address"`
	prefix  netip.Prefix
}

func interfaces() []endpoint {
	var out []endpoint
	devices, _ := net.Interfaces()
	for _, d := range devices {
		if d.Flags&net.FlagUp == 0 || d.Flags&(net.FlagLoopback|net.FlagPointToPoint) != 0 {
			continue
		}
		addrs, _ := d.Addrs()
		for _, a := range addrs {
			p, err := netip.ParsePrefix(a.String())
			if err != nil || !p.Addr().Is4() || !p.Addr().IsGlobalUnicast() || p.Bits() == 0 {
				continue
			}
			out = append(out, endpoint{d.Name, p.Addr().String(), p.Masked()})
		}
	}
	return append(out, endpoint{"Loopback", "127.0.0.1", netip.MustParsePrefix("127.0.0.1/32")})
}

func allowed(spec iperf.Spec, local []endpoint) bool {
	addr, err := netip.ParseAddr(spec.Address)
	if err != nil || !addr.Is4() {
		return false
	}
	for _, item := range local {
		if item.Address == spec.Address {
			return true
		}
		if spec.Role != "client" || !addr.IsGlobalUnicast() || !item.prefix.Contains(addr) {
			continue
		}
		// A /31 point-to-point subnet has no reserved network or broadcast address.
		if item.prefix.Bits() >= 31 || (addr != item.prefix.Addr() && item.prefix.Contains(addr.Next())) {
			return true
		}
	}
	return false
}

type controller struct {
	// Pair a snapshot with the local-address decision made at launch, even
	// if this Mac changes networks after a test has finished.
	mu                         sync.Mutex
	selfTest                   bool
	host, token, engineVersion string
	build                      version.Info
	engine                     *iperf.Manager
	local                      func() []endpoint
}

// New requires a listener already bound to 127.0.0.1. Start a new session on
// each launch so a previous browser tab cannot replay its control credentials.
func New(host string, root fs.FS, engine *iperf.Manager, engineVersion string) *http.Server {
	c := &controller{host: host, token: rand.Text(), build: version.Read(root), engine: engine, engineVersion: engineVersion, local: interfaces}
	mux := http.NewServeMux()
	mux.HandleFunc("/api/native/", c.handle)
	files := http.FileServerFS(root)
	mux.Handle("GET /assets/", files)
	mux.HandleFunc("GET /native", func(w http.ResponseWriter, r *http.Request) {
		r.URL.Path = "/"
		files.ServeHTTP(w, r)
	})
	return &http.Server{
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
			origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
			if r.Host != c.host || (origin != "" && origin != "http://"+c.host) ||
				(site != "" && site != "none" && site != "same-origin" && r.URL.Path != "/native") {
				fail(w, 403, "Use the local dashboard opened by WiFi Test.")
				return
			}
			mux.ServeHTTP(w, r)
		}),
	}
}

func respond(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, message string) {
	respond(w, status, map[string]string{"error": message})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	if kind != "application/json" || decoder.Decode(v) != nil || decoder.Decode(new(any)) != io.EOF {
		fail(w, 400, "Invalid settings. Check the values and try again.")
		return false
	}
	return true
}

type snapshot struct {
	iperf.Snapshot
	SelfTest bool `json:"selfTest"`
}

func (c *controller) handle(w http.ResponseWriter, r *http.Request) {
	action := strings.TrimPrefix(r.URL.Path, "/api/native/")
	method := http.MethodGet
	switch action {
	case "start", "cancel":
		method = http.MethodPost
	case "info", "status":
	default:
		fail(w, 404, "Unknown control endpoint.")
		return
	}
	if r.Method != method {
		w.Header().Set("Allow", method)
		fail(w, 405, "Invalid request method.")
		return
	}
	if action == "info" {
		msg := ""
		if c.engineVersion == "" {
			msg = "The bundled iPerf3 engine is unavailable. Reinstall WiFi Test or use Browser quick test."
		}
		respond(w, 200, map[string]any{"version": c.build.Version, "revision": c.build.Revision,
			"engineVersion": c.engineVersion, "token": c.token, "addresses": c.local(), "roles": []string{"client", "server"}, "available": msg == "", "error": msg})
		return
	}
	if r.Header.Get("X-WiFi-Token") != c.token || (method == http.MethodPost && r.Header.Get("Origin") != "http://"+c.host) {
		fail(w, 403, "This session has expired. Reload the dashboard.")
		return
	}
	switch action {
	case "start":
		if c.engineVersion == "" {
			fail(w, 503, "iPerf3 is unavailable.")
			return
		}
		var spec iperf.Spec
		if !readJSON(w, r, &spec) {
			return
		}
		interfaces := c.local()
		if !allowed(spec, interfaces) {
			fail(w, 400, "Choose a local interface or enter an IPv4 address on a directly connected network.")
			return
		}
		c.mu.Lock()
		snap, err := c.engine.Start(spec)
		if err == nil {
			c.selfTest = spec.Role == "client" && slices.ContainsFunc(interfaces, func(ep endpoint) bool { return ep.Address == spec.Address })
		}
		self := c.selfTest
		c.mu.Unlock()
		if errors.Is(err, iperf.ErrBusy) {
			fail(w, 409, "A test is already active. Stop it before starting another.")
			return
		}
		if err != nil {
			fail(w, 400, "Unsupported test settings. Check the address, port and options.")
			return
		}
		respond(w, 200, snapshot{snap, self})
		return
	case "cancel":
		var req struct {
			ID string `json:"id"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if req.ID == "" || c.engine.Cancel(req.ID) != nil {
			fail(w, 409, "This test is no longer active.")
			return
		}
	}
	c.mu.Lock()
	state := snapshot{c.engine.Snapshot(), c.selfTest}
	c.mu.Unlock()
	respond(w, 200, state)
}
