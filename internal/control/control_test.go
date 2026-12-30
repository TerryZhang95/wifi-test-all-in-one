package control

import (
	"bytes"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"testing/fstest"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
)

func TestLocalTargets(t *testing.T) {
	local := []endpoint{{"en0", "192.168.1.16", netip.MustParsePrefix("192.168.1.0/24")}, {"lo0", "127.0.0.1", netip.MustParsePrefix("127.0.0.1/32")}}
	for _, test := range []struct {
		address        string
		client, server bool
	}{
		{"192.168.1.16", true, true}, {"127.0.0.1", true, true}, {"192.168.1.8", true, false},
		{"192.168.1.255", false, false}, {"192.168.1.0", false, false}, {"192.168.2.1", false, false},
		{"example.com", false, false}, {"::1", false, false}, {"224.0.0.1", false, false}, {"0.0.0.0", false, false},
	} {
		for role, want := range map[string]bool{"client": test.client, "server": test.server} {
			if got := allowed(iperf.Spec{Address: test.address, Role: role}, local); got != want {
				t.Errorf("%s %s allowed=%v", role, test.address, got)
			}
		}
	}
}

func TestPrivateAPI(t *testing.T) {
	const host = "127.0.0.1:17865"
	const origin = "http://" + host
	files := fstest.MapFS{"index.html": {Data: []byte("native page")}, "assets/ui.js": {Data: []byte("app")}}
	m := iperf.New(filepath.Join(t.TempDir(), "missing-iperf3"))
	defer m.Close()
	t.Setenv("HOME", t.TempDir())
	t.Setenv("APPDATA", t.TempDir())
	srv, cleanup := New(host, files, m, "3.test")
	defer cleanup()
	h := srv.Handler
	request := func(path, method, body string) *http.Request {
		r := httptest.NewRequest(method, origin+path, strings.NewReader(body))
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/json")
		return r
	}
	check := func(r *http.Request, code int) string {
		t.Helper()
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		if rec.Code != code || rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Access-Control-Allow-Origin") != "" {
			t.Fatalf("%s %s response %d %s", r.Method, r.URL, rec.Code, rec.Body)
		}
		return rec.Body.String()
	}
	if check(request("/native", "GET", ""), 200) != "native page" {
		t.Fatal("missing dashboard")
	}
	check(request("/assets/ui.js", "GET", ""), 200)
	check(request("/api/upload", "POST", ""), 404)
	const api = "/api/native/"
	info := func() *http.Request { return request(api+"info", "GET", "") }
	wrong := info()
	wrong.Host = "wrong.test:17865"
	check(wrong, 403)
	wrong = info()
	wrong.Header.Set("Origin", "https://other.test")
	check(wrong, 403)
	wrong = info()
	wrong.Header.Set("Sec-Fetch-Site", "cross-site")
	check(wrong, 403)
	var result struct {
		Token     string
		Addresses []endpoint
		Available bool
	}
	if json.Unmarshal([]byte(check(info(), 200)), &result) != nil || result.Token == "" || len(result.Addresses) == 0 || !result.Available {
		t.Fatal("invalid info")
	}
	check(request(api+"local-servers", "GET", ""), 403)
	check(request(api+"local-servers", "POST", "{}"), 405)
	check(request(api+"status", "GET", ""), 403)
	status := request(api+"status", "GET", "")
	status.Header.Set("X-WiFi-Token", result.Token)
	check(status, 200)
	for _, role := range []string{"client", "server", "invalid"} {
		r := request(api+"status?role="+role, "GET", "")
		check(r, 403)
		r.Header.Set("X-WiFi-Token", result.Token)
		if role == "invalid" {
			check(r, 400)
		} else if !strings.Contains(check(r, 200), `"phase":"idle"`) {
			t.Fatal(role)
		}
	}
	check(request(api+"start", "GET", ""), 405)
	const valid = `{"role":"client","address":"127.0.0.1","port":15369,"streams":1,"warmup":1,"runs":1,"duration":5,"direction":"download"}`
	start := func(body string) *http.Request {
		r := request(api+"start", "POST", body)
		r.Header.Set("X-WiFi-Token", result.Token)
		return r
	}
	bad := start(valid)
	bad.Header.Del("Origin")
	check(bad, 403)
	bad = start(valid)
	bad.Header.Del("X-WiFi-Token")
	check(bad, 403)
	bad = start(valid)
	bad.Header.Set("Content-Type", "text/plain")
	check(bad, 400)
	for _, body := range []string{valid + "{}", strings.Repeat(" ", 2050) + valid, `{"args":"-s"}`, `{"role":"server","address":"0.0.0.0","port":5201}`, `{"role":"server","address":"127.0.0.1","port":80}`} {
		check(start(body), 400)
	}
	if m.Snapshot().Phase != "idle" {
		t.Fatal("invalid request started a task")
	}
	cancel := request(api+"cancel", "POST", `{"id":"old"}`)
	cancel.Header.Set("X-WiFi-Token", result.Token)
	check(cancel, 409)
	if !strings.Contains(check(start(valid), 200), `"phase":"starting"`) {
		t.Fatal("no task")
	}
	if !strings.Contains(check(status, 200), `"selfTest":true`) {
		t.Fatal("missing local address flag")
	}
	m.Close()
	for _, path := range []string{"history", "peers", "network?address=127.0.0.1"} {
		r := request(api+path, "GET", "")
		check(r, 403)
		r.Header.Set("X-WiFi-Token", result.Token)
		if path == "peers" && runtime.GOOS != "darwin" {
			check(r, 404)
			continue
		}
		body := check(r, 200)
		if path == "history" {
			var p page
			if json.Unmarshal([]byte(body), &p) != nil || len(p.Records) != 1 || p.Records[0].FileName == "" || !p.Records[0].SelfTest || strings.Contains(body, result.Token) {
				t.Fatalf("invalid unattended save %s", body)
			}
		}
	}
	for _, path := range []string{"reveal", "delete", "browse"} {
		r := request(api+path, "POST", `{"id":"../outside"}`)
		check(r, 403)
		r.Header.Set("X-WiFi-Token", result.Token)
		if path == "browse" && runtime.GOOS != "darwin" {
			check(r, 404)
		} else if path == "browse" {
			check(r, 400)
		} else {
			check(r, 409)
		}
	}
	second, cleanup2 := New(host, files, iperf.New("/no-engine"), "")
	defer cleanup2()
	h = second.Handler
	check(start(valid), 403)
	if json.Unmarshal([]byte(check(info(), 200)), &result) != nil || result.Available {
		t.Fatal("missing engine not reported")
	}
	check(start(valid), 503)
}

