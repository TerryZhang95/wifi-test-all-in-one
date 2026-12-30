package control

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"strings"
	"testing"
	"testing/fstest"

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
	m := iperf.New("/no-such-test-executable")
	defer m.Close()
	t.Setenv("HOME", t.TempDir())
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
		if path == "browse" {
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
	c := controller{engine: iperf.New(path)}
	defer c.engine.Close()
	c.engine.SetOnFinish(c.finish)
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
