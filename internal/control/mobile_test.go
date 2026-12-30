package control

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
)

func TestMobileSession(t *testing.T) {
	const host = "127.0.0.1:8080"
	for _, platform := range []string{"android", "ios"} {
		t.Run(platform, func(t *testing.T) {
			dir := t.TempDir()
			app, err := NewMobile(host, fstest.MapFS{}, iperf.New(""), "3", dir, "::1/128,0.0.0.0/0,127.0.0.1/8,192.168.10.2/24", platform)
			if err != nil {
				t.Fatal(err)
			}
			defer app.Close()
			local := app.owner.local()
			if len(local) != 1 || !allowed(iperf.Spec{Role: "client", Address: "192.168.10.4"}, local) {
				t.Fatal(local)
			}
			call := func(path, body, session string, code int) string {
				t.Helper()
				method := "GET"
				if body != "" {
					method = "POST"
				}
				r := httptest.NewRequest(method, "http://"+host+"/api/native/"+path, strings.NewReader(body))
				r.Header.Set("Origin", "http://"+host)
				r.Header.Set("Content-Type", "application/json")
				r.Header.Set("X-WiFi-Session", session)
				r.Header.Set("X-WiFi-Token", app.owner.token)
				w := httptest.NewRecorder()
				app.Server.Handler.ServeHTTP(w, r)
				if w.Code != code {
					t.Fatalf("%s status %d, %s", path, w.Code, w.Body)
				}
				return w.Body.String()
			}
			call("info", "", "", 403)
			call("info", "", "stale", 403)
			info := call("info", "", app.Session, 200)
			if !strings.Contains(info, `"roles":["client"]`) || !strings.Contains(info, `"platform":"`+platform+`"`) {
				t.Fatal(info)
			}
			for _, path := range []string{"status?role=server", "local-servers", "peers"} {
				call(path, "", "", 404)
			}
			call("browse", "{}", "", 404)
			call("reveal", "{}", "", 404)
			for _, body := range []string{
				`{"role":"server","address":"192.168.10.2","port":5201}`,
				`{"role":"client","address":"192.168.10.4","latency":true}`,
				`{"role":"client","address":"192.168.10.2"}`,
				`{"role":"client","address":"192.168.11.2"}`,
			} {
				call("start", body, "", 400)
			}
			s := record(time.Now())
			if err := app.owner.history.save(&s); err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(call("history", "", "", 200), s.FileName) {
				t.Fatal("missing history")
			}
			call("delete", `{"id":"`+s.ID+`"}`, "", 200)
			if _, err := os.Stat(filepath.Join(dir, "Results", s.FileName)); !os.IsNotExist(err) {
				t.Fatal(err)
			}
			app.Cancel()
		})
	}
}
