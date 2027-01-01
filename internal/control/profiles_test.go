package control

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"testing/fstest"

	"github.com/TerryZhang95/wifi-test-all-in-one/internal/iperf"
)

func sampleProfile(name string) profile {
	return profile{Name: name, Spec: iperf.Spec{Role: "client", Protocol: "udp", Address: "127.0.0.1", Port: 5201, Streams: 1, Bitrate: 100, Direction: "both", Duration: 10, Warmup: 1, Runs: 1, Latency: true}}
}

func TestProfilesAPI(t *testing.T) {
	isolateHistory(t)
	const host = "127.0.0.1:16890"
	const origin = "http://" + host
	engine := iperf.New("/no-engine")
	server, cleanup := New(host, fstest.MapFS{}, engine, "test")
	defer cleanup()
	token := ""
	request := func(method, action string, body any, code int) []profile {
		t.Helper()
		payload, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest(method, origin+"/api/native/"+action, bytes.NewReader(payload))
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("Origin", origin)
		r.Header.Set("X-WiFi-Token", token)
		w := httptest.NewRecorder()
		server.Handler.ServeHTTP(w, r)
		if w.Code != code {
			t.Fatalf("%s: got %d want %d %s", action, w.Code, code, w.Body.String())
		}
		var reply struct {
			Token    string
			Profiles []profile
		}
		if err := json.Unmarshal(w.Body.Bytes(), &reply); err != nil {
			t.Fatal(err)
		}
		if action == "info" {
			token = reply.Token
		}
		return reply.Profiles
	}
	p := sampleProfile("桌面")
	request(http.MethodGet, "profiles", nil, 403)
	request(http.MethodPost, "save-profile", p, 403)
	request(http.MethodGet, "templates", nil, 403)
	request(http.MethodPost, "save-template", p, 403)
	request(http.MethodGet, "info", nil, 200)
	request(http.MethodGet, "save-profile", nil, 405)
	request(http.MethodPost, "profiles", nil, 405)
	if rows := request(http.MethodGet, "profiles", nil, 200); rows == nil || len(rows) > 0 {
		t.Fatal(rows)
	}
	for _, alter := range []func(*profile){
		func(p *profile) { p.Name = "  " }, func(p *profile) { p.Name = strings.Repeat("名", 41) },
		func(p *profile) { p.Spec.Role = "server" }, func(p *profile) { p.Spec.Address = "bad" },
		func(p *profile) { p.Spec.Port = 100 }, func(p *profile) { p.Spec.Bitrate = 0 }, func(p *profile) { p.Spec.Streams = 3 },
		func(p *profile) { p.ID = "../wrong" },
	} {
		bad := p
		alter(&bad)
		request(http.MethodPost, "save-profile", bad, 400)
	}
	first := request(http.MethodPost, "save-profile", p, 200)[0]
	request(http.MethodPost, "save-profile", p, 409)
	p.Name = "TCP"
	p.Spec.Protocol, p.Spec.Bitrate, p.Spec.Address, p.Spec.Streams = "tcp", 0, "", 3
	request(http.MethodPost, "save-profile", p, 200)
	p.Name = "Third"
	saved := request(http.MethodPost, "save-profile", p, 200)
	p.Name = "Fourth"
	request(http.MethodPost, "save-profile", p, 409)
	rows, err := newHistory().profiles("profiles", profile{})
	if err != nil || len(rows) != 3 || !slices.Equal(rows, saved) {
		t.Fatalf("reopen %v %v", rows, err)
	}
	t.Run("independent templates", func(t *testing.T) {
		original := filepath.Join(filepath.Dir(newHistory().dir), profilesFile)
		legacy, err := os.ReadFile(original)
		if err != nil {
			t.Fatal(err)
		}
		request(http.MethodGet, "save-template", nil, 405)
		request(http.MethodPost, "templates", nil, 405)
		request(http.MethodPost, "delete-template", map[string]string{"id": "../invalid"}, 400)
		if items := request(http.MethodGet, "templates", nil, 200); items == nil || len(items) != 0 {
			t.Fatal("templates were copied from quick profiles")
		}
		blank := sampleProfile("桌面")
		blank.Spec.Address = ""
		firstTemplate := request(http.MethodPost, "save-template", blank, 200)[0]
		if firstTemplate.Spec.Address != "" || firstTemplate.ID == first.ID {
			t.Fatal("blank address or independent ID not preserved")
		}
		request(http.MethodPost, "save-template", first, 409)
		request(http.MethodPost, "delete-template", map[string]string{"id": first.ID}, 409)
		request(http.MethodPost, "delete-profile", map[string]string{"id": firstTemplate.ID}, 409)
		request(http.MethodPost, "save-template", sampleProfile(strings.Repeat("x", 41)), 400)
		request(http.MethodPost, "save-template", map[string]any{"name": "oops", "spec": blank.Spec, "note": "private"}, 400)
		var templates []profile
		for i := 1; i < 12; i++ {
			templates = request(http.MethodPost, "save-template", sampleProfile("Test "+strconv.Itoa(i)), 200)
		}
		request(http.MethodPost, "save-template", sampleProfile("overflow"), 409)
		next, err := newHistory().profiles("templates", profile{})
		if err != nil || len(next) != 12 || !slices.Equal(next, templates) {
			t.Fatal("lost templates on restart", err)
		}
		replacement := firstTemplate
		replacement.Name = "test 1"
		request(http.MethodPost, "save-template", replacement, 409)
		replacement.Name = "Renamed"
		replacement.Spec.Bitrate = 75
		updated := request(http.MethodPost, "save-template", replacement, 200)
		if len(updated) != 12 || updated[0].Name != "Renamed" || updated[0].ID == firstTemplate.ID || updated[0].Spec.Bitrate != 75 {
			t.Fatal("update at capacity", updated)
		}
		request(http.MethodPost, "save-template", firstTemplate, 409)
		request(http.MethodPost, "delete-template", map[string]string{"id": firstTemplate.ID}, 409)
		left := request(http.MethodPost, "delete-template", map[string]string{"id": updated[0].ID}, 200)
		if !slices.Equal(left, templates[1:]) {
			t.Fatal("wrong template deleted")
		}
		if data, err := os.ReadFile(original); err != nil || !bytes.Equal(data, legacy) {
			t.Fatal("template operation rewrote legacy file", err)
		}
		if got := request(http.MethodGet, "profiles", nil, 200); !slices.Equal(got, saved) {
			t.Fatal("quick profiles changed")
		}
	})
	first.Spec.Bitrate = 350
	updated := request(http.MethodPost, "save-profile", first, 200)
	if len(updated) != 3 || updated[0].Spec.Bitrate != 350 || first.ID == updated[0].ID {
		t.Fatal(updated)
	}
	request(http.MethodPost, "delete-profile", map[string]string{"id": first.ID}, 409)
	left := request(http.MethodPost, "delete-profile", map[string]string{"id": updated[0].ID}, 200)
	if len(left) != 2 || !slices.Equal(left, saved[1:]) {
		t.Fatal(left)
	}
	if engine.Snapshot().Phase != "idle" {
		t.Fatal("saving started a test")
	}
	h := newHistory()
	results, err := h.list("")
	if err != nil || len(results.Records) != 0 {
		t.Fatal("profiles leaked into test history")
	}
	info, err := os.Stat(filepath.Join(filepath.Dir(h.dir), profilesFile))
	if err != nil || runtime.GOOS != "windows" && info.Mode().Perm()&0077 != 0 {
		t.Fatal("profile permissions", err)
	}
}