func TestRepeatStartKeepsManagedServer(t *testing.T) {
	path := os.Getenv("IPERF3")
	if path == "" {
		t.Skip("set IPERF3 to the bundled binary")
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	endpoint := ln.Addr().String()
	req := startRequest{Spec: iperf.Spec{Role: "server", Address: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port}}
	ln.Close()
	var c roleTask
	c.init(&controller{}, iperf.New(path))
	defer c.engine.Close()
	first, err := c.start(req, nil)
	if err != nil {
		t.Fatal(err)
	}
	second, err := c.start(req, nil)
	if err != nil || first.ID != second.ID || first.StartedAt != second.StartedAt {
		t.Fatalf("duplicate start: %v %v %v", first.ID, second.ID, err)
	}
	req.Advertise = true
	if _, err := c.start(req, nil); err != iperf.ErrBusy {
		t.Fatalf("unexpected configuration change: %v", err)
	}
	if err := c.engine.Cancel(first.ID); err != nil {
		t.Fatal(err)
	}
	ln, err = net.Listen("tcp4", endpoint)
	if err != nil {
		t.Fatal(err)
	}
	ln.Close()
}

// Exercise the dashboard's real managed listener and client through one
// authenticated session, without touching the user's history or LAN.
func TestDualRoleDashboard(t *testing.T) {
	path := os.Getenv("IPERF3")
	if path == "" {
		t.Skip("set IPERF3 to the bundled binary")
	}
	t.Setenv("HOME", t.TempDir())
	t.Setenv("APPDATA", t.TempDir())
	const host = "127.0.0.1:17865"
	const origin = "http://" + host
	srv, cleanup := New(host, fstest.MapFS{}, iperf.New(path), "3.test")
	defer cleanup()
	var info struct{ Token string }
	call := func(endpoint string, body any, code int, result any) {
		t.Helper()
		method := http.MethodGet
		var data bytes.Buffer
		if body != nil {
			method = http.MethodPost
			if err := json.NewEncoder(&data).Encode(body); err != nil {
				t.Fatal(err)
			}
		}
		req := httptest.NewRequest(method, origin+"/api/native/"+endpoint, &data)
		req.Header.Set("Origin", origin)
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-WiFi-Token", info.Token)
		w := httptest.NewRecorder()
		srv.Handler.ServeHTTP(w, req)
		if w.Code != code {
			t.Fatalf("%s: got %d %s", endpoint, w.Code, w.Body)
		}
		if result != nil {
			if err := json.Unmarshal(w.Body.Bytes(), result); err != nil {
				t.Fatal(err)
			}
		}
	}
	call("info", nil, 200, &info)
	status := func(role string) snapshot {
		var s snapshot
		call("status?role="+role, nil, 200, &s)
		return s
	}
	await := func(role, phase string) snapshot {
		t.Helper()
		deadline := time.Now().Add(10 * time.Second)
		for {
			s := status(role)
			if s.Phase == phase {
				return s
			}
			if s.Phase == "error" || time.Now().After(deadline) {
				t.Fatalf("wanted %s %s, got %s %s", role, phase, s.Phase, s.Error)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	ln, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	address := ln.Addr().String()
	ln.Close()
	server := iperf.Spec{Address: "127.0.0.1", Port: port, Role: "server"}
	client := startRequest{Spec: iperf.Spec{Address: server.Address, Port: port, Role: "client", Protocol: "udp", Bitrate: 10, Duration: 5, Streams: 1, Direction: "upload", Runs: 1}, Note: "test note"}
	var listener, transfer, stopped snapshot
	call("start", server, 200, &listener)
	await("server", "listening")
	if status("").ID != listener.ID || status("client").Phase != "idle" {
		t.Fatal("server replaced client state")
	}
	call("start", client, 200, &transfer)
	await("client", "running")
	await("server", "connected")
	call("start", client, 409, nil)
	call("cancel", map[string]string{"id": listener.ID}, 409, nil)
	if status("server").Phase != "connected" || status("client").Phase != "running" {
		t.Fatal("same-endpoint stop interrupted a self-test")
	}
	call("cancel", map[string]string{"id": transfer.ID}, 200, &stopped)
	if stopped.ID != transfer.ID || stopped.Phase != "cancelled" || stopped.FileName == "" || stopped.Note != client.Note {
		t.Fatal(stopped)
	}
	if s := await("server", "listening"); s.ID != listener.ID || s.Note != "" || s.FileName != "" {
		t.Fatal(s)
	}
	call("start", client, 200, &transfer)
	call("cancel", map[string]string{"id": stopped.ID}, 409, nil)
	s := await("client", "complete")
	if s.ID != transfer.ID || !s.SelfTest || s.Path != "Local Self-Test" || len(s.Results) != 1 || s.FileName == "" {
		t.Fatal(s)
	}
	if len(s.WiFiSamples) > 0 && (s.WiFiReport == nil || s.WiFiReport.SampleCount != len(s.WiFiSamples)) {
		t.Fatal("missing Wi-Fi summary")
	}
	await("server", "listening")
	stopped = snapshot{}
	call("cancel", map[string]string{"id": listener.ID}, 200, &stopped)
	if stopped.ID != listener.ID || stopped.Phase != "cancelled" || stopped.FileName != "" || status("").ID != transfer.ID || status("client").Phase != "complete" {
		t.Fatal("cancelling listener changed saved test")
	}
	call("start", server, 200, &listener)
	await("server", "listening")
	call("start", client, 200, &transfer)
	await("server", "connected")
	cleanup()
	if status("server").Phase != "cancelled" || status("client").Phase != "cancelled" {
		t.Fatal("dashboard closed without stopping both roles")
	}
	ln, err = net.Listen("tcp4", address)
	if err != nil {
		t.Fatal(err)
	}
	ln.Close()
	var history page
	call("history", nil, 200, &history)
	if len(history.Records) != 3 || history.Records[1].ID != s.ID || history.Records[2].Phase != "cancelled" || history.Records[0].ID != transfer.ID {
		t.Fatal("expected exactly three client records")
	}
}

// A separate reference endpoint on another loopback port must survive both
// stopping the dashboard listener and shutting down the dashboard itself.
func TestIndependentServerStop(t *testing.T) {
	path := os.Getenv("IPERF3")
	if path == "" {
		t.Skip("set IPERF3 to the bundled binary")
	}
	t.Setenv("HOME", t.TempDir())
	t.Setenv("APPDATA", t.TempDir())
	freeEndpoint := func() iperf.Spec {
		ln, err := net.Listen("tcp4", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer ln.Close()
		return iperf.Spec{Role: "server", Address: "127.0.0.1", Port: ln.Addr().(*net.TCPAddr).Port}
	}
	wait := func(m *iperf.Manager, phase string) {
		t.Helper()
		deadline := time.Now().Add(4 * time.Second)
		for {
			s := m.Snapshot()
			if s.Phase == phase {
				return
			}
			if s.Phase == "error" || time.Now().After(deadline) {
				t.Fatalf("expected %s got %s %s", phase, s.Phase, s.Error)
			}
			time.Sleep(20 * time.Millisecond)
		}
	}
	ref := iperf.New(path)
	defer ref.Close()
	target := freeEndpoint()
	if _, err := ref.Start(target); err != nil {
		t.Fatal(err)
	}
	wait(ref, "listening")
	c := &controller{history: newHistory()}
	c.server.init(c, iperf.New(path))
	c.client.init(c, iperf.New(path))
	defer c.close()
	listener, err := c.server.start(startRequest{Spec: freeEndpoint()}, nil)
	if err != nil {
		t.Fatal(err)
	}
	wait(c.server.engine, "listening")
	client := startRequest{Spec: iperf.Spec{Role: "client", Address: target.Address, Port: target.Port, Streams: 1, Duration: 5, Direction: "download", Protocol: "udp", Bitrate: 1, Runs: 1}}
	test, err := c.client.start(client, []endpoint{{Address: target.Address}})
	if err != nil {
		t.Fatal(err)
	}
	wait(c.client.engine, "running")
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() {
			for range 20 {
				if c.server.status().ID != listener.ID || c.client.status().ID != test.ID {
					t.Error("mixed role snapshots")
				}
			}
		})
	}
	stopped, err := c.cancel(listener.ID)
	wg.Wait()
	if err != nil || stopped.Phase != "cancelled" || c.client.status().Phase != "running" || ref.Snapshot().Phase != "connected" {
		t.Fatal("listener stop affected a separate transfer", err)
	}
	c.close()
	wait(ref, "listening")
}
