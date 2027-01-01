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
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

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
	commands                   sync.Mutex
	client, server             roleTask
	latest                     atomic.Pointer[roleTask]
	history                    *history
	discovery                  discovery
	host, token, engineVersion string
	platform, session          string
	build                      version.Info
	local                      func() []endpoint
}

// New requires a listener already bound to 127.0.0.1. Start a new session on
// each launch so a previous browser tab cannot replay its control credentials.
func New(host string, root fs.FS, engine *iperf.Manager, engineVersion string) (*http.Server, func()) {
	c := &controller{platform: runtime.GOOS, host: host, token: rand.Text(), build: version.Read(root), engineVersion: engineVersion, local: interfaces, history: newHistory()}
	return c.bind(root, engine), c.close
}

func (c *controller) bind(root fs.FS, engine *iperf.Manager) *http.Server {
	c.client.init(c, engine)
	c.server.init(c, engine.NewIndependent())
	c.latest.Store(&c.client)
	mux := http.NewServeMux()
	mux.HandleFunc("/api/native/", c.handle)
	files := http.FileServerFS(root)
	mux.Handle("GET /assets/", files)
	mux.HandleFunc("GET /native", func(w http.ResponseWriter, r *http.Request) {
		r.URL.Path = "/"
		files.ServeHTTP(w, r)
	})
	return &http.Server{
		Addr:              c.host,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second,
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			w.Header().Set("X-Content-Type-Options", "nosniff")
			w.Header().Set("Cross-Origin-Resource-Policy", "same-origin")
			w.Header().Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-src 'none'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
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

func (c *controller) close() {
	c.client.engine.Close()
	c.server.engine.Close()
	c.discovery.close()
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

func (c *controller) handle(w http.ResponseWriter, r *http.Request) {
	action := strings.TrimPrefix(r.URL.Path, "/api/native/")
	method := http.MethodGet
	switch action {
	case "start", "cancel", "delete", "reveal", "browse", "save-profile", "delete-profile", "save-template", "delete-template":
		method = http.MethodPost
	case "info", "status", "history", "network", "peers", "local-servers", "profiles", "templates":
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
		roles := []string{"client", "server"}
		if c.session != "" {
			if r.Header.Get("X-WiFi-Session") != c.session {
				fail(w, 403, "This session has expired. Reload the dashboard.")
				return
			}
			roles = roles[:1]
		}
		msg := ""
		if c.engineVersion == "" {
			msg = "The bundled iPerf3 engine is unavailable. Reinstall WiFi Test or use Browser quick test."
		}
		respond(w, 200, map[string]any{"version": c.build.Version, "revision": c.build.Revision,
			"engineVersion": c.engineVersion, "token": c.token, "addresses": c.local(), "platform": c.platform, "roles": roles, "available": msg == "", "error": msg})
		return
	}
	if r.Header.Get("X-WiFi-Token") != c.token || (method == http.MethodPost && r.Header.Get("Origin") != "http://"+c.host) {
		fail(w, 403, "This session has expired. Reload the dashboard.")
		return
	}
	if c.session != "" && (action == "reveal" || action == "local-servers" || (action == "status" && r.URL.Query().Get("role") == "server")) ||
		c.platform != "darwin" && (action == "browse" || action == "peers") {
		fail(w, 404, "Unknown control endpoint.")
		return
	}
	switch action {
	case "profiles", "save-profile", "delete-profile", "templates", "save-template", "delete-template":
		c.handleProfiles(w, r, action)
		return
	case "status":
		task := c.latest.Load()
		switch r.URL.Query().Get("role") {
		case "client":
			task = &c.client
		case "server":
			task = &c.server
		case "":
		default:
			fail(w, 400, "Choose client or server.")
			return
		}
		respond(w, 200, task.status())
		return
	case "start":
		if c.engineVersion == "" {
			fail(w, 503, "iPerf3 is unavailable.")
			return
		}
		var spec startRequest
		if !readJSON(w, r, &spec) {
			return
		}
		interfaces := c.local()
		if c.session != "" && (spec.Role != "client" || spec.Latency || isLocal(interfaces, spec.Address)) || c.platform != "darwin" && spec.Advertise {
			fail(w, 400, "Unsupported test settings. Check the address, port and options.")
			return
		}
		if !allowed(spec.Spec, interfaces) {
			fail(w, 400, "Choose a local interface or enter an IPv4 address on a directly connected network.")
			return
		}
		if utf8.RuneCountInString(spec.Note) > 240 ||
			(spec.Role == "client" && spec.Advertise) ||
			(spec.Role == "server" && (spec.Note != "" || spec.Advertise && spec.Address == "127.0.0.1")) {
			fail(w, 400, "Check the note or discovery settings.")
			return
		}
		task := &c.client
		if spec.Role == "server" {
			task = &c.server
		}
		snap, err := task.start(spec, interfaces)
		if errors.Is(err, iperf.ErrBusy) {
			fail(w, 409, "This role is already active. Stop it before starting another.")
			return
		}
		if err != nil {
			fail(w, 400, "Unsupported test settings. Check the address, port and options.")
			return
		}
		respond(w, 200, snap)
		return
	case "cancel":
		var req struct {
			ID string `json:"id"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		snap, err := c.cancel(req.ID)
		if errors.Is(err, iperf.ErrBusy) {
			fail(w, 409, "A local test is using this server. Stop the client test first.")
			return
		}
		if err != nil {
			fail(w, 409, "This test is no longer active.")
			return
		}
		respond(w, 200, snap)
		return
	case "history":
		filter, err := parseHistoryQuery(r.URL.RawQuery)
		if err != nil {
			fail(w, 400, "Invalid history filters.")
			return
		}
		result, err := c.history.listMatching(filter)
		if err != nil {
			fail(w, 409, "Could not read history. Refresh and try again.")
			return
		}
		respond(w, 200, result)
		return
	case "delete", "reveal":
		var req struct {
			ID string `json:"id"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if err := c.history.apply(action, req.ID); err != nil {
			fail(w, 409, "Could not access this result. Refresh history or check file permissions.")
			return
		}
		respond(w, 200, map[string]bool{"ok": true})
		return
	case "network":
		address := r.URL.Query().Get("address")
		if address != "" && !allowed(iperf.Spec{Role: "client", Address: address}, c.local()) {
			fail(w, 400, "Choose a directly connected IPv4 address.")
			return
		}
		respond(w, 200, c.inspectNetwork(address, ""))
		return
	case "browse":
		var req struct {
			Enabled bool `json:"enabled"`
		}
		if !readJSON(w, r, &req) {
			return
		}
		if err := c.discovery.enable(req.Enabled); err != nil {
			fail(w, 409, discoveryUnavailable)
			return
		}
		respond(w, 200, map[string]bool{"ok": true})
		return
	case "local-servers":
		servers, err := iperf.LocalServers(r.Context())
		if err != nil {
			fail(w, 503, "Unable to check iPerf3 on this device.")
			return
		}
		local := c.local()
		available := servers[:0]
		for _, server := range servers {
			if isLocal(local, server.Address) {
				available = append(available, server)
			}
		}
		respond(w, 200, map[string]any{"servers": available})
		return
	case "peers":
		respond(w, 200, c.discovery.peers(c.local()))
		return
	}
}