func TestBrokenTemplatesDoNotBlockQuickProfiles(t *testing.T) {
	isolateHistory(t)
	h := newHistory()
	if _, err := h.profiles("save-template", sampleProfile("lib")); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(filepath.Dir(h.dir), templatesFile)
	if err := os.WriteFile(file, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := h.profiles("save-template", sampleProfile("new")); err == nil {
		t.Fatal("overwrote corrupt library")
	}
	if _, err := h.profiles("save-profile", sampleProfile("quick")); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(file); err != nil || string(data) != "broken" {
		t.Fatal("corrupt library modified", err)
	}
}

func TestProfilesConcurrentLimitAndCorruptData(t *testing.T) {
	isolateHistory(t)
	h := newHistory()
	var wg sync.WaitGroup
	for i := range 8 {
		wg.Go(func() {
			_, err := h.profiles("save-profile", sampleProfile(string(rune('a'+i))))
			if err != nil && !errors.Is(err, errProfileConflict) {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	items, err := h.profiles("profiles", profile{})
	if err != nil || len(items) != 3 {
		t.Fatal(items, err)
	}
	file := filepath.Join(filepath.Dir(h.dir), profilesFile)
	if err := os.WriteFile(file, []byte("broken"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := h.profiles("save-profile", sampleProfile("x")); err == nil {
		t.Fatal("overwrote corrupt file")
	}
	if data, err := os.ReadFile(file); err != nil || string(data) != "broken" {
		t.Fatal(string(data), err)
	}
}
